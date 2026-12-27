import "dotenv/config";
import { randomUUID } from "node:crypto";
import express, { type Request, type Response, type NextFunction } from "express";
import { run } from "@openai/agents";
import { createTwiggyAgent, isCheckoutApproval, type AgentUserContext } from "./agent.js";
import { COMMERCE_API_URL, MCP_SERVER_URL } from "./mcp-client.js";
import { resolveLlmConfig } from "./llm-provider.js";
import { runOpenAiCompatMcpAgent } from "./openai-compat-agent.js";
import {
  runFallbackMcpAgent,
  type ChatHistoryMessage,
  type StreamEvent,
} from "./fallback-agent.js";

const app = express();
const PORT = Number(process.env.PORT || process.env.AGENT_PORT) || 5000;

// CORS for Genie web app
app.use((req: Request, res: Response, next: NextFunction) => {
  const origin = req.headers.origin;
  const allowedEnv = process.env.CORS_ORIGIN;
  if (allowedEnv) {
    const allowed = allowedEnv.split(",").map((s) => s.trim()).filter(Boolean);
    if (origin && allowed.includes(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
    }
  } else {
    res.setHeader("Access-Control-Allow-Origin", origin || "*");
  }
  res.setHeader(
    "Access-Control-Allow-Methods",
    "GET, POST, PATCH, DELETE, OPTIONS"
  );
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.setHeader("Access-Control-Allow-Credentials", "true");
  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }
  next();
});

app.use(express.json({ limit: "1mb" }));

function extractBearerToken(req: Request): string | undefined {
  const authHeader = req.headers.authorization;
  if (!authHeader || typeof authHeader !== "string") return undefined;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim();
}

async function fetchUserProfile(token: string): Promise<AgentUserContext | null> {
  const resp = await fetch(`${COMMERCE_API_URL}/api/eval/me`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!resp.ok) return null;
  const json = (await resp.json()) as { success: boolean; data: AgentUserContext };
  return json.data ?? null;
}

function writeSse(res: Response, event: StreamEvent): void {
  res.write(`event: ${event.type}\n`);
  res.write(`data: ${JSON.stringify(event.data)}\n\n`);
}

app.get("/health", async (_req, res) => {
  const llm = resolveLlmConfig();
  let apiOk = false;
  let mcpOk = false;

  try {
    const r = await fetch(`${COMMERCE_API_URL}/health`);
    apiOk = r.ok;
  } catch {
    apiOk = false;
  }

  try {
    const mcpHealthUrl = MCP_SERVER_URL.replace(/\/mcp$/, "/health");
    const r = await fetch(mcpHealthUrl);
    mcpOk = r.ok;
  } catch {
    mcpOk = false;
  }

  res.status(200).json({
    success: true,
    service: "twiggy-genie-agent",
    message: "Twiggy Genie Agent is running",
    mode: llm.mode,
    provider: llm.provider,
    model: llm.model ?? null,
    openai_configured: llm.provider === "openai",
    commerce_api_url: COMMERCE_API_URL,
    mcp_server_url: MCP_SERVER_URL,
    upstream: {
      commerce_api: apiOk,
      mcp_server: mcpOk,
    },
  });
});

// Lightweight proxy helper so the web UI can talk to a single agent URL if desired.
async function proxyToCommerceApi(
  req: Request,
  res: Response,
  path: string,
  method: "GET" | "POST" | "PATCH" | "DELETE"
): Promise<void> {
  try {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    const auth = req.headers.authorization;
    if (auth) headers["Authorization"] = auth;

    const response = await fetch(`${COMMERCE_API_URL}${path}`, {
      method,
      headers,
      ...(method !== "GET" && method !== "DELETE"
        ? { body: JSON.stringify(req.body ?? {}) }
        : {}),
    });

    const data = await response.json();
    res.status(response.status).json(data);
  } catch (error) {
    res.status(502).json({
      success: false,
      code: "UPSTREAM_ERROR",
      message:
        error instanceof Error
          ? error.message
          : "Failed to reach Commerce API",
    });
  }
}

app.post("/api/eval/token", (req, res) =>
  proxyToCommerceApi(req, res, "/api/eval/token", "POST")
);
app.get("/api/eval/me", (req, res) =>
  proxyToCommerceApi(req, res, "/api/eval/me", "GET")
);
app.patch("/api/eval/me", (req, res) =>
  proxyToCommerceApi(req, res, "/api/eval/me", "PATCH")
);
app.post("/api/auth/signup", (req, res) =>
  proxyToCommerceApi(req, res, "/api/auth/signup", "POST")
);
app.post("/api/auth/login", (req, res) =>
  proxyToCommerceApi(req, res, "/api/auth/login", "POST")
);
app.get("/api/auth/me", (req, res) =>
  proxyToCommerceApi(req, res, "/api/auth/me", "GET")
);
app.patch("/api/auth/me", (req, res) =>
  proxyToCommerceApi(req, res, "/api/auth/me", "PATCH")
);
app.get("/restaurants", (req, res) => {
  const qs = req.url.includes("?") ? req.url.slice(req.url.indexOf("?")) : "";
  void proxyToCommerceApi(req, res, `/restaurants${qs}`, "GET");
});
app.get("/restaurants/:id", (req, res) =>
  proxyToCommerceApi(
    req,
    res,
    `/restaurants/${encodeURIComponent(String(req.params.id))}`,
    "GET"
  )
);
app.get("/dishes", (req, res) => {
  const qs = req.url.includes("?") ? req.url.slice(req.url.indexOf("?")) : "";
  void proxyToCommerceApi(req, res, `/dishes${qs}`, "GET");
});
app.get("/api/chat/history", (req, res) =>
  proxyToCommerceApi(req, res, "/api/chat/history", "GET")
);
app.post("/api/chat/history", (req, res) =>
  proxyToCommerceApi(req, res, "/api/chat/history", "POST")
);
app.delete("/api/chat/history", (req, res) =>
  proxyToCommerceApi(req, res, "/api/chat/history", "DELETE")
);
app.get("/cart", (req, res) => proxyToCommerceApi(req, res, "/cart", "GET"));
app.post("/cart", (req, res) => proxyToCommerceApi(req, res, "/cart", "POST"));
app.post("/cart/:id/items", (req, res) =>
  proxyToCommerceApi(req, res, `/cart/${encodeURIComponent(String(req.params.id))}/items`, "POST")
);
app.patch("/cart/:id/items/:dishId", (req, res) =>
  proxyToCommerceApi(
    req,
    res,
    `/cart/${encodeURIComponent(String(req.params.id))}/items/${encodeURIComponent(String(req.params.dishId))}`,
    "PATCH"
  )
);
app.delete("/cart/:id/items/:dishId", (req, res) =>
  proxyToCommerceApi(
    req,
    res,
    `/cart/${encodeURIComponent(String(req.params.id))}/items/${encodeURIComponent(String(req.params.dishId))}`,
    "DELETE"
  )
);
app.delete("/cart/:id", (req, res) =>
  proxyToCommerceApi(req, res, `/cart/${encodeURIComponent(String(req.params.id))}`, "DELETE")
);
app.post("/eta", (req, res) => proxyToCommerceApi(req, res, "/eta", "POST"));
app.get("/orders", (req, res) => proxyToCommerceApi(req, res, "/orders", "GET"));
app.post("/orders", (req, res) => proxyToCommerceApi(req, res, "/orders", "POST"));
app.post("/orders/place", (req, res) =>
  proxyToCommerceApi(req, res, "/orders/place", "POST")
);
app.get("/orders/:id", (req, res) =>
  proxyToCommerceApi(req, res, `/orders/${encodeURIComponent(String(req.params.id))}`, "GET")
);
app.post("/orders/:id/confirm", (req, res) =>
  proxyToCommerceApi(
    req,
    res,
    `/orders/${encodeURIComponent(String(req.params.id))}/confirm`,
    "POST"
  )
);
app.post("/orders/:id/cancel", (req, res) =>
  proxyToCommerceApi(
    req,
    res,
    `/orders/${encodeURIComponent(String(req.params.id))}/cancel`,
    "POST"
  )
);
app.post("/orders/:id/advance", (req, res) =>
  proxyToCommerceApi(
    req,
    res,
    `/orders/${encodeURIComponent(String(req.params.id))}/advance`,
    "POST"
  )
);

// Track in-flight chat requests by request_id so explicit Stop cancels the run
// while a plain browser refresh / network drop keeps finishing in the background.
const activeChatRequests = new Map<
  string,
  { controller: AbortController; token: string }
>();

// Explicit cancellation endpoint called only when the user clicks Stop.
app.post("/chat/cancel", async (req: Request, res: Response) => {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({
      success: false,
      code: "AUTH_REQUIRED",
      message: "Authorization: Bearer <token> is required.",
    });
    return;
  }

  const user = await fetchUserProfile(token);
  if (!user) {
    res.status(401).json({
      success: false,
      code: "INVALID_TOKEN",
      message: "Invalid or expired user token.",
    });
    return;
  }

  const body = req.body as { request_id?: unknown };
  const requestId =
    typeof body?.request_id === "string" ? body.request_id.trim() : "";
  if (!requestId) {
    res.status(400).json({
      success: false,
      code: "REQUEST_ID_REQUIRED",
      message: "request_id is required.",
    });
    return;
  }

  const entry = activeChatRequests.get(requestId);
  if (!entry) {
    res.status(200).json({ success: true, cancelled: false });
    return;
  }

  if (entry.token !== token) {
    res.status(403).json({
      success: false,
      code: "FORBIDDEN",
      message: "You cannot cancel another user's request.",
    });
    return;
  }

  entry.controller.abort();
  activeChatRequests.delete(requestId);
  res.status(200).json({ success: true, cancelled: true });
});

// Streaming SSE Chat Endpoint
app.post("/chat", async (req: Request, res: Response) => {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({
      success: false,
      code: "AUTH_REQUIRED",
      message: "Authorization: Bearer <token> is required.",
    });
    return;
  }

  const user = await fetchUserProfile(token);
  if (!user) {
    res.status(401).json({
      success: false,
      code: "INVALID_TOKEN",
      message: "Invalid or expired user token.",
    });
    return;
  }

  const body = req.body as {
    message?: unknown;
    history?: ChatHistoryMessage[];
    request_id?: unknown;
  };

  if (typeof body?.message !== "string" || body.message.trim().length === 0) {
    res.status(400).json({
      success: false,
      code: "INVALID_MESSAGE",
      message: "A non-empty message string is required.",
    });
    return;
  }

  const requestId =
    typeof body.request_id === "string" && body.request_id.trim().length > 0
      ? body.request_id.trim()
      : randomUUID();
  const reqController = new AbortController();
  activeChatRequests.set(requestId, { controller: reqController, token });

  const message = body.message.trim();
  const clientHistory = Array.isArray(body.history)
    ? body.history.filter(
        (m): m is ChatHistoryMessage =>
          (m.role === "user" || m.role === "assistant") &&
          typeof m.content === "string"
      )
    : [];

  // Load persisted account-specific chat history from Commerce API so context survives refreshes & multi-turn clients.
  let storedHistory: ChatHistoryMessage[] = [];
  try {
    const histResp = await fetch(`${COMMERCE_API_URL}/api/chat/history`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (histResp.ok) {
      const histJson = (await histResp.json()) as {
        data?: { role: "user" | "assistant"; content: string }[];
      };
      if (Array.isArray(histJson.data)) {
        storedHistory = histJson.data
          .filter(
            (m) =>
              (m.role === "user" || m.role === "assistant") &&
              typeof m.content === "string"
          )
          .map((m) => ({ role: m.role, content: m.content }));
      }
    }
  } catch {
    storedHistory = [];
  }

  const history =
    storedHistory.length >= clientHistory.length ? storedHistory : clientHistory;

  // Persist the user message IMMEDIATELY so a page refresh or network drop never loses an in-flight prompt.
  try {
    await fetch(`${COMMERCE_API_URL}/api/chat/history`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ role: "user", content: message }),
    });
  } catch (saveErr) {
    console.warn("Failed to persist incoming user message:", saveErr);
  }

  // Configure SSE response headers.
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders?.();

  const llm = resolveLlmConfig();
  writeSse(res, {
    type: "meta",
    data: {
      request_id: requestId,
      mode: llm.mode,
      provider: llm.provider,
      model: llm.model ?? null,
      mcp_server_url: MCP_SERVER_URL,
      user_city: user.city,
      user_diet: user.diet,
      user_allergens: user.allergens,
    },
  });

  let emittedAnyText = false;
  let fullAssistantReply = "";
  const capturedTools = new Map<
    string,
    {
      id: string;
      name: string;
      args: unknown;
      status: "running" | "success" | "error";
      duration_ms?: number;
      output?: unknown;
      timestamp: string;
    }
  >();

  const emit = (event: StreamEvent) => {
    if (event.type === "text_delta" && typeof event.data.delta === "string") {
      emittedAnyText = true;
      fullAssistantReply += event.data.delta;
    } else if (event.type === "tool_start") {
      const id = String(event.data.id ?? "");
      if (id) {
        capturedTools.set(id, {
          id,
          name: String(event.data.name ?? "tool"),
          args: event.data.args ?? {},
          status: "running",
          timestamp: new Date().toLocaleTimeString("en-IN", {
            timeZone: "Asia/Kolkata",
          }) + " IST",
        });
      }
    } else if (event.type === "tool_end") {
      const id = String(event.data.id ?? "");
      const existing = capturedTools.get(id);
      if (existing) {
        existing.status = event.data.status === "error" ? "error" : "success";
        if (typeof event.data.duration_ms === "number") {
          existing.duration_ms = event.data.duration_ms;
        }
        existing.output = event.data.output;
      }
    }
    if (!res.writableEnded) {
      writeSse(res, event);
    }
  };

  try {
    if (isCheckoutApproval(message)) {
      await runFallbackMcpAgent({ token, user, message, history, emit, signal: reqController.signal });
    } else if (llm.mode === "openai_compat") {
      try {
        await runOpenAiCompatMcpAgent({
          config: llm,
          token,
          user,
          message,
          history,
          emit,
          signal: reqController.signal,
        });
        // Guard against silent empty replies (e.g., reasoning-only <think> output or exhausted tool loop).
        if (!emittedAnyText && !reqController.signal.aborted) {
          throw new Error("EMPTY_LLM_REPLY");
        }
      } catch (llmErr) {
        if (reqController.signal.aborted || (llmErr instanceof Error && llmErr.name === "AbortError")) {
          throw llmErr;
        }
        const msg = llmErr instanceof Error ? llmErr.message : String(llmErr);
        const isRecoverable = /rate limit|429|503|unavailable|EMPTY_LLM_REPLY/i.test(msg);

        if (!emittedAnyText && isRecoverable) {
          // 1) Try Groq as backup LLM if Gemini failed and GROQ_API_KEY is configured.
          const backupGroqKey = process.env.GROQ_API_KEY?.trim();
          let recovered = false;
          if (llm.provider !== "groq" && backupGroqKey && backupGroqKey.length >= 16) {
            try {
              emit({
                type: "meta",
                data: {
                  mode: "openai_compat",
                  provider: "groq",
                  model: process.env.GROQ_MODEL?.trim() || "openai/gpt-oss-120b",
                  fallback_reason: `${llm.provider} quota/availability limit`,
                },
              });
              await runOpenAiCompatMcpAgent({
                config: {
                  provider: "groq",
                  mode: "openai_compat",
                  apiKey: backupGroqKey,
                  baseUrl: (process.env.GROQ_BASE_URL || "https://api.groq.com/openai/v1").replace(/\/+$/, ""),
                  model: process.env.GROQ_MODEL?.trim() || "openai/gpt-oss-120b",
                },
                token,
                user,
                message,
                history,
                emit,
                signal: reqController.signal,
              });
              recovered = true;
            } catch (backupErr) {
              if (reqController.signal.aborted || (backupErr instanceof Error && backupErr.name === "AbortError")) {
                throw backupErr;
              }
              console.warn("Backup Groq LLM also failed:", backupErr);
            }
          }

          // 2) Try OpenRouter as backup #2 if configured and still unrecovered.
          const backupOpenRouterKey = process.env.OPENROUTER_API_KEY?.trim();
          if (
            !recovered &&
            !emittedAnyText &&
            !reqController.signal.aborted &&
            llm.provider !== "openrouter" &&
            backupOpenRouterKey &&
            backupOpenRouterKey.length >= 16
          ) {
            try {
              const orModel = process.env.OPENROUTER_MODEL?.trim() || "openrouter/free";
              emit({
                type: "meta",
                data: {
                  mode: "openai_compat",
                  provider: "openrouter",
                  model: orModel,
                  fallback_reason: "primary/backup LLM quota/availability limit",
                },
              });
              await runOpenAiCompatMcpAgent({
                config: {
                  provider: "openrouter",
                  mode: "openai_compat",
                  apiKey: backupOpenRouterKey,
                  baseUrl: (process.env.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1").replace(/\/+$/, ""),
                  model: orModel,
                },
                token,
                user,
                message,
                history,
                emit,
                signal: reqController.signal,
              });
              recovered = true;
            } catch (orErr) {
              if (reqController.signal.aborted || (orErr instanceof Error && orErr.name === "AbortError")) {
                throw orErr;
              }
              console.warn("Backup OpenRouter LLM also failed:", orErr);
            }
          }

          // 3) Final safety net: real MCP Direct mode so live users/evaluators never hit a dead screen.
          if (!recovered && !emittedAnyText && !reqController.signal.aborted) {
            emit({
              type: "meta",
              data: {
                mode: "mcp_direct",
                provider: "mcp_direct",
                fallback_reason: `${llm.provider} rate limit (429)`,
              },
            });
            await runFallbackMcpAgent({
              token,
              user,
              message,
              history,
              emit,
              signal: reqController.signal,
            });
          }
        } else {
          throw llmErr;
        }
      }
    } else if (llm.mode === "openai") {
      const { agent, mcpServer } = await createTwiggyAgent(token, user);
      try {
        const transcriptPrompt =
          history.length > 0
            ? [
                ...history.slice(-10).map(
                  (m) => `${m.role === "user" ? "User" : "Assistant"}: ${m.content}`
                ),
                `User: ${message}`,
              ].join("\n\n")
            : message;

        const streamResult = await run(agent, transcriptPrompt, {
          stream: true,
        });

        const toolStartTimes = new Map<string, { name: string; started: number }>();

        for await (const event of streamResult) {
          if (event.type === "raw_model_stream_event") {
            const rawData = event.data as unknown as Record<string, unknown>;
            if (
              rawData.type === "output_text_delta" &&
              typeof rawData.delta === "string"
            ) {
              emit({ type: "text_delta", data: { delta: rawData.delta } });
            }
          } else if (event.type === "run_item_stream_event") {
            if (event.name === "tool_called") {
              const rawItem = (event.item as unknown as { rawItem?: Record<string, unknown> }).rawItem ?? {};
              const callId = String(rawItem.callId ?? rawItem.id ?? Date.now());
              const name = String(rawItem.name ?? "mcp_tool");
              let parsedArgs: unknown = rawItem.arguments ?? {};
              if (typeof parsedArgs === "string") {
                try {
                  parsedArgs = JSON.parse(parsedArgs);
                } catch {
                  // leave as string
                }
              }
              toolStartTimes.set(callId, { name, started: Date.now() });
              emit({
                type: "tool_start",
                data: { id: callId, name, args: parsedArgs },
              });
            } else if (event.name === "tool_output") {
              const itemObj = event.item as unknown as {
                rawItem?: Record<string, unknown>;
                output?: unknown;
              };
              const rawItem = itemObj.rawItem ?? {};
              const callId = String(rawItem.callId ?? rawItem.id ?? Date.now());
              const meta = toolStartTimes.get(callId);
              const name = meta?.name ?? String(rawItem.name ?? "mcp_tool");
              const duration = meta ? Date.now() - meta.started : undefined;
              emit({
                type: "tool_end",
                data: {
                  id: callId,
                  name,
                  status: "success",
                  duration_ms: duration,
                  output: itemObj.output,
                },
              });
              if (
                ["add_to_cart", "update_cart", "remove_from_cart", "clear_cart", "create_cart", "place_order", "confirm_order"].includes(name)
              ) {
                emit({ type: "cart_updated", data: { trigger: name } });
              }
              if (
                ["preview_order", "place_order", "create_order", "confirm_order", "cancel_order", "advance_order_status"].includes(name)
              ) {
                emit({ type: "order_updated", data: { trigger: name } });
              }
            }
          }
        }

        await streamResult.completed;
      } finally {
        await mcpServer.close();
      }
    } else {
      await runFallbackMcpAgent({
        token,
        user,
        message,
        history,
        emit,
        signal: reqController.signal,
      });
    }

    if (!reqController.signal.aborted) {
      emit({ type: "done", data: { mode: llm.mode, provider: llm.provider } });
    }
  } catch (error) {
    if (
      reqController.signal.aborted ||
      (error instanceof Error && error.name === "AbortError")
    ) {
      // Explicit user cancellation: do not emit error or retry in fallback mode.
      emit({
        type: "done",
        data: { mode: llm.mode, provider: llm.provider, cancelled: true },
      });
    } else {
      console.error("Agent /chat error:", error);
      emit({
        type: "error",
        data: {
          message:
            error instanceof Error ? error.message : "Agent execution failed.",
        },
      });
      emit({ type: "done", data: { mode: llm.mode, provider: llm.provider, error: true } });
    }
  } finally {
    activeChatRequests.delete(requestId);
    const wasCancelled = reqController.signal.aborted;
    const replyToPersist = wasCancelled
      ? fullAssistantReply.trim()
        ? `${fullAssistantReply.trim()}\n\n*(Stopped.)*`
        : "*(Cancelled.)*"
      : fullAssistantReply;

    // Always persist the assistant reply (+ tool trace) even if the browser disconnected mid-stream.
    // On explicit cancel, persist the stopped marker so refreshing won't revive the prompt.
    if (replyToPersist.trim()) {
      try {
        await fetch(`${COMMERCE_API_URL}/api/chat/history`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            role: "assistant",
            content: replyToPersist,
            toolCalls: [...capturedTools.values()],
          }),
        });
      } catch (saveErr) {
        console.warn("Failed to persist assistant reply:", saveErr);
      }
    }
    if (!res.writableEnded) {
      res.end();
    }
  }
});

app.listen(PORT, () => {
  const llm = resolveLlmConfig();
  console.log(`Twiggy Genie Agent running on port ${PORT}`);
  console.log(`Provider: ${llm.provider} (mode=${llm.mode}, model=${llm.model ?? "none"})`);
  console.log(`Upstream API: ${COMMERCE_API_URL} | MCP: ${MCP_SERVER_URL}`);
});
