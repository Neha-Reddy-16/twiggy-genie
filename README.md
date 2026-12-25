# Twiggy Genie

Safety-first AI food ordering platform across 6 Indian cities (Bengaluru, Mumbai, Delhi, Hyderabad, Pune, Chennai) built on three connected services plus a streaming web app:

1. **Twiggy Commerce API (`apps/api`)** — 120 restaurants, 3,000 dishes (`R001`–`R120`, `D0001`–`D3000`), strict dietary/allergen filtering, per-user authenticated carts and orders, Haversine delivery ETA, high-value (> ₹2,000) double-confirmation guard, and a live order-status simulator (`placed → confirmed → preparing → out_for_delivery → delivered`).
2. **Twiggy Remote MCP Server (`mcp-server`)** — Streamable HTTP (`/mcp`) with per-user Bearer authentication, session ownership binding (prevents cross-user session hijacking), prompt-injection flagging on untrusted restaurant descriptions, and 19 MCP tools.
3. **Genie Agent Backend (`apps/agent`)** — Streaming SSE chat server (`/chat`) using `@openai/agents` over remote Streamable HTTP MCP (with automatic `mcp_direct` fallback mode when `OPENAI_API_KEY` is absent/placeholder, clearly reported on `/health` and SSE `meta`).
4. **Genie Web App (`apps/web`)** — React + Vite + TypeScript UI with real-time streaming chat, collapsible visible MCP tool calls, live synchronized cart panel, explicit order preview & confirmation flow, live order-status simulator timeline, and profile/Bearer-token switcher for connecting Claude, ChatGPT, or Gemini.

## Quick Start (Local)

```bash
# Terminal 1 — Commerce API (port 3000)
cd apps/api && npm ci && npm run build && npm start

# Terminal 2 — Remote MCP Server (port 4000)
cd mcp-server && npm ci && npm run build && npm start

# Terminal 3 — Genie Agent Backend (port 5000)
cd apps/agent && npm ci && npm run build && npm start

# Terminal 4 — Genie Web App (port 5173)
cd apps/web && npm ci && npm run dev
```

## Connecting Claude / ChatGPT / Gemini to the Remote MCP Server

1. Mint a per-user token:
   ```bash
   curl -X POST http://localhost:3000/api/eval/token \
     -H "Content-Type: application/json" \
     -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":300}'
   ```
2. Configure your MCP client to use Streamable HTTP:
   ```json
   {
     "mcpServers": {
       "twiggy-genie": {
         "url": "https://<your-mcp-host>/mcp",
         "headers": {
           "Authorization": "Bearer <your-token>"
         }
       }
     }
   }
   ```

## Tests & Evaluations

With the API, MCP server, and Agent running:

```bash
# End-to-end integration tests (API, auth, safety, MCP, streaming agent, prompt injection)
node tests/integration.test.mjs

# 40-intent evaluation suite (data/intents.json)
node evals/run_evals.mjs
```

## Deployment

`render.yaml` defines all 4 independently deployable services (`twiggy-genie-api`, `twiggy-genie-mcp`, `twiggy-genie-agent`, `twiggy-genie-web`). Configure `COMMERCE_API_URL`, `MCP_SERVER_URL`, `CORS_ORIGIN`, `VITE_AGENT_URL`, and `OPENAI_API_KEY` in your hosting dashboard. Never commit `.env` files.
