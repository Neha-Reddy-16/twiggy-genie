import type {
  AgentHealth,
  Cart,
  Dish,
  EtaResult,
  Order,
  Restaurant,
  UserDiet,
  UserProfile,
} from "./types";

export const AGENT_URL = (
  import.meta.env.VITE_AGENT_URL || "http://localhost:5000"
).replace(/\/+$/, "");

async function apiJson<T>(
  path: string,
  options: RequestInit = {},
  token?: string
): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string> | undefined),
  };
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  const res = await fetch(`${AGENT_URL}${path}`, {
    ...options,
    headers,
  });

  const data = await res.json();
  if (!res.ok) {
    throw Object.assign(new Error(data?.message || `Request failed (${res.status})`), {
      code: data?.code,
    });
  }
  return data as T;
}

export function fetchHealth(): Promise<AgentHealth> {
  return apiJson<AgentHealth>("/health");
}

export function createUserToken(profile: {
  name?: string;
  address?: string;
  diet: UserDiet;
  allergens: string[];
  city: string;
  budget?: number;
}): Promise<{ success: boolean; token: string; user: UserProfile }> {
  return apiJson("/api/eval/token", {
    method: "POST",
    body: JSON.stringify(profile),
  });
}

export function signupAccount(payload: {
  email: string;
  password: string;
  name?: string;
  address?: string;
  diet: UserDiet;
  allergens: string[];
  city: string;
  budget?: number;
}): Promise<{ success: boolean; token: string; user: UserProfile }> {
  return apiJson("/api/auth/signup", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function loginAccount(payload: {
  email: string;
  password: string;
}): Promise<{ success: boolean; token: string; user: UserProfile }> {
  return apiJson("/api/auth/login", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function fetchMe(token: string): Promise<{ success: boolean; data: UserProfile }> {
  return apiJson("/api/eval/me", { method: "GET" }, token);
}

export function updateProfile(
  token: string,
  updates: {
    name?: string;
    address?: string;
    diet?: UserDiet;
    allergens?: string[];
    city?: string;
    budget?: number | null;
  }
): Promise<{ success: boolean; data: UserProfile }> {
  return apiJson(
    "/api/auth/me",
    {
      method: "PATCH",
      body: JSON.stringify(updates),
    },
    token
  );
}

export function fetchChatHistory(
  token: string
): Promise<{
  success: boolean;
  count: number;
  data: {
    id: string;
    role: "user" | "assistant";
    content: string;
    toolCalls?: {
      id: string;
      name: string;
      args: unknown;
      status: "running" | "success" | "error";
      duration_ms?: number;
      output?: unknown;
      timestamp: string;
    }[];
  }[];
}> {
  return apiJson("/api/chat/history", { method: "GET" }, token);
}

export function clearServerChatHistory(
  token: string
): Promise<{ success: boolean }> {
  return apiJson("/api/chat/history", { method: "DELETE" }, token);
}

export function fetchCart(token: string): Promise<{ success: boolean; data: Cart }> {
  return apiJson("/cart", { method: "GET" }, token);
}

export function fetchRestaurants(params: {
  city?: string;
  cuisine?: string;
  is_open?: boolean;
  query?: string;
}): Promise<{ success: boolean; count: number; data: Restaurant[] }> {
  const qs = new URLSearchParams();
  if (params.city) qs.set("city", params.city);
  if (params.cuisine) qs.set("cuisine", params.cuisine);
  if (params.is_open !== undefined) qs.set("is_open", String(params.is_open));
  if (params.query) qs.set("query", params.query);
  const query = qs.toString();
  return apiJson(query ? `/restaurants?${query}` : "/restaurants", {
    method: "GET",
  });
}

export function fetchDishes(params: {
  restaurant_id?: string;
  diet?: UserDiet;
  exclude_allergens?: string[];
}): Promise<{ success: boolean; count: number; data: Dish[] }> {
  const qs = new URLSearchParams();
  if (params.restaurant_id) qs.set("restaurant_id", params.restaurant_id);
  if (params.diet) qs.set("diet", params.diet);
  if (params.exclude_allergens && params.exclude_allergens.length > 0) {
    qs.set("exclude_allergens", params.exclude_allergens.join(","));
  }
  const query = qs.toString();
  return apiJson(query ? `/dishes?${query}` : "/dishes", { method: "GET" });
}

export function addItemToUserCart(
  token: string,
  cartId: string,
  dishId: string,
  quantity = 1
): Promise<{ success: boolean; data: Cart }> {
  return apiJson(
    `/cart/${encodeURIComponent(cartId)}/items`,
    {
      method: "POST",
      body: JSON.stringify({ dish_id: dishId, quantity }),
    },
    token
  );
}

export function updateCartItemQty(
  token: string,
  cartId: string,
  dishId: string,
  quantity: number
): Promise<{ success: boolean; data: Cart }> {
  return apiJson(
    `/cart/${encodeURIComponent(cartId)}/items/${encodeURIComponent(dishId)}`,
    { method: "PATCH", body: JSON.stringify({ quantity }) },
    token
  );
}

export function removeCartItem(
  token: string,
  cartId: string,
  dishId: string
): Promise<{ success: boolean; data: Cart }> {
  return apiJson(
    `/cart/${encodeURIComponent(cartId)}/items/${encodeURIComponent(dishId)}`,
    { method: "DELETE" },
    token
  );
}

export function clearUserCart(
  token: string,
  cartId: string
): Promise<{ success: boolean; data: Cart }> {
  return apiJson(`/cart/${encodeURIComponent(cartId)}`, { method: "DELETE" }, token);
}

export function fetchCartEta(
  token: string,
  cartId: string,
  city?: string
): Promise<{ success: boolean; data: EtaResult }> {
  return apiJson(
    "/eta",
    {
      method: "POST",
      body: JSON.stringify({ cart_id: cartId, ...(city ? { city } : {}) }),
    },
    token
  );
}

export function createOrderPreview(
  token: string,
  cartId: string
): Promise<{ success: boolean; data: Order; message: string }> {
  return apiJson(
    "/orders",
    { method: "POST", body: JSON.stringify({ cart_id: cartId }) },
    token
  );
}

export function confirmUserOrder(
  token: string,
  confirmationId: string,
  confirmHighValue = false
): Promise<{ success: boolean; data: Order; message: string }> {
  return apiJson(
    "/orders/place",
    {
      method: "POST",
      body: JSON.stringify({
        confirmation_id: confirmationId,
        confirm_high_value: confirmHighValue,
      }),
    },
    token
  );
}

export function cancelUserOrder(
  token: string,
  orderId: string
): Promise<{ success: boolean; data: Order }> {
  return apiJson(`/orders/${encodeURIComponent(orderId)}/cancel`, { method: "POST" }, token);
}

export function advanceOrderSimulator(
  token: string,
  orderId: string
): Promise<{ success: boolean; data: Order }> {
  return apiJson(`/orders/${encodeURIComponent(orderId)}/advance`, { method: "POST" }, token);
}

export function fetchOrders(
  token: string
): Promise<{ success: boolean; count: number; data: Order[] }> {
  return apiJson("/orders", { method: "GET" }, token);
}

export interface SseCallbacks {
  onMeta?: (data: Record<string, unknown>) => void;
  onToolStart?: (data: { id: string; name: string; args: unknown }) => void;
  onToolEnd?: (data: {
    id: string;
    name: string;
    status: "success" | "error";
    duration_ms?: number;
    output?: unknown;
  }) => void;
  onTextDelta?: (delta: string) => void;
  onCartUpdated?: () => void;
  onOrderUpdated?: () => void;
  onError?: (message: string) => void;
  onDone?: () => void;
}

export function cancelChat(
  token: string,
  requestId: string
): Promise<{ success: boolean; cancelled: boolean }> {
  return apiJson(
    "/chat/cancel",
    {
      method: "POST",
      body: JSON.stringify({ request_id: requestId }),
    },
    token
  );
}

export async function streamChat(
  token: string,
  message: string,
  history: { role: "user" | "assistant"; content: string }[],
  callbacks: SseCallbacks,
  signal?: AbortSignal,
  requestId?: string
): Promise<void> {
  const response = await fetch(`${AGENT_URL}/chat`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      message,
      history,
      ...(requestId ? { request_id: requestId } : {}),
    }),
    signal,
  });

  if (!response.ok || !response.body) {
    const errText = await response.text().catch(() => "");
    let msg = `Chat request failed (${response.status})`;
    try {
      const parsed = JSON.parse(errText);
      if (parsed?.message) msg = parsed.message;
    } catch {
      if (errText) msg = errText;
    }
    throw new Error(msg);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let sepIndex = buffer.indexOf("\n\n");
    while (sepIndex !== -1) {
      const rawEvent = buffer.slice(0, sepIndex);
      buffer = buffer.slice(sepIndex + 2);
      sepIndex = buffer.indexOf("\n\n");

      let eventType = "message";
      const dataLines: string[] = [];
      for (const line of rawEvent.split("\n")) {
        if (line.startsWith("event:")) {
          eventType = line.slice(6).trim();
        } else if (line.startsWith("data:")) {
          dataLines.push(line.slice(5).trim());
        }
      }

      if (dataLines.length === 0) continue;
      const dataStr = dataLines.join("\n");
      let payload: Record<string, unknown>;
      try {
        payload = JSON.parse(dataStr);
      } catch {
        continue;
      }

      switch (eventType) {
        case "meta":
          callbacks.onMeta?.(payload);
          break;
        case "tool_start":
          callbacks.onToolStart?.({
            id: String(payload.id ?? ""),
            name: String(payload.name ?? "tool"),
            args: payload.args ?? {},
          });
          break;
        case "tool_end":
          callbacks.onToolEnd?.({
            id: String(payload.id ?? ""),
            name: String(payload.name ?? "tool"),
            status: payload.status === "error" ? "error" : "success",
            duration_ms:
              typeof payload.duration_ms === "number"
                ? payload.duration_ms
                : undefined,
            output: payload.output,
          });
          break;
        case "text_delta":
          if (typeof payload.delta === "string") {
            callbacks.onTextDelta?.(payload.delta);
          }
          break;
        case "cart_updated":
          callbacks.onCartUpdated?.();
          break;
        case "order_updated":
          callbacks.onOrderUpdated?.();
          break;
        case "error":
          callbacks.onError?.(String(payload.message ?? "Unknown agent error"));
          break;
        case "done":
          callbacks.onDone?.();
          break;
      }
    }
  }
}
