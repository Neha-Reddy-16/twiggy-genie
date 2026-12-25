import { buildSystemInstructions, type AgentUserContext } from "./agent.js";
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

export async function runOpenAiCompatMcpAgent(params: {
  config: ResolvedLlmConfig;
  token: string;
  user: AgentUserContext;
  message: string;
  history: ChatHistoryMessage[];
  emit: (event: StreamEvent) => void;
}): Promise<void> {
  const { config, token, user, message, history, emit } = params;
  if (!config.apiKey || !config.baseUrl || !config.model) {
    throw new Error(`LLM provider '${config.provider}' is missing apiKey, baseUrl, or model.`);
  }

  const mcp = createAuthenticatedMcpClient(token);
  await mcp.connect();

  try {
    const mcpTools = await mcp.listTools();
    const tools: OpenAiToolDef[] = mcpTools.map((t) => ({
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
      const response = await fetch(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model: config.model,
          messages,
          tools,
          tool_choice: "auto",
          temperature: 0.2,
          stream: true,
        }),
      });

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

      messages.push({
        role: "assistant",
        content: assistantText || null,
        tool_calls: completedCalls.map((tc) => ({
          id: tc.id,
          type: "function",
          function: {
            name: tc.name,
            arguments: tc.arguments || "{}",
          },
        })),
      });

      // Execute each requested tool call against the authenticated remote MCP server.
      for (const tc of completedCalls) {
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
              "confirm_order",
            ].includes(tc.name)
          ) {
            emit({ type: "cart_updated", data: { trigger: tc.name } });
          }
          if (
            [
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
            content: outputText.slice(0, 12000),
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
    }
  } finally {
    await mcp.close();
  }
}
