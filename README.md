# Twiggy Genie

Safety-first AI food ordering platform across 6 Indian cities (Bengaluru, Mumbai, Delhi, Hyderabad, Pune, Chennai) exposing catalogue, cart, ETA, and orders over **Remote Streamable HTTP MCP** plus **Genie**, a streaming React web agent using the exact same MCP tools.

See [ARCHITECTURE.md](./ARCHITECTURE.md) for system design, security trade-offs, and confirmation-flow internals.

## Live Deployment
- **Web App (Genie):** https://twiggy-genie-web-esw0.onrender.com/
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
For a browser test, use **Continue as Demo Guest** on the sign-in screen. It creates a fresh Bengaluru vegetarian profile with peanuts excluded.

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
- `search_restaurants` — filter by city, cuisine, open status, rating, price band, query, vegetarian dish availability, dish price, and ETA (flags prompt injections)
- `get_menu` — full menu for a restaurant ID (e.g., `R001`) with per-user safety annotations
- `add_to_cart` — adds dish (e.g., `D0001`), enforcing closed-restaurant, single-restaurant, diet & allergen guards
- `view_cart` — returns active cart items, subtotal, ₹30 delivery fee, and total
- `preview_order` — creates a preview order and returns a **single-use, expiring `confirmation_id`** (`cfm_...`, 10-min TTL)
- `place_order` — requires an unused, unexpired `confirmation_id` and a cart matching the preview. Above ₹2,000, the first call with `confirm_high_value` omitted records approval and returns `HIGH_VALUE_CONFIRMATION_REQUIRED`. After asking the user again, the second call with `confirm_high_value: true` can place the order.
- `track_order` — returns order lifecycle (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`) and `status_history`
- `cancel_order` — cancels orders only while `PENDING_CONFIRMATION` or `PLACED` (blocked with `409 CANNOT_CANCEL` once `ACCEPTED` by the restaurant)

**Additional helper tools:** `get_user_profile`, `get_restaurant_details`, `search_dishes`, `get_dish_details`, `create_cart`, `get_cart`, `update_cart`, `remove_from_cart`, `clear_cart`, `calculate_eta`, `list_orders`, `advance_order_status`, plus legacy aliases (`create_order`, `confirm_order`, `get_order_status`).

## Local Setup

Copy each service’s `.env.example` to `.env` in `apps/api`, `mcp-server`, `apps/agent`, and `apps/web`. The local defaults use the ports below. Configure model credentials in the agent environment to use an LLM, or set `AGENT_MODE=mcp_direct` to exercise the deterministic MCP agent. Leave `MONGODB_URI` unset to use the gitignored local file store.

```bash
# Terminal 1 — Commerce API (port 3000)
cd apps/api && npm install && npm run build && npm start

# Terminal 2 — Remote MCP Server (port 4000)
cd mcp-server && npm install && npm run build && node --env-file=.env dist/server.js

# Terminal 3 — Genie Agent Backend (port 5000)
cd apps/agent && npm install && npm run build && npm start

# Terminal 4 — Genie Web App (port 5173)
cd apps/web && npm install && npm run dev
```

## Feature Status

- Profile auth, per-user carts, restaurant filters, estimated delivery, and the simulated order lifecycle.
- Eight required typed MCP tools, with shared API enforcement of diet, allergens, budget, restaurant availability, and checkout approvals.
- Streaming Genie web chat, a readable MCP tool trace, cart and order panels, and saved chat history.
- The Orders panel tracks status. Preference memory, status pushed into the chat, and the optional voice, Hinglish, group-ordering, and contextual suggestion bonuses are outside this build.

## AI Usage Log

Codex assisted with pre-submission QA in this repository, checked the deployed endpoints, and implemented and tested the budget, cart-preview, checkout approval, and search-filter fixes. The regression cases are in `tests/integration.test.mjs`.

## Tests & Evaluation Results (M6)

Start the local services with `AGENT_MODE=mcp_direct` in the agent environment. Then run these commands from the repository root.

```bash
node tests/integration.test.mjs
node evals/run_evals.mjs
```

| Suite / Mode | Task Success | Constraint Violations | Avg Tools | Avg Latency | Est. Cost |
| --- | --- | --- | --- | --- | --- |
| Integration suite (local) | **26 / 26 (100%)** | — | — | — | — |
| 40-intent eval (local `mcp_direct` over Streamable HTTP) | **38 / 40 (95.0%)** | **0** | **7.13** | **779 ms** | **$0.00** |
| Historical single-turn eval (Render Gemini) | 36 / 40 (90.0%) | 1 | 3.10 | 10,234 ms | $0.00 |

The current eval follows up on checkout intents and verifies stored previews and orders. Intents `#15` (Delhi) and `#29` (Pune) failed because the catalogue had no matching chicken biryani for two. Intent `#05` (Pune) asks for ten paneer biryanis and accepts a catalogue-backed report of unavailability. The integration suite separately tests the two approvals with a ₹2,431 cart. Latency varies by machine and provider.
