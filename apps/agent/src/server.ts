import "dotenv/config";
import express, { type Request, type Response, type NextFunction } from "express";
import { run } from "@openai/agents";
import { createTwiggyAgent, type AgentUserContext } from "./agent.js";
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
  };

  if (typeof body?.message !== "string" || body.message.trim().length === 0) {
    res.status(400).json({
      success: false,
      code: "INVALID_MESSAGE",
      message: "A non-empty message string is required.",
    });
    return;
  }

  const message = body.message.trim();
  const history = Array.isArray(body.history)
    ? body.history.filter(
        (m): m is ChatHistoryMessage =>
          (m.role === "user" || m.role === "assistant") &&
          typeof m.content === "string"
      )
    : [];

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
      mode: llm.mode,
      provider: llm.provider,
      model: llm.model ?? null,
      mcp_server_url: MCP_SERVER_URL,
      user_city: user.city,
      user_diet: user.diet,
      user_allergens: user.allergens,
    },
  });

  const emit = (event: StreamEvent) => {
    if (!res.writableEnded) {
      writeSse(res, event);
    }
  };

  try {
    if (llm.mode === "openai_compat") {
      await runOpenAiCompatMcpAgent({
        config: llm,
        token,
        user,
        message,
        history,
        emit,
      });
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
                ["add_to_cart", "update_cart", "remove_from_cart", "clear_cart", "create_cart", "confirm_order"].includes(name)
              ) {
                emit({ type: "cart_updated", data: { trigger: name } });
              }
              if (
                ["create_order", "confirm_order", "cancel_order", "advance_order_status"].includes(name)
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
      });
    }

    emit({ type: "done", data: { mode: llm.mode, provider: llm.provider } });
  } catch (error) {
    console.error("Agent /chat error:", error);
    emit({
      type: "error",
      data: {
        message:
          error instanceof Error ? error.message : "Agent execution failed.",
      },
    });
    emit({ type: "done", data: { mode: llm.mode, provider: llm.provider, error: true } });
  } finally {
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
