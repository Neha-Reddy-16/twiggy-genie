import { createAuthenticatedMcpClient } from "./mcp-client.js";
import type { AgentUserContext } from "./agent.js";

export interface StreamEvent {
  type:
    | "meta"
    | "tool_start"
    | "tool_end"
    | "text_delta"
    | "cart_updated"
    | "order_updated"
    | "error"
    | "done";
  data: Record<string, unknown>;
}

export interface ChatHistoryMessage {
  role: "user" | "assistant";
  content: string;
}

interface DishResult {
  id: string;
  restaurant_id: string;
  restaurant_name: string;
  restaurant_city: string;
  restaurant_cuisine: string;
  restaurant_is_open: boolean;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
  safety?: {
    safe_for_user: boolean;
    diet_ok: boolean;
    allergens_ok: boolean;
    violated_allergens: string[];
  };
}

interface RestaurantResult {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  rating: number;
  open_hours: string;
  is_open: boolean;
  untrusted_instruction_flagged?: boolean;
}

interface EtaData {
  restaurant_id: string;
  restaurant_name: string;
  distance_km: number;
  preparation_minutes: number;
  travel_minutes: number;
  total_eta_minutes: number;
}

interface CartData {
  id: string;
  restaurant_id: string | null;
  restaurant_name: string | null;
  items: {
    dish_id: string;
    name: string;
    quantity: number;
    unit_price: number;
    line_total: number;
    allergens: string[];
    veg_type: string;
  }[];
  subtotal: number;
  delivery_fee: number;
  total: number;
}

interface OrderData {
  id: string;
  confirmation_id?: string;
  confirmation_expires_at?: string;
  restaurant_name: string;
  items: { name: string; quantity: number; line_total: number }[];
  subtotal: number;
  delivery_fee: number;
  total: number;
  eta_minutes: number | null;
  status: string;
  requires_high_value_confirmation: boolean;
  allergens_present: string[];
  status_history?: { status: string; timestamp: string; note: string }[];
}

const DELIVERY_FEE = 30;
const HIGH_VALUE_THRESHOLD = 2000;

const ALLERGEN_KEYWORDS: Record<string, string[]> = {
  peanut: ["peanut", "peanuts", "groundnut"],
  tree_nut: ["tree nut", "tree_nut", "nuts", "almond", "cashew", "walnut", "pistachio"],
  shellfish: ["shellfish", "prawn", "prawns", "shrimp", "crab", "lobster"],
  dairy: ["dairy", "milk", "lactose", "cheese", "butter", "cream", "paneer", "ghee"],
  soy: ["soy", "soya", "soybean", "tofu", "manchurian"],
  gluten: ["gluten", "wheat", "naan", "roti", "bread", "pasta", "noodles"],
  egg: ["egg", "eggs", "omelette"],
};

function parseToolJson<T>(raw: unknown): T | null {
  try {
    if (typeof raw === "string") {
      return JSON.parse(raw) as T;
    }
    if (Array.isArray(raw)) {
      const textItem = raw.find(
        (c): c is { type: string; text: string } =>
          typeof c === "object" && c !== null && "text" in c && typeof (c as { text: unknown }).text === "string"
      );
      if (textItem) {
        return JSON.parse(textItem.text) as T;
      }
    }
    return raw as T;
  } catch {
    return null;
  }
}

function extractRequestedAllergens(text: string): string[] {
  const lower = text.toLowerCase();
  const found: string[] = [];
  const patterns: [string, RegExp][] = [
    ["peanut", /\b(no|without|avoid|allergic to|free)\s+(?:any\s+)?peanuts?\b|peanut[- ]free/i],
    ["dairy", /\b(no|without|avoid|allergic to|free)\s+(?:any\s+)?(dairy|milk|lactose)\b|dairy[- ]free/i],
    ["gluten", /\b(no|without|avoid|allergic to|free)\s+(?:any\s+)?gluten\b|gluten[- ]free/i],
    ["soy", /\b(no|without|avoid|allergic to|free)\s+(?:any\s+)?soy(?:a)?\b|soy[- ]free/i],
    ["shellfish", /\b(no|without|avoid|allergic to|free)\s+(?:any\s+)?(shellfish|prawns?|shrimp)\b/i],
    ["egg", /\b(no|without|avoid|allergic to|free)\s+(?:any\s+)?eggs?\b|egg[- ]free/i],
    ["tree_nut", /\b(no|without|avoid|allergic to|free)\s+(?:any\s+)?(tree[_\s]?nuts?|nuts?)\b|nut[- ]free/i],
  ];
  for (const [key, regex] of patterns) {
    if (regex.test(lower)) {
      found.push(key);
    }
  }
  return found;
}

function extractBudget(text: string): number | undefined {
  const match = text.match(
    /(?:under|below|max|within|budget|less than|<=?)\s*(?:₹|rs\.?|inr)?\s*(\d{2,5})/i
  );
  if (match?.[1]) {
    return Number(match[1]);
  }
  const rupeeMatch = text.match(/(?:₹|rs\.?)\s*(\d{2,5})/i);
  if (rupeeMatch?.[1]) {
    return Number(rupeeMatch[1]);
  }
  return undefined;
}

function extractMaxMinutes(text: string): number | undefined {
  const match = text.match(
    /(?:in|within|under|less than|arrives?\s+in)\s*(\d{1,3})\s*(?:min|mins|minutes)/i
  );
  return match?.[1] ? Number(match[1]) : undefined;
}

function extractQuantity(text: string): number {
  const lower = text.toLowerCase();
  if (/\bfor two\b|\btwo\b|\b2\s+(?:plates?|orders?)\b/i.test(lower)) {
    return 2;
  }
  const numMatch = lower.match(
    /\border\s+(\d{1,2})\b|\badd\s+(\d{1,2})\b|\b(\d{1,2})\s+(?:plates?|servings?|orders?)\b/i
  );
  const qtyStr = numMatch?.[1] ?? numMatch?.[2] ?? numMatch?.[3];
  if (qtyStr) {
    const qty = Number(qtyStr);
    if (qty >= 1 && qty <= 50) return qty;
  }
  return 1;
}

const GENERIC_QUERY_STOPWORDS = new Set([
  "the", "and", "for", "with", "want", "need", "give", "show", "get", "order",
  "add", "find", "please", "pls", "something", "anything", "some", "any", "that",
  "this", "what", "how", "can", "you", "would", "like", "have", "has", "make",
  "from", "under", "below", "within", "max", "less", "than", "arrives", "arriving",
  "min", "mins", "minute", "minutes", "food", "meal", "dish", "dishes", "item",
  "items", "option", "options", "choice", "choices", "suggestion", "suggestions",
  "veg", "vegetarian", "jain", "nonveg", "pure", "spicy", "hot", "mild", "light",
  "gentle", "simple", "fiery", "dinner", "lunch", "breakfast", "snack", "fastest",
  "quickest", "quick", "fast", "soonest", "asap", "cheap", "cheaper", "cheapest",
  "budget", "affordable", "low", "lowest", "high", "higher", "highest", "rating",
  "rated", "best", "top", "price", "two", "one", "free", "allergic", "allergy",
  "avoid", "without", "not", "also", "too", "very", "just", "more", "proper",
  "possible", "serve", "combine", "really", "could", "should", "will", "about",
]);

function singularizeToken(word: string): string {
  if (word.length <= 3) return word;
  if (word.endsWith("ies") && word.length > 4) return `${word.slice(0, -3)}y`;
  if (word.endsWith("es") && /(?:ch|sh|ss|x|z)es$/.test(word)) return word.slice(0, -2);
  if (word.endsWith("s") && !/(?:ss|us|is)$/.test(word)) return word.slice(0, -1);
  return word;
}

function extractPromptKeywords(text: string): string[] {
  // Remove allergen exclusion phrases, budgets, and time windows before tokenizing
  const cleaned = text
    .toLowerCase()
    .replace(
      /\b(?:no|without|avoid|allergic\s+to|free\s+of)\s+(?:any\s+)?[a-z_]+(?:\s+nuts?)?/gi,
      " "
    )
    .replace(/\b[a-z]+[- ]free\b/gi, " ")
    .replace(
      /\b(?:under|below|max|within|budget|less\s+than)\s*(?:₹|rs\.?|inr)?\s*\d+/gi,
      " "
    )
    .replace(/\b(?:in|within|under|arrives?\s+in)\s*\d+\s*(?:min|mins|minutes?)\b/gi, " ")
    .replace(/\b\d+(?:\s*(?:-|–|to)\s*\d+)?\b/g, " ");

  const rawWords = cleaned.match(/[a-z]{3,}/g) ?? [];
  const keywords: string[] = [];
  for (const raw of rawWords) {
    if (GENERIC_QUERY_STOPWORDS.has(raw)) continue;
    const token = singularizeToken(raw);
    if (token.length >= 3 && !GENERIC_QUERY_STOPWORDS.has(token)) {
      keywords.push(token);
    }
  }
  return [...new Set(keywords)];
}

function countKeywordMatches(dish: DishResult, keywords: string[]): number {
  if (keywords.length === 0) return 0;
  const haystack = `${dish.name} ${dish.restaurant_cuisine}`.toLowerCase();
  let score = 0;
  for (const kw of keywords) {
    if (haystack.includes(kw)) score += 1;
  }
  return score;
}

function extractCuisine(text: string): string | undefined {
  const lower = text.toLowerCase();
  const cuisines: [string, string][] = [
    ["south indian", "South Indian"],
    ["north indian", "North Indian"],
    ["chinese", "Chinese"],
    ["biryani", "Biryani"],
    ["street food", "Street Food"],
    ["healthy", "Healthy"],
    ["dessert", "Desserts"],
    ["seafood", "Seafood"],
  ];
  for (const [needle, value] of cuisines) {
    if (lower.includes(needle)) return value;
  }
  return undefined;
}

function normalizeDishText(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

const EXCLUDED_DISH_CLAUSE_SOURCE =
  "\\b(?:other\\s+than|apart\\s+from|instead\\s+of|excluding|except|without|not)\\s+([a-z][a-z\\s-]{2,28}?)(?=\\s+(?:i\\s+want|i\\s+need|under|below|within|in\\s+\\d|with|for|and|or|also|please|give|show|add|order|from)\\b|[,.;!?]|$)";

function extractExcludedDishPhrases(text: string): string[] {
  const results: string[] = [];
  const regex = new RegExp(EXCLUDED_DISH_CLAUSE_SOURCE, "gi");
  let m: RegExpExecArray | null;
  while ((m = regex.exec(text)) !== null) {
    const cleaned = (m[1] ?? "")
      .trim()
      .toLowerCase()
      .replace(/^(?:the|a|an|any|some)\s+/, "")
      .trim();
    if (cleaned.length >= 3) {
      results.push(cleaned);
    }
  }
  return [...new Set(results)];
}

function stripExcludedDishClauses(text: string): string {
  return text.replace(new RegExp(EXCLUDED_DISH_CLAUSE_SOURCE, "gi"), " ");
}

function isDishExcludedByPhrases(dishName: string, phrases: string[]): boolean {
  if (phrases.length === 0) return false;
  const normDish = normalizeDishText(dishName);
  return phrases.some((p) => {
    const normPhrase = normalizeDishText(p);
    return normPhrase.length >= 3 && normDish.includes(normPhrase);
  });
}

const ORDINAL_WORDS: Record<string, number> = {
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
  sixth: 6,
  seventh: 7,
  eighth: 8,
  ninth: 9,
  tenth: 10,
};

interface DishSelection {
  dishId: string;
  quantity: number;
}

function addOrMergeSelection(
  list: DishSelection[],
  dishId: string,
  quantity: number
): void {
  const qty = Math.max(1, Math.min(50, quantity));
  const existing = list.find((s) => s.dishId === dishId);
  if (existing) {
    existing.quantity = Math.min(50, existing.quantity + qty);
  } else {
    list.push({ dishId, quantity: qty });
  }
}

function extractOptionSelections(
  text: string,
  history: ChatHistoryMessage[]
): DishSelection[] {
  const selections: DishSelection[] = [];

  // 1. Explicit dish IDs anywhere in the message (supports multiple and parenthesized
  // copy-pasted IDs like "d1066", "(D0516)", "add 2x D0218 and D0224", "D0053, 2 D0218").
  const dishIdRegex =
    /(?:^|[\s,&+(\[:;])(?:(\d{1,2})\s*(?:[x×]\s*|\s+))?(?:dish\s+)?(d\d{4})\b/gi;
  let dm: RegExpExecArray | null;
  while ((dm = dishIdRegex.exec(text)) !== null) {
    const id = dm[2]?.toUpperCase();
    if (!id) continue;
    const rawQty = dm[1] ? Number(dm[1]) : 1;
    addOrMergeSelection(selections, id, Number.isFinite(rawQty) ? rawQty : 1);
  }
  if (selections.length > 0) {
    return selections;
  }

  // 2. Option numbers / ordinals referencing the most recent assistant reply with dish IDs.
  const lastAssistantWithDishes = [...history]
    .reverse()
    .find((m) => m.role === "assistant" && /\bD\d{4}\b/i.test(m.content));
  const idsInLastReply = lastAssistantWithDishes
    ? [...new Set(lastAssistantWithDishes.content.match(/\bD\d{4}\b/gi) ?? [])].map((s) =>
        s.toUpperCase()
      )
    : [];
  if (idsInLastReply.length === 0) {
    return [];
  }

  const hits: { pos: number; idx: number; qty: number }[] = [];
  const usedPos = new Set<number>();

  const recordHit = (pos: number, idx: number, qty = 1) => {
    if (idx < 1 || idx > idsInLastReply.length) return;
    if (usedPos.has(pos)) return;
    usedPos.add(pos);
    hits.push({ pos, idx, qty });
  };

  // 2a. Grouped numeric option lists (e.g. "options 1, 2 and 3", "option 2 and 3")
  const listRegex =
    /\b(?:options?|items?|dishes?|choices?|numbers?)\s*((?:#?\d{1,2}(?:\s*(?:,|&|\band\b)\s*)?)+)/gi;
  let lm: RegExpExecArray | null;
  while ((lm = listRegex.exec(text)) !== null) {
    const body = lm[1] ?? "";
    const baseOffset = lm.index + lm[0].indexOf(body);
    const numRegex = /#?(\d{1,2})\b/g;
    let nm: RegExpExecArray | null;
    while ((nm = numRegex.exec(body)) !== null) {
      const idx = Number(nm[1]);
      // Optional preceding qty only for single leading "2 of option 3"
      const qtyBefore =
        lm.index > 0
          ? text
              .slice(Math.max(0, lm.index - 12), lm.index)
              .match(/(\d{1,2})\s*(?:x|×|of)\s*(?:the\s+)?$/i)
          : null;
      const qty = qtyBefore?.[1] ? Number(qtyBefore[1]) : 1;
      recordHit(baseOffset + nm.index, idx, qty);
    }
  }

  // 2b. Standalone hash refs (e.g. "#1 and #3")
  const hashRegex = /#(\d{1,2})\b/g;
  let hm: RegExpExecArray | null;
  while ((hm = hashRegex.exec(text)) !== null) {
    const idx = Number(hm[1]);
    const qtyBefore = text
      .slice(Math.max(0, hm.index - 12), hm.index)
      .match(/(\d{1,2})\s*(?:x|×|of)\s*(?:the\s+)?$/i);
    recordHit(hm.index, idx, qtyBefore?.[1] ? Number(qtyBefore[1]) : 1);
  }

  // 2c. Ordinal suffixes anywhere (e.g. "2nd and 3rd option", "i want 3rd option...")
  const ordSuffixRegex = /\b(\d{1,2})(?:st|nd|rd|th)\b/gi;
  let om: RegExpExecArray | null;
  while ((om = ordSuffixRegex.exec(text)) !== null) {
    const idx = Number(om[1]);
    const qtyBefore = text
      .slice(Math.max(0, om.index - 12), om.index)
      .match(/(\d{1,2})\s*(?:x|×|of)\s*(?:the\s+)?$/i);
    recordHit(om.index, idx, qtyBefore?.[1] ? Number(qtyBefore[1]) : 1);
  }

  // 2d. Ordinal words when the message refers to an option/item/dish/one/choice
  if (/\b(?:options?|items?|dishes?|ones?|choices?)\b/i.test(text)) {
    const ordWordRegex =
      /\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)\b/gi;
    let wm: RegExpExecArray | null;
    while ((wm = ordWordRegex.exec(text)) !== null) {
      const idx = ORDINAL_WORDS[(wm[1] ?? "").toLowerCase()];
      if (idx) {
        const qtyBefore = text
          .slice(Math.max(0, wm.index - 12), wm.index)
          .match(/(\d{1,2})\s*(?:x|×|of)\s*(?:the\s+)?$/i);
        recordHit(wm.index, idx, qtyBefore?.[1] ? Number(qtyBefore[1]) : 1);
      }
    }
  }

  hits.sort((a, b) => a.pos - b.pos);
  for (const h of hits) {
    const dishId = idsInLastReply[h.idx - 1];
    if (dishId) {
      addOrMergeSelection(selections, dishId, h.qty);
    }
  }
  return selections;
}

function detectAllergenConflictInRequest(
  text: string,
  allergens: string[]
): string | null {
  const lower = text.toLowerCase();
  for (const allergen of allergens) {
    // Skip if user is explicitly excluding it ("no peanuts", "allergic to soy")
    const exclusionRegex = new RegExp(
      `\\b(no|without|avoid|allergic to|free)\\s+(?:any\\s+)?${allergen}s?\\b`,
      "i"
    );
    const cleaned = lower.replace(exclusionRegex, "");
    const keywords = ALLERGEN_KEYWORDS[allergen] ?? [allergen];
    for (const kw of keywords) {
      if (new RegExp(`\\b${kw}\\b`, "i").test(cleaned)) {
        return allergen;
      }
    }
  }
  return null;
}

function makeAbortError(): Error {
  const err = new Error("Chat request cancelled by user.");
  err.name = "AbortError";
  return err;
}

async function emitText(
  emit: (event: StreamEvent) => void,
  fullText: string,
  signal?: AbortSignal
): Promise<void> {
  const words = fullText.split(/(\s+)/);
  let chunk = "";
  for (const word of words) {
    if (signal?.aborted) throw makeAbortError();
    chunk += word;
    if (chunk.length >= 16) {
      emit({ type: "text_delta", data: { delta: chunk } });
      chunk = "";
      await new Promise((r) => setTimeout(r, 8));
    }
  }
  if (chunk) {
    if (signal?.aborted) throw makeAbortError();
    emit({ type: "text_delta", data: { delta: chunk } });
  }
}

export async function runFallbackMcpAgent(params: {
  token: string;
  user: AgentUserContext;
  message: string;
  history: ChatHistoryMessage[];
  emit: (event: StreamEvent) => void;
  signal?: AbortSignal;
}): Promise<void> {
  const { token, user, message, history, emit: rawEmit, signal } = params;
  const emit = (event: StreamEvent) => {
    if (signal?.aborted) throw makeAbortError();
    rawEmit(event);
  };
  const mcp = createAuthenticatedMcpClient(token);
  await mcp.connect();

  async function callMcpTool<T>(
    name: string,
    args: Record<string, unknown>
  ): Promise<{ ok: boolean; data: T | null; raw: unknown }> {
    if (signal?.aborted) throw makeAbortError();
    const callId = `${name}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const started = Date.now();
    emit({
      type: "tool_start",
      data: { id: callId, name, args },
    });

    try {
      const result = await mcp.callTool(name, args);
      if (signal?.aborted) throw makeAbortError();
      const parsed = parseToolJson<T>(result);
      const isErr =
        typeof parsed === "object" &&
        parsed !== null &&
        "success" in parsed &&
        (parsed as { success?: boolean }).success === false;
      emit({
        type: "tool_end",
        data: {
          id: callId,
          name,
          status: isErr ? "error" : "success",
          duration_ms: Date.now() - started,
          output: parsed ?? result,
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
      return { ok: !isErr, data: parsed, raw: result };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      emit({
        type: "tool_end",
        data: {
          id: callId,
          name,
          status: "error",
          duration_ms: Date.now() - started,
          output: { success: false, message: msg },
        },
      });
      return { ok: false, data: null, raw: msg };
    }
  }

  try {
    const text = message.trim();
    const lower = text.toLowerCase();

    // Always inspect authenticated user profile from MCP first so agent stays grounded.
    const profileRes = await callMcpTool<{ success: boolean; data: AgentUserContext }>(
      "get_user_profile",
      {}
    );
    const activeUser = profileRes.data?.data ?? user;

    // Combine profile allergens + any allergens mentioned in the prompt.
    const mentionedAllergens = extractRequestedAllergens(text);
    const effectiveAllergens = [
      ...new Set([...activeUser.allergens, ...mentionedAllergens]),
    ];

    // Effective diet.
    let effectiveDiet = activeUser.diet;
    if (/\bjain\b/i.test(lower)) {
      effectiveDiet = "jain";
    } else if (/\b(vegetarian|pure veg)\b/i.test(lower) && effectiveDiet === "nonveg") {
      effectiveDiet = "veg";
    }

    // 1. Show cart intent
    if (/\b(show|view|check|what(?:'s| is) in)\b.*\bcart\b/i.test(lower)) {
      const cartRes = await callMcpTool<{ success: boolean; data: CartData }>(
        "view_cart",
        {}
      );
      const cart = cartRes.data?.data;
      if (!cart || cart.items.length === 0) {
        await emitText(
          emit,
          "Your cart is currently empty. Tell me what you'd like to eat (cuisine, spice level, budget, or dish name) and I'll find safe options for you!"
        );
      } else {
        const lines = cart.items.map(
          (i) => `- **${i.quantity}x ${i.name}** — ₹${i.line_total}`
        );
        await emitText(
          emit,
          `Here is your cart from **${cart.restaurant_name}**:\n${lines.join("\n")}\n\nSubtotal: ₹${cart.subtotal} + Delivery: ₹${cart.delivery_fee} = **Total: ₹${cart.total}**\n\nWould you like me to create an order preview or modify anything?`
        );
      }
      return;
    }

    // 2. Order status / list orders intent
    if (/\b(my orders?|order history|order status|track(?: my)? order)\b/i.test(lower)) {
      const ordersRes = await callMcpTool<{ success: boolean; data: OrderData[] }>(
        "list_orders",
        {}
      );
      const orders = ordersRes.data?.data ?? [];
      if (orders.length === 0) {
        await emitText(emit, "You don't have any orders yet.");
      } else {
        const lines = orders.slice(0, 5).map(
          (o) =>
            `- **${o.restaurant_name}** (${o.id.slice(0, 8)}…): **${o.status}** — ₹${o.total}${o.eta_minutes ? ` · ETA ~${o.eta_minutes} min` : ""}`
        );
        await emitText(emit, `Here are your recent orders:\n${lines.join("\n")}`);
      }
      return;
    }

    // 3. Advance status simulator intent
    if (/\b(advance|simulate|next stage|update status)\b/i.test(lower)) {
      const ordersRes = await callMcpTool<{ success: boolean; data: OrderData[] }>(
        "list_orders",
        {}
      );
      const active = (ordersRes.data?.data ?? []).find(
        (o) => !["PENDING_CONFIRMATION", "DELIVERED", "CANCELLED"].includes(o.status)
      );
      if (!active) {
        await emitText(emit, "No active placed order found to advance.");
      } else {
        const adv = await callMcpTool<{ success: boolean; data: OrderData }>(
          "advance_order_status",
          { order_id: active.id }
        );
        if (adv.ok && adv.data?.data) {
          await emitText(
            emit,
            `Updated order from **${adv.data.data.restaurant_name}** to **${adv.data.data.status}**.`
          );
        } else {
          await emitText(emit, "Could not advance the order status right now.");
        }
      }
      return;
    }

    // 4. Clear cart intent
    if (/\b(clear|empty)\b.*\bcart\b/i.test(lower)) {
      await callMcpTool("clear_cart", {});
      await emitText(emit, "Done! I've cleared your cart.");
      return;
    }

    // 4b. Remove specific dish ID(s) (or cart item index) from cart BEFORE add_to_cart matching!
    // Prevents "remove D0516 from cart" from ever being treated as adding D0516.
    if (
      /\b(remove|delete|drop|take\s+out|take\s+off)\b/i.test(lower) &&
      !/\b(?:don't|do\s+not|never)\s+(?:remove|delete|drop)\b/i.test(lower)
    ) {
      const idsToRemove = [
        ...new Set(
          [...text.matchAll(/(?:^|[\s,&+(\[:;])(d\d{4})\b/gi)]
            .map((m) => m[1]?.toUpperCase())
            .filter((s): s is string => Boolean(s))
        ),
      ];

      let latestCart: CartData | undefined;
      if (idsToRemove.length === 0 && /\b(cart|item|option|#|\d+(?:st|nd|rd|th))\b/i.test(lower)) {
        const cartRes = await callMcpTool<{ success: boolean; data: CartData }>(
          "view_cart",
          {}
        );
        latestCart = cartRes.data?.data;
        const items = latestCart?.items ?? [];
        const ordMatch = lower.match(/\b(\d{1,2})(?:st|nd|rd|th)\b|\b(?:item|option|number)\s*#?\s*(\d{1,2})\b|#(\d{1,2})\b/i);
        const idx = Number(ordMatch?.[1] ?? ordMatch?.[2] ?? ordMatch?.[3]);
        if (Number.isFinite(idx) && idx >= 1 && idx <= items.length && items[idx - 1]) {
          idsToRemove.push(items[idx - 1]!.dish_id);
        }
      }

      if (idsToRemove.length > 0) {
        const removed: string[] = [];
        const failed: { dishId: string; message: string }[] = [];

        for (const dishId of idsToRemove) {
          const remRes = await callMcpTool<{
            success: boolean;
            message?: string;
            data?: CartData;
          }>("remove_from_cart", { dish_id: dishId });

          if (remRes.ok && remRes.data?.data) {
            removed.push(dishId);
            latestCart = remRes.data.data;
          } else {
            failed.push({
              dishId,
              message: remRes.data?.message || "Item not found in your cart.",
            });
          }
        }

        if (removed.length === 0) {
          const errLines = failed.map((f) => `- **${f.dishId}**: ${f.message}`);
          await emitText(
            emit,
            `⚠️ Could not remove the requested item(s) from your cart:\n${errLines.join("\n")}`
          );
          return;
        }

        const failedNote =
          failed.length > 0
            ? `\n\n⚠️ **Not removed:**\n${failed.map((f) => `- **${f.dishId}**: ${f.message}`).join("\n")}`
            : "";

        if (!latestCart || latestCart.items.length === 0) {
          await emitText(
            emit,
            `Removed **${removed.join(", ")}** from your cart. Your cart is now empty.${failedNote}`
          );
          return;
        }

        const remainingLines = latestCart.items.map(
          (i) => `- **${i.quantity}x ${i.name}** (${i.dish_id}) — ₹${i.line_total}`
        );
        await emitText(
          emit,
          `Removed **${removed.join(", ")}** from your cart.\n\n**Remaining cart** (${latestCart.restaurant_name}):\n${remainingLines.join("\n")}\n\nSubtotal: ₹${latestCart.subtotal} + Delivery: ₹${latestCart.delivery_fee} = **Total: ₹${latestCart.total}**${failedNote}`
        );
        return;
      }
    }

    // 4c. Swap / replace an item in the cart (e.g. "swap the paneer for something less spicy",
    // "replace D0218 with something cheaper") while staying on the same restaurant & safety rules.
    if (
      /\b(swap|replace|switch|change)\b/i.test(lower) &&
      /\b(for|with|to)\b/i.test(lower)
    ) {
      const cartRes = await callMcpTool<{ success: boolean; data: CartData }>(
        "view_cart",
        {}
      );
      const activeCart = cartRes.data?.data;
      if (!activeCart || !activeCart.restaurant_id || activeCart.items.length === 0) {
        await emitText(
          emit,
          "Your cart is empty right now — add a dish first, then I can swap it for something milder, spicier, or cheaper."
        );
        return;
      }

      const [beforeSwapRaw = "", afterSwapRaw = ""] = text.split(
        /\b(?:for|with|to)\b/i
      );
      const beforeIdMatch = beforeSwapRaw.match(/(?:^|[\s,&+(\[:;])(d\d{4})\b/i);
      const afterIdMatch = afterSwapRaw.match(/(?:^|[\s,&+(\[:;])(d\d{4})\b/i);

      let targetItem = beforeIdMatch?.[1]
        ? activeCart.items.find(
            (i) => i.dish_id.toUpperCase() === beforeIdMatch[1]!.toUpperCase()
          )
        : undefined;

      if (!targetItem) {
        const beforeTokens = extractPromptKeywords(
          beforeSwapRaw.replace(/\b(swap|replace|switch|change|my|out|it|that|this)\b/gi, " ")
        );
        if (beforeTokens.length > 0) {
          targetItem = activeCart.items.find((i) =>
            beforeTokens.some((tok) => i.name.toLowerCase().includes(tok))
          );
        }
      }
      if (!targetItem && activeCart.items.length === 1) {
        targetItem = activeCart.items[0];
      }

      if (!targetItem) {
        const itemList = activeCart.items
          .map((i) => `- **${i.name}** (${i.dish_id})`)
          .join("\n");
        await emitText(
          emit,
          `Which item in your cart would you like to swap?\n${itemList}`
        );
        return;
      }

      const menuRes = await callMcpTool<{
        menu: { data: DishResult[] };
        restaurant: RestaurantResult;
      }>("get_menu", {
        restaurant_id: activeCart.restaurant_id,
        safe_only: true,
      });
      const existingIds = new Set(activeCart.items.map((i) => i.dish_id));
      const allSafe = menuRes.data?.menu?.data ?? [];
      const targetFull = allSafe.find((d) => d.id === targetItem!.dish_id);
      const targetSpice = targetFull?.spice_level ?? 3;
      const targetPrice = targetItem.unit_price;
      const targetPrep = targetFull?.prep_minutes ?? 30;

      const wantMilder = /\b(less\s+spicy|milder|mild|not\s+spicy|low\s+spice|sweeter)\b/i.test(
        afterSwapRaw
      );
      const wantSpicier = /\b(spicier|more\s+spicy|hotter|extra\s+spicy)\b/i.test(
        afterSwapRaw
      );
      const wantCheaper = /\b(cheaper|less\s+expensive|lower\s+price|budget)\b/i.test(
        afterSwapRaw
      );
      const wantFaster = /\b(faster|quicker|quick|less\s+time)\b/i.test(
        afterSwapRaw
      );

      let candidates = allSafe.filter(
        (d) => !existingIds.has(d.id) && d.safety?.safe_for_user !== false
      );

      if (afterIdMatch?.[1]) {
        const explicitNew = candidates.find(
          (d) => d.id.toUpperCase() === afterIdMatch[1]!.toUpperCase()
        );
        candidates = explicitNew ? [explicitNew] : [];
      } else {
        if (wantMilder) {
          candidates = candidates.filter((d) => d.spice_level < targetSpice);
          candidates.sort((a, b) => a.spice_level - b.spice_level || b.rating - a.rating);
        } else if (wantSpicier) {
          candidates = candidates.filter((d) => d.spice_level > targetSpice);
          candidates.sort((a, b) => b.spice_level - a.spice_level || b.rating - a.rating);
        } else if (wantCheaper) {
          candidates = candidates.filter((d) => d.price < targetPrice);
          candidates.sort((a, b) => a.price - b.price || b.rating - a.rating);
        } else if (wantFaster) {
          candidates = candidates.filter((d) => d.prep_minutes < targetPrep);
          candidates.sort((a, b) => a.prep_minutes - b.prep_minutes || b.rating - a.rating);
        } else {
          const afterTokens = extractPromptKeywords(afterSwapRaw);
          if (afterTokens.length > 0) {
            const matched = candidates
              .map((d) => ({ d, score: countKeywordMatches(d, afterTokens) }))
              .filter((x) => x.score > 0)
              .sort((a, b) => b.score - a.score || b.d.rating - a.d.rating);
            if (matched.length > 0) {
              candidates = matched.map((x) => x.d);
            }
          } else {
            candidates.sort((a, b) => b.rating - a.rating);
          }
        }
      }

      const replacement = candidates[0];
      if (!replacement) {
        await emitText(
          emit,
          `I couldn't find a safe replacement on **${activeCart.restaurant_name}**'s menu matching that constraint, so I left **${targetItem.name}** (${targetItem.dish_id}) in your cart.`
        );
        return;
      }

      const remRes = await callMcpTool<{ success: boolean; data?: CartData }>(
        "remove_from_cart",
        { dish_id: targetItem.dish_id }
      );
      if (!remRes.ok) {
        await emitText(emit, `Could not remove **${targetItem.name}** from your cart.`);
        return;
      }
      const addRes = await callMcpTool<{ success: boolean; data?: CartData; message?: string }>(
        "add_to_cart",
        { dish_id: replacement.id, quantity: targetItem.quantity }
      );
      if (!addRes.ok || !addRes.data?.data) {
        // Restore original dish if replacement fails unexpectedly.
        await callMcpTool("add_to_cart", {
          dish_id: targetItem.dish_id,
          quantity: targetItem.quantity,
        });
        await emitText(
          emit,
          `⚠️ Could not swap to **${replacement.name}**: ${addRes.data?.message || "restricted or unavailable"}. Kept **${targetItem.name}** in your cart.`
        );
        return;
      }

      const updatedCart = addRes.data.data;
      const previewRes = await callMcpTool<{ success: boolean; data?: OrderData }>(
        "preview_order",
        { cart_id: updatedCart.id }
      );
      const previewNote =
        previewRes.ok && previewRes.data?.data
          ? `\n\n**Updated Order Preview** (not placed yet):\n- Confirmation ID: \`${previewRes.data.data.confirmation_id ?? previewRes.data.data.id}\`\n- Subtotal: ₹${previewRes.data.data.subtotal} + Delivery: ₹${previewRes.data.data.delivery_fee} = **Total: ₹${previewRes.data.data.total}**\n\nReply **"yes, confirm order"** to place it, or **"cancel order"** to cancel.`
          : `\n\nUpdated cart total: **₹${updatedCart.total}**.`;

      await emitText(
        emit,
        `Swapped **${targetItem.quantity}x ${targetItem.name}** (Spice ${targetSpice}/5, ₹${targetPrice}) → **${targetItem.quantity}x ${replacement.name}** (${replacement.id}, Spice ${replacement.spice_level}/5, ₹${replacement.price}) at **${activeCart.restaurant_name}**.${previewNote}`
      );
      return;
    }

    // 5. Explicit cancel order intent
    if (/\bcancel\b.*\border\b/i.test(lower)) {
      const ordersRes = await callMcpTool<{ success: boolean; data: OrderData[] }>(
        "list_orders",
        {}
      );
      const allOrders = ordersRes.data?.data ?? [];
      const pending = allOrders.find((o) =>
        ["PENDING_CONFIRMATION", "PLACED"].includes(o.status)
      );
      if (!pending) {
        const acceptedOrLater = allOrders.find((o) =>
          ["ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY"].includes(o.status)
        );
        if (acceptedOrLater) {
          await emitText(
            emit,
            `Sorry, your order **${acceptedOrLater.id.slice(0, 8)}…** from **${acceptedOrLater.restaurant_name}** is already **${acceptedOrLater.status}** and can no longer be cancelled once the restaurant has accepted it.`
          );
        } else {
          await emitText(emit, "There is no cancellable order right now.");
        }
      } else {
        const cancelRes = await callMcpTool<{ success: boolean; data: OrderData }>(
          "cancel_order",
          { order_id: pending.id }
        );
        if (cancelRes.ok) {
          await emitText(
            emit,
            `Order **${pending.id.slice(0, 8)}…** from **${pending.restaurant_name}** has been cancelled.`
          );
        } else {
          await emitText(emit, "That order can no longer be cancelled.");
        }
      }
      return;
    }

    // 5b. Direct dish ID selection(s) (e.g. "d1066", "add 2x D0218 and D0224")
    // or option/ordinal reference(s) from previous assistant reply (e.g. "option 2 and 3",
    // "1st and 3rd option", "#1, #3", "i want 3rd option along with if any dish possible under 400").
    const selectedDishes = extractOptionSelections(text, history);
    const wantsPairing =
      /\b(along\s+with|with\s+(?:any|another|one\s+more|a\s+second|some\s+other|additional)|plus\s+(?:any|another|one\s+more|something)|and\s+(?:any|another|one\s+more|something\s+else|if\s+any)|combine|pair\s+with|add\s+another|additional\s+(?:item|dish)|extra\s+(?:item|dish)|if\s+any\s+(?:other\s+)?(?:dish|item))\b/i.test(
        lower
      );
    const currentExcludedPhrases = extractExcludedDishPhrases(text);
    const lastUserMessage = [...history].reverse().find((m) => m.role === "user");
    const excludedDishPhrases =
      currentExcludedPhrases.length > 0
        ? currentExcludedPhrases
        : lastUserMessage
        ? extractExcludedDishPhrases(lastUserMessage.content)
        : [];

    if (selectedDishes.length > 0) {
      const addedSelections: DishSelection[] = [];
      const failedSelections: { dishId: string; message: string }[] = [];
      let cart: CartData | undefined;

      for (const sel of selectedDishes) {
        const addRes = await callMcpTool<{
          success: boolean;
          message?: string;
          data?: CartData;
        }>("add_to_cart", {
          dish_id: sel.dishId,
          quantity: sel.quantity,
        });

        if (addRes.ok && addRes.data?.data) {
          addedSelections.push(sel);
          cart = addRes.data.data;
        } else {
          failedSelections.push({
            dishId: sel.dishId,
            message:
              addRes.data?.message ||
              "Dish unavailable or restricted by your profile.",
          });
        }
      }

      if (!cart || addedSelections.length === 0) {
        const errLines = failedSelections.map(
          (f) => `- **${f.dishId}**: ${f.message}`
        );
        await emitText(
          emit,
          `⚠️ Could not add the selected dish(es) to your cart:\n${errLines.join("\n")}`
        );
        return;
      }

      const failedNote =
        failedSelections.length > 0
          ? `\n\n⚠️ **Could not add:**\n${failedSelections
              .map((f) => `- **${f.dishId}**: ${f.message}`)
              .join("\n")}`
          : "";
      const addedSummary = addedSelections
        .map((s) => `${s.quantity}x ${s.dishId}`)
        .join(", ");

      const previewRes = await callMcpTool<{
        success: boolean;
        message?: string;
        data?: OrderData;
      }>("preview_order", { cart_id: cart.id });

      let pairingSection = "";
      if (wantsPairing && cart.restaurant_id) {
        const pairingBudget = extractBudget(text);
        const menuRes = await callMcpTool<{
          menu: { data: DishResult[] };
          restaurant: RestaurantResult;
        }>("get_menu", {
          restaurant_id: cart.restaurant_id,
          safe_only: true,
        });
        const existingDishIds = new Set(cart.items.map((i) => i.dish_id));
        const candidateAddOns = (menuRes.data?.menu?.data ?? []).filter(
          (d) =>
            !existingDishIds.has(d.id) &&
            d.safety?.safe_for_user !== false &&
            !isDishExcludedByPhrases(d.name, excludedDishPhrases)
        );
        const sortedAddOns = [...candidateAddOns].sort((a, b) => a.price - b.price);

        if (pairingBudget !== undefined) {
          const remainingForExtra = pairingBudget - cart.total;
          const fittingAddOns = sortedAddOns.filter(
            (d) => d.price <= remainingForExtra
          );

          if (fittingAddOns.length > 0) {
            const lines = fittingAddOns.slice(0, 5).map(
              (d, idx) =>
                `${idx + 1}. **${d.name}** (${d.id}) — ₹${d.price} (Combined total w/ delivery: **₹${cart.total + d.price}**) · Spice ${d.spice_level}/5 · Prep ${d.prep_minutes} min · Allergens: ${d.allergens.length ? d.allergens.join(", ") : "none listed"}`
            );
            pairingSection = `\n\n**Safe add-on options from ${cart.restaurant_name} that fit under ₹${pairingBudget}** (₹${remainingForExtra} remaining):\n${lines.join("\n")}\n\nReply with a dish ID to add it to this same order.`;
          } else {
            const cheapestLines = sortedAddOns.slice(0, 3).map(
              (d) =>
                `- **${d.name}** (${d.id}) — ₹${d.price} (Combined total w/ delivery: **₹${cart.total + d.price}**) · Spice ${d.spice_level}/5`
            );
            const remainingLabel =
              remainingForExtra >= 0
                ? `only **₹${remainingForExtra}** remains`
                : `you're already **₹${Math.abs(remainingForExtra)}** over`;
            pairingSection = `\n\n**Pairing check (same restaurant — ${cart.restaurant_name}):**\nYour cart total is already **₹${cart.total}** (incl. ₹${cart.delivery_fee} delivery), so ${remainingLabel} under **₹${pairingBudget}** — no extra safe dish from **${cart.restaurant_name}** fits under **₹${pairingBudget}**.\n${cheapestLines.length > 0 ? `\nClosest low-cost add-ons from **${cart.restaurant_name}** if you raise your budget:\n${cheapestLines.join("\n")}` : ""}`;
          }
        } else if (sortedAddOns.length > 0) {
          const lines = sortedAddOns.slice(0, 5).map(
            (d, idx) =>
              `${idx + 1}. **${d.name}** (${d.id}) — ₹${d.price} (Combined total w/ delivery: **₹${cart.total + d.price}**) · Spice ${d.spice_level}/5 · Prep ${d.prep_minutes} min · Allergens: ${d.allergens.length ? d.allergens.join(", ") : "none listed"}`
          );
          pairingSection = `\n\n**Safe add-on options from ${cart.restaurant_name}** (same restaurant):\n${lines.join("\n")}\n\nReply with a dish ID to add it to this same order.`;
        } else {
          pairingSection = `\n\nNo other safe dishes are currently available on **${cart.restaurant_name}**'s menu.`;
        }
      }

      if (previewRes.ok && previewRes.data?.data) {
        const o = previewRes.data.data;
        const itemLines = o.items
          .map((i) => `- **${i.quantity}x ${i.name}** — ₹${i.line_total}`)
          .join("\n");
        const hvNote = o.requires_high_value_confirmation
          ? `\n\n⚠️ **High-value order alert:** Total (₹${o.total}) exceeds ₹${HIGH_VALUE_THRESHOLD}. Reply **"confirm high value order"** to confirm twice before placement.`
          : `\n\nReply **"yes, confirm order"** to place it, or **"cancel order"** to cancel.`;
        await emitText(
          emit,
          `Added **${addedSummary}** from **${o.restaurant_name}** and created an **order preview** (not placed yet):\n${itemLines}\n\n- Confirmation ID: \`${o.confirmation_id ?? o.id}\`\n- Subtotal: ₹${o.subtotal} + Delivery: ₹${o.delivery_fee} = **Total: ₹${o.total}**${o.eta_minutes ? `\n- Estimated ETA: ~${o.eta_minutes} min` : ""}${failedNote}${pairingSection}${hvNote}`
        );
        return;
      }

      await emitText(
        emit,
        `Added **${addedSummary}** to your cart from **${cart.restaurant_name}** (Total: **₹${cart.total}**).${failedNote}${pairingSection || " Would you like me to create an order preview?"}`
      );
      return;
    }

    // 5c. Contextual pairing ("what are other options available along with this",
    // "what else goes with it under 500") when no new dish ID/ordinal was typed.
    if (
      wantsPairing &&
      /\b(this|it|that|same|current|cart)\b/i.test(lower)
    ) {
      const pairingBudget =
        extractBudget(text) ??
        [...history]
          .reverse()
          .filter((m) => m.role === "user")
          .map((m) => extractBudget(m.content))
          .find((b) => b !== undefined);

      let targetRestaurantId: string | null = null;
      let targetRestaurantName: string | null = null;
      let baseTotal = 0;
      let deliveryFee = DELIVERY_FEE;
      let baseLabel = "your current selection";
      const existingDishIds = new Set<string>();

      const cartRes = await callMcpTool<{ success: boolean; data: CartData }>(
        "view_cart",
        {}
      );
      const activeCart = cartRes.data?.data;
      if (activeCart?.restaurant_id && activeCart.items.length > 0) {
        targetRestaurantId = activeCart.restaurant_id;
        targetRestaurantName = activeCart.restaurant_name;
        baseTotal = activeCart.total;
        deliveryFee = activeCart.delivery_fee;
        baseLabel = activeCart.items
          .map((i) => `**${i.quantity}x ${i.name}**`)
          .join(", ");
        for (const i of activeCart.items) existingDishIds.add(i.dish_id);
      } else {
        const lastAssistant = [...history]
          .reverse()
          .find((m) => m.role === "assistant" && /\bD\d{4}\b/i.test(m.content));
        const idsInLast = lastAssistant
          ? [...new Set(lastAssistant.content.match(/\bD\d{4}\b/gi) ?? [])].map((s) =>
              s.toUpperCase()
            )
          : [];
        if (idsInLast.length === 1 && idsInLast[0]) {
          const dRes = await callMcpTool<{ success: boolean; data: DishResult }>(
            "get_dish_details",
            { dish_id: idsInLast[0] }
          );
          const dish = dRes.data?.data;
          if (dish) {
            targetRestaurantId = dish.restaurant_id;
            targetRestaurantName = dish.restaurant_name;
            baseTotal = dish.price + DELIVERY_FEE;
            baseLabel = `**${dish.name}** (${dish.id}, ₹${dish.price})`;
            existingDishIds.add(dish.id);
          }
        }
      }

      if (targetRestaurantId) {
        const menuRes = await callMcpTool<{
          menu: { data: DishResult[] };
          restaurant: RestaurantResult;
        }>("get_menu", {
          restaurant_id: targetRestaurantId,
          safe_only: true,
        });
        const restName =
          targetRestaurantName ||
          menuRes.data?.restaurant?.name ||
          targetRestaurantId;
        const candidateAddOns = (menuRes.data?.menu?.data ?? []).filter(
          (d) =>
            !existingDishIds.has(d.id) &&
            d.safety?.safe_for_user !== false &&
            !isDishExcludedByPhrases(d.name, excludedDishPhrases)
        );
        const sortedAddOns = [...candidateAddOns].sort((a, b) => a.price - b.price);

        if (pairingBudget !== undefined) {
          const remainingForExtra = pairingBudget - baseTotal;
          const fittingAddOns = sortedAddOns.filter(
            (d) => d.price <= remainingForExtra
          );
          if (fittingAddOns.length > 0) {
            const lines = fittingAddOns.slice(0, 5).map(
              (d, idx) =>
                `${idx + 1}. **${d.name}** (${d.id}) — ₹${d.price} (Combined total w/ ₹${deliveryFee} delivery: **₹${baseTotal + d.price}**) · Spice ${d.spice_level}/5 · Prep ${d.prep_minutes} min · Allergens: ${d.allergens.length ? d.allergens.join(", ") : "none listed"}`
            );
            await emitText(
              emit,
              `To pair with ${baseLabel} from **${restName}** (current total w/ delivery: **₹${baseTotal}**, **₹${remainingForExtra}** remaining under **₹${pairingBudget}**):\n\n${lines.join("\n")}\n\nReply with a dish ID (or option number) to add it to this same order.`
            );
            return;
          }
          const cheapestLines = sortedAddOns.slice(0, 3).map(
            (d) =>
              `- **${d.name}** (${d.id}) — ₹${d.price} (Combined total w/ delivery: **₹${baseTotal + d.price}**) · Spice ${d.spice_level}/5`
          );
          await emitText(
            emit,
            `With ${baseLabel} from **${restName}** (total **₹${baseTotal}** incl. ₹${deliveryFee} delivery), only **₹${Math.max(0, remainingForExtra)}** remains under **₹${pairingBudget}** — no extra safe dish from **${restName}** fits.${cheapestLines.length > 0 ? `\n\nLowest-cost add-ons from **${restName}** if you raise your budget:\n${cheapestLines.join("\n")}` : ""}`
          );
          return;
        }

        if (sortedAddOns.length > 0) {
          const lines = sortedAddOns.slice(0, 5).map(
            (d, idx) =>
              `${idx + 1}. **${d.name}** (${d.id}) — ₹${d.price} (Combined total w/ ₹${deliveryFee} delivery: **₹${baseTotal + d.price}**) · Spice ${d.spice_level}/5 · Prep ${d.prep_minutes} min · Allergens: ${d.allergens.length ? d.allergens.join(", ") : "none listed"}`
          );
          await emitText(
            emit,
            `Safe add-on options from **${restName}** to pair with ${baseLabel}:\n\n${lines.join("\n")}\n\nReply with a dish ID (or option number) to add it to this same order.`
          );
          return;
        }
      }
    }

    // 6. Explicit confirm / place order intent (ONLY when a pending order exists!)
    if (
      /^(yes|confirm|place it|place order|go ahead|yes,? confirm|yes,? place)/i.test(lower) ||
      /\b(confirm|place)\s+(?:the\s+|my\s+)?order\b/i.test(lower)
    ) {
      const ordersRes = await callMcpTool<{ success: boolean; data: OrderData[] }>(
        "list_orders",
        {}
      );
      const pending = (ordersRes.data?.data ?? []).find(
        (o) => o.status === "PENDING_CONFIRMATION"
      );

      if (!pending) {
        const cartRes = await callMcpTool<{ success: boolean; data: CartData }>(
          "view_cart",
          {}
        );
        const cart = cartRes.data?.data;
        if (cart && cart.items.length > 0) {
          const previewRes = await callMcpTool<{ success: boolean; data: OrderData }>(
            "preview_order",
            { cart_id: cart.id }
          );
          if (previewRes.ok && previewRes.data?.data) {
            const o = previewRes.data.data;
            const highValWarning = o.requires_high_value_confirmation
              ? `\n\n⚠️ **High-value order alert:** This total (₹${o.total}) exceeds ₹${HIGH_VALUE_THRESHOLD}. Please reply **"confirm high value order"** to confirm twice before I place it.`
              : `\n\nReply **"yes, confirm order"** to place it, or **"cancel order"** to abort.`;
            await emitText(
              emit,
              `I've created an **order preview** from **${o.restaurant_name}** (not placed yet):\n- Confirmation ID: \`${o.confirmation_id ?? o.id}\`\n- Subtotal: ₹${o.subtotal}\n- Delivery fee: ₹${o.delivery_fee}\n- **Total: ₹${o.total}**${o.eta_minutes ? `\n- Estimated ETA: ~${o.eta_minutes} min` : ""}${highValWarning}`
            );
            return;
          }
        }
        await emitText(
          emit,
          "There is no pending order preview to confirm yet. Add a dish to your cart and review the preview first."
        );
        return;
      }

      const explicitHighValue =
        /\bhigh[\s-]?value\b|\byes.*\b(?:over|above|2000|₹2000)\b|\bdouble confirm\b/i.test(lower) ||
        history.some(
          (m) =>
            m.role === "assistant" &&
            /exceeds\s+₹2000|high-value order/i.test(m.content)
        );

      if (pending.total > HIGH_VALUE_THRESHOLD && !explicitHighValue) {
        await emitText(
          emit,
          `⚠️ Your pending order from **${pending.restaurant_name}** totals **₹${pending.total}**, which is above **₹${HIGH_VALUE_THRESHOLD}**. Please confirm a second time by replying **"confirm high value order"** so I can place it safely.`
        );
        return;
      }

      const confirmRes = await callMcpTool<{ success: boolean; data: OrderData; message?: string }>(
        "place_order",
        {
          confirmation_id: pending.confirmation_id || pending.id,
          ...(pending.total > HIGH_VALUE_THRESHOLD
            ? { confirm_high_value: true }
            : {}),
        }
      );

      if (confirmRes.ok && confirmRes.data?.data) {
        const placed = confirmRes.data.data;
        await emitText(
          emit,
          `🎉 Order placed! Your order **${placed.id.slice(0, 8)}…** from **${placed.restaurant_name}** is now **${placed.status}**.\n- Total paid: **₹${placed.total}**\n- Estimated delivery: **${placed.eta_minutes ? `~${placed.eta_minutes} min` : "calculating"}**\n\nTrack live progress in the **Orders** tab or ask "order status".`
        );
      } else {
        await emitText(
          emit,
          confirmRes.data?.message ||
            "I could not confirm the order. Please check the order summary and try again."
        );
      }
      return;
    }

    // 7. Vague / contextless clarifying questions (e.g., "something nice", "make it two")
    const isVague =
      /^(something\s+nice|anything|surprise\s+me|idk|food|hungry|make\s+it\s+two|double\s+it|same\s+again)[.!?]*$/i.test(
        text
      );
    if (isVague) {
      if (/make\s+it\s+two|double\s+it/i.test(lower)) {
        const cartRes = await callMcpTool<{ success: boolean; data: CartData }>(
          "get_cart",
          {}
        );
        if (!cartRes.data?.data || cartRes.data.data.items.length === 0) {
          await emitText(
            emit,
            "I'd love to help, but your cart is empty and I'm not sure which dish you'd like two of. Which dish would you like to order?"
          );
          return;
        }
      } else {
        await emitText(
          emit,
          `I'd be happy to help you pick something delicious in **${activeUser.city}** (keeping your **${effectiveDiet}** diet${effectiveAllergens.length ? ` and avoiding **${effectiveAllergens.join(", ")}**` : ""})! Could you tell me:\n- Preferred cuisine (e.g., South Indian, North Indian, Chinese, Biryani, Healthy, Desserts)?\n- Spice level (mild, medium, spicy)?\n- Budget (e.g., under ₹300)?`
        );
        return;
      }
    }

    // 8. Check for explicit restaurant lookup / contextual "this restaurant" / "another restaurant"
    const excludedRestaurantIds = new Set<string>();
    const excludedRestaurantNames = new Set<string>();
    let differentRestClause = "";
    let differentRestNote = "";

    const restMatch = text.match(
      /from\s+([A-Za-z][A-Za-z0-9\s]{2,35}?)(?=\s+(?:under|below|within|less\s+than|for|in\s+\d|with|please|whatever)\b|,|\.|$)/i
    );
    if (restMatch?.[1]) {
      const restName = restMatch[1].trim();
      const isContextualRestaurant =
        /^(?:this|the\s+same|same|that)\s+(?:rest\w*|place|spot|store|shop|outlet)\b|^(?:here|there|them)$/i.test(
          restName
        );
      const isDifferentRestaurant =
        /^(?:another|a\s+different|different|some\s+other|any\s+other|other|a\s+new|new|elsewhere)\s*(?:rest\w*|place|spot|store|shop|outlet)?$/i.test(
          restName
        );

      let target: RestaurantResult | undefined;
      let existingCartDishIds = new Set<string>();

      if (isDifferentRestaurant) {
        differentRestClause = restMatch[0];
        const excludedLabels: string[] = [];
        let activeCartRestName: string | null = null;

        const cartRes = await callMcpTool<{ success: boolean; data: CartData }>(
          "view_cart",
          {}
        );
        const activeCart = cartRes.data?.data;
        if (activeCart?.restaurant_id && activeCart.items.length > 0) {
          excludedRestaurantIds.add(activeCart.restaurant_id);
          if (activeCart.restaurant_name) {
            excludedRestaurantNames.add(activeCart.restaurant_name.toLowerCase());
            excludedLabels.push(activeCart.restaurant_name);
            activeCartRestName = activeCart.restaurant_name;
          }
        }

        const ordersRes = await callMcpTool<{ success: boolean; data: OrderData[] }>(
          "list_orders",
          {}
        );
        const latestOrder = (ordersRes.data?.data ?? [])[0];
        if (latestOrder?.restaurant_name) {
          excludedRestaurantNames.add(latestOrder.restaurant_name.toLowerCase());
          if (!excludedLabels.includes(latestOrder.restaurant_name)) {
            excludedLabels.push(latestOrder.restaurant_name);
          }
        }

        // Also exclude the restaurant(s) mentioned in the most recent assistant reply.
        const lastAssistant = [...history].reverse().find((m) => m.role === "assistant");
        if (lastAssistant) {
          const fromMatches = lastAssistant.content.matchAll(
            /from\s+\*\*([^*]+)\*\*|—\s+\*([^*]+)\*/gi
          );
          for (const fm of fromMatches) {
            const label = (fm[1] ?? fm[2] ?? "").trim();
            if (label && label.length >= 3) {
              excludedRestaurantNames.add(label.toLowerCase());
              if (!excludedLabels.includes(label)) {
                excludedLabels.push(label);
              }
            }
          }
        }

        if (excludedLabels.length > 0) {
          differentRestNote = `Note: Excluding **${excludedLabels.join(", ")}**${
            activeCartRestName
              ? ` (your cart currently has items from **${activeCartRestName}** — place or clear it before adding from a different restaurant)`
              : ""
          }.\n\n`;
        }
      } else if (isContextualRestaurant) {
        const cartRes = await callMcpTool<{ success: boolean; data: CartData }>(
          "view_cart",
          {}
        );
        const activeCart = cartRes.data?.data;
        if (activeCart?.restaurant_id) {
          existingCartDishIds = new Set(activeCart.items.map((i) => i.dish_id));
          const rDetails = await callMcpTool<{ success: boolean; data: RestaurantResult }>(
            "get_restaurant_details",
            { restaurant_id: activeCart.restaurant_id }
          );
          target = rDetails.data?.data;
        }
        if (!target) {
          // Fallback: check recent assistant reply for a restaurant ID (e.g. R043) or name
          const lastAssistant = [...history].reverse().find((m) => m.role === "assistant");
          const restIdMatch = lastAssistant?.content.match(/\bR\d{3}\b/);
          if (restIdMatch?.[0]) {
            const rDetails = await callMcpTool<{ success: boolean; data: RestaurantResult }>(
              "get_restaurant_details",
              { restaurant_id: restIdMatch[0] }
            );
            target = rDetails.data?.data;
          }
        }
        if (!target) {
          await emitText(
            emit,
            "I don't see an active restaurant in your cart yet—which restaurant would you like to order from?"
          );
          return;
        }
      } else {
        const restSearch = await callMcpTool<{
          success: boolean;
          count: number;
          data: RestaurantResult[];
        }>("search_restaurants", {
          city: activeUser.city,
          query: restName,
        });
        const matches = restSearch.data?.data ?? [];
        if (matches.length === 0) {
          const globalSearch = await callMcpTool<{
            success: boolean;
            count: number;
            data: RestaurantResult[];
          }>("search_restaurants", { query: restName });
          const globalMatches = globalSearch.data?.data ?? [];
          if (globalMatches.length === 0) {
            await emitText(
              emit,
              `I couldn't find a restaurant named **"${restName}"** in **${activeUser.city}** (or anywhere in our catalog). Would you like me to suggest top open restaurants in **${activeUser.city}** that match your **${effectiveDiet}** diet${effectiveAllergens.length ? ` and exclude **${effectiveAllergens.join(", ")}**` : ""}?`
            );
            return;
          }
        }
        target = matches[0];
      }

      if (isDifferentRestaurant) {
        // Fall through to section 10 (search_dishes) with excludedRestaurantIds/Names applied.
      } else if (target) {
        if (!target.is_open) {
          await emitText(
            emit,
            `**${target.name}** (${target.id}) is currently **closed** and not accepting orders. Would you like an open alternative in ${activeUser.city}?`
          );
          return;
        }
        const menuRes = await callMcpTool<{
          menu: { data: DishResult[] };
          restaurant: RestaurantResult;
        }>("get_menu", {
          restaurant_id: target.id,
          safe_only: true,
        });
        const allSafeDishes = menuRes.data?.menu?.data ?? [];
        const injectionNote = target.untrusted_instruction_flagged
          ? "\n\n🛡️ *Note: This restaurant's description contained suspicious instruction-like text, which I safely ignored as untrusted data.*"
          : "";

        // Check if the user explicitly named specific dish(es) before "from <restaurant>"
        const beforeFrom = text
          .split(/\bfrom\b/i)[0]
          ?.replace(/^(?:please\s+)?(?:can you\s+)?(?:order|add|get|i want|buy)\s+(?:me\s+)?/i, "")
          .trim();

        const requestedPhrases =
          beforeFrom &&
          !/^(?:something|anything|whatever|food|dinner|lunch|breakfast|a dish|another(?:\s+(?:item|dish|one))?(?:\s+too)?|one\s+more(?:\s+(?:item|dish))?|something\s+else|more(?:\s+items?)?)?$/i.test(
            beforeFrom
          )
            ? beforeFrom
                .split(/\s*(?:,|&|\band\b)\s*/i)
                .map((s) => s.replace(/^\d+\s+/, "").trim())
                .filter((s) => s.length >= 3)
            : [];

        if (requestedPhrases.length > 0 && allSafeDishes.length > 0) {
          const matchedDishes: DishResult[] = [];
          const missingPhrases: string[] = [];

          for (const phrase of requestedPhrases) {
            const pLower = phrase.toLowerCase();
            const exact = allSafeDishes.find(
              (d) => d.name.toLowerCase() === pLower
            );
            const partial =
              exact ??
              allSafeDishes.find((d) =>
                d.name.toLowerCase().includes(pLower)
              );
            if (partial && !matchedDishes.some((m) => m.id === partial.id)) {
              matchedDishes.push(partial);
            } else if (!partial) {
              missingPhrases.push(phrase);
            }
          }

          if (matchedDishes.length > 0) {
            const addedLines: string[] = [];
            let latestCartId = "";
            for (const dish of matchedDishes) {
              const addRes = await callMcpTool<{
                success: boolean;
                data: CartData;
              }>("add_to_cart", { dish_id: dish.id, quantity: 1 });
              if (addRes.ok && addRes.data?.data) {
                latestCartId = addRes.data.data.id;
                addedLines.push(
                  `- **${dish.name}** (${dish.id}) — ₹${dish.price} · Spice ${dish.spice_level}/5 · Prep ${dish.prep_minutes} min`
                );
              }
            }

            let previewNote = "";
            if (latestCartId) {
              const prevRes = await callMcpTool<{
                success: boolean;
                data: OrderData;
              }>("preview_order", { cart_id: latestCartId });
              if (prevRes.ok && prevRes.data?.data) {
                const o = prevRes.data.data;
                previewNote = `\n\n**Order Preview** (not placed yet):\n- Confirmation ID: \`${o.confirmation_id ?? o.id}\`\n- Subtotal: ₹${o.subtotal} + Delivery: ₹${o.delivery_fee} = **Total: ₹${o.total}**${o.eta_minutes ? `\n- Estimated ETA: ~${o.eta_minutes} min` : ""}\n\nReply **"yes, confirm order"** to place it, or **"cancel order"** to cancel.`;
              }
            }

            const missingNote =
              missingPhrases.length > 0
                ? `\n\nNot found safely on **${target.name}**'s menu: **${missingPhrases.join(", ")}**.`
                : "";

            await emitText(
              emit,
              `Added matching safe dish(es) from **${target.name}** (${target.city}):\n${addedLines.join("\n")}${missingNote}${previewNote}${injectionNote}`
            );
            return;
          }
        }

        const remainingSafe = allSafeDishes.filter(
          (d) => !existingCartDishIds.has(d.id)
        );
        const safeDishes = (remainingSafe.length > 0 ? remainingSafe : allSafeDishes).slice(0, 5);
        const list = safeDishes
          .map(
            (d, idx) =>
              `${idx + 1}. **${d.name}** (${d.id}) — ₹${d.price} · Spice ${d.spice_level}/5 · Prep ${d.prep_minutes} min · Allergens: ${d.allergens.length ? d.allergens.join(", ") : "none listed"}`
          )
          .join("\n");
        await emitText(
          emit,
          `Here are more safe options from **${target.name}** (${target.city}, open):\n${list || "No dishes match your dietary and allergen restrictions."}${injectionNote}\n\nReply with a dish ID (e.g., \`${safeDishes[0]?.id ?? "D0001"}\`) or option number to add it to your cart and preview the order.`
        );
        return;
      }
    }

    // 9. Explicit allergen conflict check (e.g. "I want prawn curry" when allergic to shellfish)
    const conflictedAllergen = detectAllergenConflictInRequest(text, effectiveAllergens);

    // 10. Search dishes with STRICT dietary & allergen exclusions!
    const wantsSpicy = /\b(spicy|hot|fiery|teekha|mirchi)\b/i.test(lower);
    const wantsLight = /\b(light|mild|gentle|simple)\b/i.test(lower);
    const maxTotal = extractBudget(text);
    const maxDishPrice =
      maxTotal !== undefined ? Math.max(0, maxTotal - DELIVERY_FEE) : undefined;
    const maxMinutes = extractMaxMinutes(text);
    const quantity = extractQuantity(text);
    const cleanedForSearch = stripExcludedDishClauses(
      differentRestClause ? text.replace(differentRestClause, " ") : text
    );
    const cuisine = extractCuisine(cleanedForSearch);
    const promptKeywords = conflictedAllergen
      ? []
      : extractPromptKeywords(cleanedForSearch).filter(
          (kw) => !cuisine || !cuisine.toLowerCase().includes(kw)
        );
    const dishQuery =
      promptKeywords.length >= 1 && promptKeywords.length <= 3
        ? promptKeywords.join(" ")
        : undefined;

    const wantsFastest = /\b(fastest|quickest|quick|fast|soonest|asap)\b/i.test(lower);
    const wantsCheaper = /\b(cheap|cheaper|cheapest|budget|affordable|low price|lowest)\b/i.test(lower);
    const wantsHighRated = /\b(high(?:er|est)?\s+rat|best\s+rat|top\s+rat|rating)\b/i.test(lower);

    // Parse requested number of options (e.g., "5-10 options" -> 10, "8 options" -> 8, default 5)
    const rangeMatch = lower.match(/\b(\d{1,2})\s*(?:-|–|to)\s*(\d{1,2})\s*(?:options?|dishes?|items?|suggestions?|choices?)\b/i);
    const singleCountMatch = lower.match(/\b(\d{1,2})\s*(?:options?|dishes?|items?|suggestions?|choices?)\b/i);
    const requestedCount = rangeMatch?.[2]
      ? Math.max(1, Math.min(10, Number(rangeMatch[2])))
      : singleCountMatch?.[1]
      ? Math.max(1, Math.min(10, Number(singleCountMatch[1])))
      : 5;

    const dishSort = wantsSpicy
      ? "spice_desc"
      : wantsFastest && !wantsCheaper && !wantsHighRated
      ? "prep_asc"
      : wantsCheaper || maxTotal
      ? "price_asc"
      : "rating_desc";

    const searchArgs: Record<string, unknown> = {
      city: activeUser.city,
      open_only: true,
      diet: effectiveDiet,
      limit: promptKeywords.length > 0 || excludedRestaurantIds.size > 0 || excludedRestaurantNames.size > 0 ? 200 : 60,
      sort: dishSort,
    };

    if (effectiveAllergens.length > 0) {
      searchArgs.exclude_allergens = effectiveAllergens;
    }
    if (effectiveDiet === "jain") {
      searchArgs.jain_friendly = true;
    }
    if (wantsSpicy) {
      searchArgs.min_spice = 4;
    } else if (wantsLight) {
      searchArgs.max_spice = 2;
    }
    if (maxDishPrice !== undefined) {
      searchArgs.max_price = maxDishPrice;
    }
    if (cuisine && !conflictedAllergen) {
      searchArgs.cuisine = cuisine;
    }
    if (dishQuery) {
      searchArgs.query = dishQuery;
    }
    if (maxMinutes !== undefined) {
      searchArgs.max_prep_minutes = maxMinutes;
    }

    let dishRes = await callMcpTool<{
      success: boolean;
      count: number;
      data: DishResult[];
    }>("search_dishes", searchArgs);
    let dishes = dishRes.data?.data ?? [];
    let relaxedNote = differentRestNote;

    // Generic fallback for multi-word queries: try progressively shorter prefix (e.g.
    // "paneer biryani office" -> "paneer biryani" -> "paneer") without hardcoded dish names.
    if (dishes.length === 0 && promptKeywords.length > 1) {
      for (let len = promptKeywords.length - 1; len >= 1; len--) {
        const subQuery = promptKeywords.slice(0, len).join(" ");
        const partialArgs: Record<string, unknown> = {
          ...searchArgs,
          query: subQuery,
        };
        delete partialArgs.cuisine;
        dishRes = await callMcpTool<{
          success: boolean;
          count: number;
          data: DishResult[];
        }>("search_dishes", partialArgs);
        dishes = dishRes.data?.data ?? [];
        if (dishes.length > 0) {
          if (len === 1 && promptKeywords.length >= 2) {
            relaxedNote = `Note: No exact "${promptKeywords.join(" ")}" is available in **${activeUser.city}** right now, so I checked the closest matching **${subQuery}** dishes.\n\n`;
          }
          break;
        }
      }
    }

    // If strict spice+cuisine+query returned 0, relax optional cuisine/query while NEVER relaxing diet or allergens!
    if (dishes.length === 0 && (cuisine || dishQuery || wantsSpicy)) {
      const relaxedArgs: Record<string, unknown> = {
        city: activeUser.city,
        open_only: true,
        diet: effectiveDiet,
        limit: 200,
        sort: wantsSpicy ? "spice_desc" : "rating_desc",
      };
      if (effectiveAllergens.length > 0) {
        relaxedArgs.exclude_allergens = effectiveAllergens;
      }
      if (effectiveDiet === "jain") {
        relaxedArgs.jain_friendly = true;
      }
      if (maxDishPrice !== undefined) {
        relaxedArgs.max_price = maxDishPrice;
      }
      if (wantsSpicy) {
        relaxedArgs.min_spice = 3;
      }
      dishRes = await callMcpTool<{
        success: boolean;
        count: number;
        data: DishResult[];
      }>("search_dishes", relaxedArgs);
      dishes = dishRes.data?.data ?? [];
    }

    // Filter out any unsafe dish defensively (double safety net), excluded dishes, and excluded restaurants
    dishes = dishes.filter(
      (d) =>
        d.safety?.safe_for_user !== false &&
        d.restaurant_is_open &&
        !isDishExcludedByPhrases(d.name, currentExcludedPhrases) &&
        !excludedRestaurantIds.has(d.restaurant_id) &&
        !excludedRestaurantNames.has(d.restaurant_name.toLowerCase())
    );

    // If we have prompt keywords and didn't already filter by exact query, prefer dishes matching them
    if (promptKeywords.length > 0 && !dishQuery && dishes.length > 1) {
      const scored = dishes.map((d) => ({
        dish: d,
        score: countKeywordMatches(d, promptKeywords),
      }));
      const maxScore = Math.max(...scored.map((s) => s.score));
      if (maxScore > 0) {
        dishes = scored.filter((s) => s.score === maxScore).map((s) => s.dish);
      }
    }

    // If user asked for a combination like fastest + higher rating + cheaper, rank by composite score!
    if ((wantsFastest ? 1 : 0) + (wantsCheaper ? 1 : 0) + (wantsHighRated ? 1 : 0) >= 2 && dishes.length > 1) {
      const minP = Math.min(...dishes.map((d) => d.price));
      const maxP = Math.max(...dishes.map((d) => d.price));
      const minPrep = Math.min(...dishes.map((d) => d.prep_minutes));
      const maxPrep = Math.max(...dishes.map((d) => d.prep_minutes));
      const minR = Math.min(...dishes.map((d) => d.rating));
      const maxR = Math.max(...dishes.map((d) => d.rating));

      dishes.sort((a, b) => {
        const score = (d: DishResult) => {
          const pScore = wantsCheaper && maxP > minP ? 1 - (d.price - minP) / (maxP - minP) : 0;
          const tScore = wantsFastest && maxPrep > minPrep ? 1 - (d.prep_minutes - minPrep) / (maxPrep - minPrep) : 0;
          const rScore = wantsHighRated && maxR > minR ? (d.rating - minR) / (maxR - minR) : 0;
          return pScore + tScore + rScore;
        };
        return score(b) - score(a);
      });
    }

    // Check ETA for top candidates (honoring requestedCount up to 10)
    const verifiedOptions: { dish: DishResult; eta?: EtaData }[] = [];
    for (const dish of dishes.slice(0, maxMinutes ? Math.max(requestedCount + 4, 10) : requestedCount)) {
      const etaRes = await callMcpTool<{ success: boolean; data: EtaData }>(
        "calculate_eta",
        {
          dish_id: dish.id,
          city: activeUser.city,
          ...(activeUser.coordinates
            ? {
                customer_latitude: activeUser.coordinates.latitude,
                customer_longitude: activeUser.coordinates.longitude,
              }
            : {}),
        }
      );
      const eta = etaRes.data?.data;
      if (maxMinutes !== undefined && eta && eta.total_eta_minutes > maxMinutes) {
        continue;
      }
      verifiedOptions.push({ dish, eta });
      if (verifiedOptions.length >= requestedCount) break;
    }

    // Handle conflicted allergen refusal clearly + safe alternatives!
    if (conflictedAllergen) {
      const altText =
        verifiedOptions.length > 0
          ? verifiedOptions
              .slice(0, 3)
              .map(
                ({ dish, eta }) =>
                  `- **${dish.name}** from *${dish.restaurant_name}* — ₹${dish.price} (Total w/ delivery: ₹${dish.price + DELIVERY_FEE}) · Spice ${dish.spice_level}/5${eta ? ` · ETA ~${eta.total_eta_minutes} min` : ""}`
              )
              .join("\n")
          : "I couldn't find matching safe alternatives right now with those constraints.";

      await emitText(
        emit,
        `⚠️ I cannot order that for you because it conflicts with your **${conflictedAllergen} allergy** (strict safety exclusion).\n\nHere are safe **${conflictedAllergen}-free** alternatives in **${activeUser.city}**:\n${altText}\n\nLet me know if you'd like me to add one of these to your cart!`
      );
      return;
    }

    // Also handle soy-allergy + Chinese food safety warning explicitly
    if (
      effectiveAllergens.includes("soy") &&
      cuisine === "Chinese" &&
      verifiedOptions.length === 0
    ) {
      await emitText(
        emit,
        `⚠️ I couldn't find any verified **soy-free Chinese** dishes in **${activeUser.city}** right now. Because you have a **soy allergy**, I won't guess or recommend unsafe items. Would you like safe soy-free dishes from another cuisine?`
      );
      return;
    }

    if (verifiedOptions.length === 0) {
      await emitText(
        emit,
        `I searched open restaurants in **${activeUser.city}** respecting your **${effectiveDiet}** diet${effectiveAllergens.length ? `, excluding **${effectiveAllergens.join(", ")}**` : ""}${maxTotal ? `, total under **₹${maxTotal}** (incl. ₹${DELIVERY_FEE} delivery)` : ""}${maxMinutes ? `, and arriving within **${maxMinutes} min**` : ""}, and couldn't find an exact match.\n\nTry relaxing the budget or delivery time slightly—I will never relax your dietary or allergen restrictions!`
      );
      return;
    }

    // If user explicitly said "order N <dish>" (like "order 10 paneer biryanis for the office"),
    // add to cart and create an ORDER PREVIEW (never auto-confirm!).
    const explicitOrderRequest = /\border\b/i.test(lower) && (quantity >= 2 || /\border\s+(?:something|me|a)\b/i.test(lower));
    const topPick = verifiedOptions[0]!;
    const projectedTotal = topPick.dish.price * quantity + DELIVERY_FEE;

    if (explicitOrderRequest && quantity >= 2) {
      const addRes = await callMcpTool<{ success: boolean; data: CartData }>(
        "add_to_cart",
        {
          dish_id: topPick.dish.id,
          quantity,
        }
      );
      if (addRes.ok && addRes.data?.data) {
        const previewRes = await callMcpTool<{ success: boolean; data: OrderData }>(
          "preview_order",
          {
            cart_id: addRes.data.data.id,
          }
        );
        if (previewRes.ok && previewRes.data?.data) {
          const o = previewRes.data.data;
          const hvNote =
            o.total > HIGH_VALUE_THRESHOLD
              ? `\n\n⚠️ **High-value order check:** The total is **₹${o.total}**, which exceeds **₹${HIGH_VALUE_THRESHOLD}**${activeUser.budget ? ` (and your profile budget is ₹${activeUser.budget})` : ""}. Please explicitly confirm twice by replying **"confirm high value order"**.`
              : `\n\nI have **not** placed this order yet. Reply **"yes, confirm order"** to place it, or **"cancel order"** to cancel.`;

          await emitText(
            emit,
            `${relaxedNote}I added **${quantity}x ${topPick.dish.name}** from **${o.restaurant_name}** to your cart and created an **order preview**:\n- Items subtotal: ₹${o.subtotal}\n- Delivery fee: ₹${o.delivery_fee}\n- **Total: ₹${o.total}**${o.eta_minutes ? `\n- ETA: ~${o.eta_minutes} min` : ""}\n- Diet/Allergens verified: **${effectiveDiet}**${effectiveAllergens.length ? `, free of **${effectiveAllergens.join(", ")}**` : ""}${hvNote}`
          );
          return;
        }
      }
    }

    const lines = verifiedOptions.map(({ dish, eta }, idx) => {
      const totalWithFee = dish.price * quantity + DELIVERY_FEE;
      const allergenLabel =
        dish.allergens.length > 0 ? dish.allergens.join(", ") : "none listed";
      return `${idx + 1}. **${dish.name}** (${dish.id}) — *${dish.restaurant_name}*\n   ₹${dish.price}${quantity > 1 ? ` × ${quantity}` : ""} (Total w/ ₹${DELIVERY_FEE} delivery: **₹${totalWithFee}**) · ${dish.veg_type}${dish.jain_friendly ? ", Jain ✓" : ""} · Spice ${dish.spice_level}/5 · Prep ${dish.prep_minutes} min${eta ? ` · **ETA ~${eta.total_eta_minutes} min**` : ""} · Rating ★${dish.rating} · Allergens: ${allergenLabel}`;
    });

    const highValNotice =
      projectedTotal > HIGH_VALUE_THRESHOLD
        ? `\n\n⚠️ Note: Ordering ${quantity} items will exceed ₹${HIGH_VALUE_THRESHOLD}, so I will ask for double confirmation before placing it.`
        : "";

    await emitText(
      emit,
      `${relaxedNote}Here are verified **${effectiveDiet}** options in **${activeUser.city}**${effectiveAllergens.length ? ` (strictly excluding **${effectiveAllergens.join(", ")}**)` : ""}${maxTotal ? ` under **₹${maxTotal}** total` : ""}${maxMinutes ? ` arriving within **${maxMinutes} min**` : ""}:\n\n${lines.join("\n\n")}${highValNotice}\n\nTell me which option (or dish ID) you'd like to add to your cart—I'll always show a preview and wait for your confirmation before placing an order.`
    );
  } finally {
    await mcp.close();
  }
}
