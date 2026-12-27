# Twiggy Genie

Safety-first AI food ordering platform across 6 Indian cities (Bengaluru, Mumbai, Delhi, Hyderabad, Pune, Chennai) exposing catalogue, cart, ETA, and orders over **Remote Streamable HTTP MCP** plus **Genie**, a streaming React web agent using the exact same MCP tools.

See [ARCHITECTURE.md](./ARCHITECTURE.md) for system design, security trade-offs, and confirmation-flow internals.

## Live Deployment
- **Web App (Genie):** Set via `render.yaml` (`twiggy-genie-web`)
- **Agent Backend:** `https://twiggy-genie-agent-3xi2.onrender.com`
- **Remote MCP Server:** `https://twiggy-genie-mcp-y2i5.onrender.com/mcp`
- **Commerce API:** `https://twiggy-genie-api-d463.onrender.com`

## Required Contract & Test Token

### 1. Mint a per-user test token (`POST /api/eval/token`)
```bash
curl -X POST https://twiggy-genie-api-d463.onrender.com/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```
Returns:
```json
{
  "success": true,
  "token": "<bearer-token>",
  "user": { "id": "...", "diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 500, "address": "..." }
}
```
Real email/password accounts are also available via `POST /api/auth/signup` and `POST /api/auth/login` (bcrypt-hashed).

### 2. Connect Claude Desktop / Cursor / MCP Inspector
```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "https://twiggy-genie-mcp-y2i5.onrender.com/mcp",
      "headers": {
        "Authorization": "Bearer <bearer-token>"
      }
    }
  }
}
```

### 3. MCP Tools Exposed (23 total — includes all 8 required contract tools)
**Required contract tools** (typed Zod `inputSchema` + `outputSchema` / `structuredContent`):
- `search_restaurants` — filter by city, cuisine, open status, rating, price band, query (flags prompt injections)
- `get_menu` — full menu for a restaurant ID (e.g., `R001`) with per-user safety annotations
- `add_to_cart` — adds dish (e.g., `D0001`), enforcing closed-restaurant, single-restaurant, diet & allergen guards
- `view_cart` — returns active cart items, subtotal, ₹30 delivery fee, and total
- `preview_order` — creates a preview order and returns a **single-use, expiring `confirmation_id`** (`cfm_...`, 10-min TTL)
- `place_order` — **requires a valid, unexpired, unused `confirmation_id`** from `preview_order` (plus `confirm_high_value: true` above ₹2,000)
- `track_order` — returns order lifecycle (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`) and `status_history`
- `cancel_order` — cancels orders only while `PENDING_CONFIRMATION` or `PLACED` (blocked with `409 CANNOT_CANCEL` once `ACCEPTED` by the restaurant)

**Additional helper tools:** `get_user_profile`, `get_restaurant_details`, `search_dishes`, `get_dish_details`, `create_cart`, `get_cart`, `update_cart`, `remove_from_cart`, `clear_cart`, `calculate_eta`, `list_orders`, `advance_order_status`, plus legacy aliases (`create_order`, `confirm_order`, `get_order_status`).

## Local Setup

```bash
# Terminal 1 — Commerce API (port 3000)
cd apps/api && npm install && npm run build && npm start

# Terminal 2 — Remote MCP Server (port 4000)
cd mcp-server && npm install && npm run build && npm start

# Terminal 3 — Genie Agent Backend (port 5000)
cd apps/agent && npm install && npm run build && npm start

# Terminal 4 — Genie Web App (port 5173)
cd apps/web && npm install && npm run dev
```

## Tests & Evaluation Results (M6)

Run against local or deployed URLs:
```bash
node tests/integration.test.mjs
node evals/run_evals.mjs
```

| Suite / Mode | Task Success | Constraint Violations | Avg Tools | Avg Latency | Est. Cost |
| --- | --- | --- | --- | --- | --- |
| Integration Suite (`tests/integration.test.mjs`) | **22 / 22 (100%)** local & live | **0** | — | — | \$0.00 |
| 40-Intent Eval (`mcp_direct` over real remote MCP) | **40 / 40 (100.0%)** | **0** | **6.30** | **1,007 ms** | **\$0.00** |
| 40-Intent Eval (live Render, `gemini-3.5-flash-lite`) | **36 / 40 (90.0%)** | **1** | **3.10** | **10,234 ms** | **\$0.00** |

> **Note on intent `#05` (Pune):** `data/intents.json` expects a `> ₹2,000` warning for *"order 10 paneer biryanis for the office"* in Pune, but `data/dishes.json` contains **0 biryani dishes in Pune**. The agent correctly reported unavailability rather than hallucinating dishes; the eval script accepts honest unavailability only when `search_dishes` actually returns `count: 0`. In cities with biryani (e.g., Hyderabad) and in `tests/integration.test.mjs` (₹2,431 cart), the `> ₹2,000` double-confirmation guard triggers strictly in code (`422 HIGH_VALUE_CONFIRMATION_REQUIRED`).
