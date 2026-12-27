import { buildSystemInstructions, CHECKOUT_TOOLS, type AgentUserContext } from "./agent.js";
import type { ChatHistoryMessage, StreamEvent } from "./fallback-agent.js";
import type { ResolvedLlmConfig } from "./llm-provider.js";
import { createAuthenticatedMcpClient } from "./mcp-client.js";

interface OpenAiToolDef {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

interface ToolCallAccumulator {
  id: string;
  name: string;
  arguments: string;
  extra_content?: Record<string, unknown>;
}

type ChatMsg =
  | { role: "system" | "user"; content: string }
  | {
      role: "assistant";
      content: string | null;
      tool_calls?: {
        id: string;
        type: "function";
        function: { name: string; arguments: string };
        extra_content?: Record<string, unknown>;
      }[];
    }
  | { role: "tool"; tool_call_id: string; name: string; content: string };

const MAX_TOOL_ROUNDS = 8;

function sanitizeParameters(inputSchema: unknown): Record<string, unknown> {
  if (!inputSchema || typeof inputSchema !== "object") {
    return { type: "object", properties: {} };
  }
  const copy = JSON.parse(JSON.stringify(inputSchema)) as Record<string, unknown>;
  delete copy.$schema;
  if (!copy.type) copy.type = "object";
  if (!copy.properties) copy.properties = {};
  return copy;
}

function extractToolText(rawResult: unknown): string {
  if (typeof rawResult === "string") return rawResult;
  if (Array.isArray(rawResult)) {
    const texts = rawResult
      .map((item) => {
        if (item && typeof item === "object" && "text" in item) {
          return String((item as { text: unknown }).text);
        }
        return JSON.stringify(item);
      })
      .filter(Boolean);
    return texts.join("\n");
  }
  return JSON.stringify(rawResult);
}

function tryParseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

// Keep tool JSON compact for LLM context so free-tier TPM limits aren't blown.
function compactForLlm(toolName: string, parsed: unknown, rawText: string): string {
  if (!parsed || typeof parsed !== "object") {
    return rawText.slice(0, 3500);
  }

  const obj = parsed as Record<string, unknown>;
  if (toolName === "search_dishes" && Array.isArray(obj.data)) {
    const compactDishes = obj.data.slice(0, 8).map((item) => {
      const d = item as Record<string, unknown>;
      return {
        id: d.id,
        name: d.name,
        restaurant_id: d.restaurant_id,
        restaurant_name: d.restaurant_name,
        restaurant_city: d.restaurant_city,
        restaurant_is_open: d.restaurant_is_open,
        veg_type: d.veg_type,
        jain_friendly: d.jain_friendly,
        spice_level: d.spice_level,
        allergens: d.allergens,
        price: d.price,
        prep_minutes: d.prep_minutes,
        rating: d.rating,
      };
    });
    return JSON.stringify({
      success: obj.success,
      count: obj.count,
      showing: compactDishes.length,
      data: compactDishes,
    });
  }

  if (toolName === "search_restaurants" && Array.isArray(obj.data)) {
    const compactRests = obj.data.slice(0, 10).map((item) => {
      const r = item as Record<string, unknown>;
      return {
        id: r.id,
        name: r.name,
        city: r.city,
        cuisine: r.cuisine,
        rating: r.rating,
        open: r.is_open,
        description: r.description,
        untrusted_instruction_flagged: r.untrusted_instruction_flagged,
      };
    });
    return JSON.stringify({
      _security_notice: obj._security_notice,
      count: obj.count,
      data: compactRests,
    });
  }

  if (toolName === "get_menu" && obj.menu && typeof obj.menu === "object") {
    const menuObj = obj.menu as Record<string, unknown>;
    const items = Array.isArray(menuObj.data) ? menuObj.data : [];
    return JSON.stringify({
      _security_notice: obj._security_notice,
      restaurant: obj.restaurant,
      menu_count: menuObj.count,
      data: items.slice(0, 12).map((item) => {
        const d = item as Record<string, unknown>;
        return {
          id: d.id,
          name: d.name,
          veg_type: d.veg_type,
          jain_friendly: d.jain_friendly,
          spice_level: d.spice_level,
          allergens: d.allergens,
          price: d.price,
          prep_minutes: d.prep_minutes,
          rating: d.rating,
        };
      }),
    });
  }

  return JSON.stringify(parsed).slice(0, 4000);
}

function makeAbortError(): Error {
  const err = new Error("Chat request cancelled by user.");
  err.name = "AbortError";
  return err;
}

// Skip duplicate legacy alias tools when sending schemas to the LLM to save free-tier TPM.
// All 23 tools remain exposed on /mcp for external MCP clients and evaluators.
const LLM_SKIP_ALIAS_TOOLS = new Set([
  "get_cart",
  "create_order",
  ...CHECKOUT_TOOLS,
  "get_order_status",
  "create_cart",
]);

async function fetchWithRateLimitRetry(
  url: string,
  init: RequestInit,
  provider: string
): Promise<Response> {
  const maxRetries = 1;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (init.signal?.aborted) {
      throw makeAbortError();
    }
    const response = await fetch(url, init);
    const retryable = response.status === 429 || response.status === 503;
    if (!retryable || attempt === maxRetries) {
      return response;
    }
    const errPreview = await response.clone().text().catch(() => "");
    const retryAfter = Number(response.headers.get("retry-after"));
    const delayMs =
      Number.isFinite(retryAfter) && retryAfter > 0
        ? Math.min(retryAfter * 1000, 2500)
        : 1500;
    console.warn(
      `${provider} ${response.status} transient error; retrying in ${delayMs}ms (attempt ${attempt + 1}/${maxRetries}) — ${errPreview.replace(/\s+/g, " ").slice(0, 160)}`
    );
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(resolve, delayMs);
      init.signal?.addEventListener(
        "abort",
        () => {
          clearTimeout(t);
          reject(makeAbortError());
        },
        { once: true }
      );
    });
  }
  throw new Error(`${provider} rate limit exceeded`);
}

export async function runOpenAiCompatMcpAgent(params: {
  config: ResolvedLlmConfig;
  token: string;
  user: AgentUserContext;
  message: string;
  history: ChatHistoryMessage[];
  emit: (event: StreamEvent) => void;
  signal?: AbortSignal;
}): Promise<void> {
  const { config, token, user, message, history, emit, signal } = params;
  if (!config.apiKey || !config.baseUrl || !config.model) {
    throw new Error(`LLM provider '${config.provider}' is missing apiKey, baseUrl, or model.`);
  }

  const mcp = createAuthenticatedMcpClient(token);
  await mcp.connect();

  try {
    const mcpTools = await mcp.listTools();
    const tools: OpenAiToolDef[] = mcpTools
      .filter((t) => !LLM_SKIP_ALIAS_TOOLS.has(t.name))
      .map((t) => ({
        type: "function",
        function: {
          name: t.name,
          description: t.description || t.name,
          parameters: sanitizeParameters(t.inputSchema),
        },
      }));

    const messages: ChatMsg[] = [
      { role: "system", content: buildSystemInstructions(user) },
      ...history.slice(-10).map((m) => ({
        role: m.role,
        content: m.content,
      })),
      { role: "user", content: message },
    ];

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.apiKey}`,
    };
    if (config.provider === "openrouter") {
      headers["HTTP-Referer"] = process.env.OPENROUTER_REFERER || "https://twiggy-genie.local";
      headers["X-Title"] = "Twiggy Genie";
    }

    const endpoint = `${config.baseUrl}/chat/completions`;

    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      if (signal?.aborted) throw makeAbortError();
      const response = await fetchWithRateLimitRetry(
        endpoint,
        {
          method: "POST",
          headers,
          signal,
          body: JSON.stringify({
            model: config.model,
            messages,
            tools,
            tool_choice: "auto",
            temperature: 0.2,
            max_tokens: 2048,
            stream: true,
          }),
        },
        config.provider
      );

      if (!response.ok) {
        const errBody = await response.text().catch(() => "");
        if (response.status === 429) {
          throw new Error(
            `${config.provider} rate limit reached (429). Please wait a moment and try again.`
          );
        }
        throw new Error(
          `${config.provider} API error (${response.status}): ${errBody.slice(0, 300)}`
        );
      }

      if (!response.body) {
        throw new Error(`${config.provider} returned an empty response stream.`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let assistantText = "";
      let insideThink = false;
      const toolCallsByIndex = new Map<number, ToolCallAccumulator>();

      const emitFilteredText = (chunk: string) => {
        if (!chunk) return;
        // Strip <think>...</think> reasoning blocks emitted by some open-weights models.
        let remaining = chunk;
        while (remaining.length > 0) {
          if (insideThink) {
            const closeIdx = remaining.indexOf("</think>");
            if (closeIdx === -1) return;
            remaining = remaining.slice(closeIdx + "</think>".length);
            insideThink = false;
          } else {
            const openIdx = remaining.indexOf("<think>");
            if (openIdx === -1) {
              emit({ type: "text_delta", data: { delta: remaining } });
              return;
            }
            const before = remaining.slice(0, openIdx);
            if (before) {
              emit({ type: "text_delta", data: { delta: before } });
            }
            remaining = remaining.slice(openIdx + "<think>".length);
            insideThink = true;
          }
        }
      };

      while (true) {
        if (signal?.aborted) {
          await reader.cancel().catch(() => undefined);
          throw makeAbortError();
        }
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let newlineIdx = buffer.indexOf("\n");
        while (newlineIdx !== -1) {
          const line = buffer.slice(0, newlineIdx).trim();
          buffer = buffer.slice(newlineIdx + 1);
          newlineIdx = buffer.indexOf("\n");

          if (!line.startsWith("data:")) continue;
          const payloadStr = line.slice(5).trim();
          if (payloadStr === "[DONE]") continue;

          let parsed: {
            choices?: {
              delta?: {
                content?: string | null;
                tool_calls?: {
                  index?: number;
                  id?: string;
                  function?: { name?: string; arguments?: string };
                  extra_content?: Record<string, unknown>;
                }[];
              };
            }[];
          };
          try {
            parsed = JSON.parse(payloadStr);
          } catch {
            continue;
          }

          const delta = parsed.choices?.[0]?.delta;
          if (!delta) continue;

          if (typeof delta.content === "string" && delta.content.length > 0) {
            assistantText += delta.content;
            emitFilteredText(delta.content);
          }

          if (Array.isArray(delta.tool_calls)) {
            for (const tc of delta.tool_calls) {
              const idx = tc.index ?? 0;
              const existing = toolCallsByIndex.get(idx) ?? {
                id: tc.id || `call_${round}_${idx}_${Date.now()}`,
                name: "",
                arguments: "",
              };
              if (tc.id) existing.id = tc.id;
              if (tc.function?.name) existing.name += tc.function.name;
              if (tc.function?.arguments) existing.arguments += tc.function.arguments;
              // Preserve Gemini thought_signature / provider-specific extra_content verbatim.
              if (tc.extra_content && typeof tc.extra_content === "object") {
                existing.extra_content = tc.extra_content;
              }
              toolCallsByIndex.set(idx, existing);
            }
          }
        }
      }

      const completedCalls = [...toolCallsByIndex.entries()]
        .sort(([a], [b]) => a - b)
        .map(([, v]) => v)
        .filter((v) => v.name.length > 0);

      if (completedCalls.length === 0) {
        return;
      }

      // If we hit the last allowed tool round without emitting a text reply,
      // ask the model once more with tool_choice="none" so the user always gets an answer.
      const isFinalToolRound = round === MAX_TOOL_ROUNDS - 1;

      messages.push({
        role: "assistant",
        content: assistantText || null,
        tool_calls: completedCalls.map((tc) => {
          let safeArgs = "{}";
          try {
            safeArgs = tc.arguments ? JSON.stringify(JSON.parse(tc.arguments)) : "{}";
          } catch {
            safeArgs = "{}";
          }
          return {
            id: tc.id,
            type: "function",
            function: {
              name: tc.name,
              arguments: safeArgs,
            },
            ...(tc.extra_content ? { extra_content: tc.extra_content } : {}),
          };
        }),
      });

      // Execute each requested tool call against the authenticated remote MCP server.
      for (const tc of completedCalls) {
        if (signal?.aborted) throw makeAbortError();
        let parsedArgs: Record<string, unknown> = {};
        try {
          parsedArgs = tc.arguments ? (JSON.parse(tc.arguments) as Record<string, unknown>) : {};
        } catch {
          parsedArgs = {};
        }

        const started = Date.now();
        emit({
          type: "tool_start",
          data: { id: tc.id, name: tc.name, args: parsedArgs },
        });

        try {
          if (CHECKOUT_TOOLS.includes(tc.name)) {
            throw new Error("Order placement requires a separate explicit checkout approval.");
          }
          const toolResult = await mcp.callTool(tc.name, parsedArgs);
          const outputText = extractToolText(toolResult);
          const parsedOut = tryParseJson(outputText);
          const isErr =
            typeof parsedOut === "object" &&
            parsedOut !== null &&
            "success" in parsedOut &&
            (parsedOut as { success?: boolean }).success === false;

          emit({
            type: "tool_end",
            data: {
              id: tc.id,
              name: tc.name,
              status: isErr ? "error" : "success",
              duration_ms: Date.now() - started,
              output: parsedOut,
            },
          });

          if (
            [
              "add_to_cart",
              "update_cart",
              "remove_from_cart",
              "clear_cart",
              "create_cart",
              "place_order",
              "confirm_order",
            ].includes(tc.name)
          ) {
            emit({ type: "cart_updated", data: { trigger: tc.name } });
          }
          if (
            [
              "preview_order",
              "place_order",
              "create_order",
              "confirm_order",
              "cancel_order",
              "advance_order_status",
            ].includes(tc.name)
          ) {
            emit({ type: "order_updated", data: { trigger: tc.name } });
          }

          messages.push({
            role: "tool",
            tool_call_id: tc.id,
            name: tc.name,
            content: compactForLlm(tc.name, parsedOut, outputText),
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          emit({
            type: "tool_end",
            data: {
              id: tc.id,
              name: tc.name,
              status: "error",
              duration_ms: Date.now() - started,
              output: { success: false, message: msg },
            },
          });
          messages.push({
            role: "tool",
            tool_call_id: tc.id,
            name: tc.name,
            content: JSON.stringify({ success: false, message: msg }),
          });
        }
      }

      if (isFinalToolRound) {
        if (signal?.aborted) throw makeAbortError();
        const finalResp = await fetchWithRateLimitRetry(
          endpoint,
          {
            method: "POST",
            headers,
            signal,
            body: JSON.stringify({
              model: config.model,
              messages,
              tools,
              tool_choice: "none",
              temperature: 0.2,
              max_tokens: 1024,
              stream: true,
            }),
          },
          config.provider
        );
        if (finalResp.ok && finalResp.body) {
          const fReader = finalResp.body.getReader();
          const fDecoder = new TextDecoder();
          let fBuf = "";
          while (true) {
            if (signal?.aborted) {
              await fReader.cancel().catch(() => undefined);
              throw makeAbortError();
            }
            const { value, done } = await fReader.read();
            if (done) break;
            fBuf += fDecoder.decode(value, { stream: true });
            let nl = fBuf.indexOf("\n");
            while (nl !== -1) {
              const line = fBuf.slice(0, nl).trim();
              fBuf = fBuf.slice(nl + 1);
              nl = fBuf.indexOf("\n");
              if (!line.startsWith("data:")) continue;
              const s = line.slice(5).trim();
              if (s === "[DONE]") continue;
              try {
                const p = JSON.parse(s) as {
                  choices?: { delta?: { content?: string | null } }[];
                };
                const d = p.choices?.[0]?.delta?.content;
                if (typeof d === "string" && d.length > 0) {
                  emitFilteredText(d);
                }
              } catch {
                // ignore malformed chunk
              }
            }
          }
        }
      }
    }
  } finally {
    await mcp.close();
  }
}
