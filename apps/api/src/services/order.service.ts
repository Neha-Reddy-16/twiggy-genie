import { randomBytes, randomUUID } from "node:crypto";
import {
  deletePersistedOrder,
  persistOrder,
  type PersistedOrderDoc,
} from "../config/persistence.js";
import { checkCartBudget, clearCart, DELIVERY_FEE, getCartForUser } from "./cart.service.js";
import { checkDishSafety, getDishById } from "./dish.service.js";
import { calculateETA, formatIst, type Coordinates } from "./eta.service.js";
import { getRestaurantById } from "./restaurant.service.js";
import type { UserProfile } from "./user.service.js";

export const HIGH_VALUE_ORDER_THRESHOLD = 2000;

// Optional fixed interval override (e.g. for fast automated demos/tests).
// When unset, order stages advance proportionally across the order's actual ETA!
const EXPLICIT_SIM_STEP_MS = process.env.ORDER_SIM_STEP_MS
  ? Math.max(1000, Number(process.env.ORDER_SIM_STEP_MS))
  : null;

// Realistic weighted progress milestones as fractions of total ETA:
// PLACED (0%) -> ACCEPTED (5%) -> PREPARING (15%) -> OUT_FOR_DELIVERY (60%) -> DELIVERED (100%)
const STAGE_ETA_FRACTIONS = [0, 0.05, 0.15, 0.6, 1.0];
const DEFAULT_ETA_MINUTES = 30;

// Preview confirmation_id expires after 10 minutes (configurable for tests).
export const CONFIRMATION_TTL_MS = Math.max(
  1000,
  Number(process.env.CONFIRMATION_TTL_MS) || 10 * 60 * 1000
);

export type OrderStatus =
  | "PENDING_CONFIRMATION"
  | "PLACED"
  | "ACCEPTED"
  | "PREPARING"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED";

export const SIMULATOR_SEQUENCE: OrderStatus[] = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
];

const STATUS_NOTES: Record<OrderStatus, string> = {
  PENDING_CONFIRMATION:
    "Order preview created. Awaiting explicit user confirmation with confirmation_id.",
  PLACED: "Order confirmed and placed by user.",
  ACCEPTED: "Restaurant accepted the order.",
  PREPARING: "Chef is preparing your dishes.",
  OUT_FOR_DELIVERY: "Delivery partner picked up your order and is on the way.",
  DELIVERED: "Order delivered. Enjoy your meal!",
  CANCELLED: "Order was cancelled.",
};

export interface StatusHistoryEntry {
  status: OrderStatus;
  timestamp: string;
  note: string;
}

export interface OrderItem {
  dish_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  allergens: string[];
  quantity: number;
  unit_price: number;
  line_total: number;
}

export interface Order {
  id: string;
  user_id: string;
  cart_id: string;
  confirmation_id: string;
  confirmation_expires_at: string;
  confirmation_expires_at_ist?: string;
  confirmation_used: boolean;
  restaurant_id: string;
  restaurant_name: string;
  items: OrderItem[];
  subtotal: number;
  delivery_fee: number;
  total: number;
  requires_high_value_confirmation: boolean;
  high_value_first_confirmed?: boolean;
  allergens_present: string[];
  diet_verified: boolean;
  delivery_address: string | null;
  customer_coordinates: Coordinates | null;
  eta_minutes: number | null;
  estimated_delivery_at: string | null;
  estimated_delivery_at_ist?: string | null;
  status: OrderStatus;
  status_history: StatusHistoryEntry[];
  placed_at: string | null;
  placed_at_ist?: string | null;
  manual_stage_offset: number;
  created_at: string;
  updated_at: string;
}

export type OrderOperationResult =
  | { ok: true; order: Order }
  | {
      ok: false;
      status: number;
      code: string;
      message: string;
      details?: unknown;
    };

const orders = new Map<string, Order>();
const confirmationToOrderId = new Map<string, string>();

function saveOrderDoc(order: Order): void {
  persistOrder({ ...order } as unknown as PersistedOrderDoc);
}

export function hydrateOrders(persistedOrders: PersistedOrderDoc[]): void {
  for (const doc of persistedOrders) {
    const order = doc as unknown as Order;
    orders.set(order.id, order);
    if (order.confirmation_id) {
      confirmationToOrderId.set(order.confirmation_id, order.id);
    }
  }
}

// Clean up superseded/stale pending previews for the same user + cart so the Orders tab
// never shows duplicate "Preview" entries alongside a placed order.
function removePendingPreviewsForCart(
  userId: string,
  cartId: string,
  exceptOrderId?: string
): void {
  for (const [id, existing] of orders.entries()) {
    if (
      id !== exceptOrderId &&
      existing.user_id === userId &&
      existing.cart_id === cartId &&
      existing.status === "PENDING_CONFIRMATION"
    ) {
      confirmationToOrderId.delete(existing.confirmation_id);
      orders.delete(id);
      deletePersistedOrder(id);
    }
  }
}

function attachIstFields(order: Order): Order {
  order.confirmation_expires_at_ist = formatIst(order.confirmation_expires_at);
  order.estimated_delivery_at_ist = order.estimated_delivery_at
    ? formatIst(order.estimated_delivery_at)
    : null;
  order.placed_at_ist = order.placed_at ? formatIst(order.placed_at) : null;
  return order;
}

function applySimulatedStatus(order: Order): Order {
  attachIstFields(order);
  if (
    order.status === "PENDING_CONFIRMATION" ||
    order.status === "CANCELLED" ||
    order.status === "DELIVERED" ||
    !order.placed_at
  ) {
    return order;
  }

  const placedMs = new Date(order.placed_at).getTime();
  const elapsedMs = Math.max(0, Date.now() - placedMs);
  const totalEtaMs =
    Math.max(1, order.eta_minutes ?? DEFAULT_ETA_MINUTES) * 60 * 1000;

  let timeStageIndex = 0;
  if (EXPLICIT_SIM_STEP_MS !== null) {
    timeStageIndex = Math.floor(elapsedMs / EXPLICIT_SIM_STEP_MS);
  } else {
    for (let i = 1; i < STAGE_ETA_FRACTIONS.length; i++) {
      const fraction = STAGE_ETA_FRACTIONS[i] ?? 1;
      if (elapsedMs >= totalEtaMs * fraction) {
        timeStageIndex = i;
      }
    }
  }

  const targetIndex = Math.min(
    SIMULATOR_SEQUENCE.length - 1,
    Math.max(0, timeStageIndex + order.manual_stage_offset)
  );

  const currentIndex = SIMULATOR_SEQUENCE.indexOf(order.status);
  if (targetIndex > currentIndex) {
    for (let i = currentIndex + 1; i <= targetIndex; i++) {
      const nextStatus = SIMULATOR_SEQUENCE[i];
      if (!nextStatus) continue;
      const stageOffsetMs =
        EXPLICIT_SIM_STEP_MS !== null
          ? Math.max(0, i - order.manual_stage_offset) * EXPLICIT_SIM_STEP_MS
          : totalEtaMs * (STAGE_ETA_FRACTIONS[Math.max(0, i - order.manual_stage_offset)] ?? 1);
      const stepTime = new Date(
        Math.min(Date.now(), placedMs + stageOffsetMs)
      ).toISOString();
      order.status = nextStatus;
      order.status_history.push({
        status: nextStatus,
        timestamp: stepTime,
        note: STATUS_NOTES[nextStatus],
      });
      order.updated_at = stepTime;
    }
    saveOrderDoc(order);
  }

  return order;
}

function validateOrderItemsAndRestaurant(
  items: { dish_id: string }[],
  user: UserProfile
):
  | { ok: true; restaurant_id: string; restaurant_name: string }
  | { ok: false; status: number; code: string; message: string; details?: unknown } {
  const firstItem = items[0];
  if (!firstItem) {
    return {
      ok: false,
      status: 400,
      code: "EMPTY_CART",
      message: "Cart is empty.",
    };
  }

  const firstDish = getDishById(firstItem.dish_id);
  if (!firstDish) {
    return {
      ok: false,
      status: 404,
      code: "DISH_NOT_FOUND",
      message: `Dish '${firstItem.dish_id}' not found.`,
    };
  }

  const restaurant = getRestaurantById(firstDish.restaurant_id);
  if (!restaurant || !restaurant.is_open) {
    return {
      ok: false,
      status: 409,
      code: "RESTAURANT_CLOSED",
      message: `${restaurant?.name ?? firstDish.restaurant_id} is currently closed and cannot accept orders.`,
    };
  }

  for (const item of items) {
    const dish = getDishById(item.dish_id);
    if (!dish) {
      return {
        ok: false,
        status: 404,
        code: "DISH_NOT_FOUND",
        message: `Dish '${item.dish_id}' not found.`,
      };
    }
    if (dish.restaurant_id !== restaurant.id) {
      return {
        ok: false,
        status: 409,
        code: "MULTIPLE_RESTAURANTS",
        message: "All items in an order must belong to the same restaurant.",
      };
    }
    const safety = checkDishSafety(dish, user);
    if (!safety.safe) {
      return {
        ok: false,
        status: 422,
        code: safety.allergens_ok ? "DIET_RESTRICTION" : "ALLERGEN_CONFLICT",
        message: safety.reasons.join(" "),
        details: {
          dish_id: dish.id,
          dish_name: dish.name,
          violated_allergens: safety.violated_allergens,
        },
      };
    }
  }

  return {
    ok: true,
    restaurant_id: restaurant.id,
    restaurant_name: restaurant.name,
  };
}

export function createOrderPreview(
  cartId: string,
  user: UserProfile,
  options?: {
    delivery_address?: string | undefined;
    customer_coordinates?: Coordinates | undefined;
  }
): OrderOperationResult {
  const cartCheck = getCartForUser(cartId, user.id);
  if (!cartCheck.ok) {
    return cartCheck;
  }
  const cart = cartCheck.cart;

  if (cart.items.length === 0) {
    return {
      ok: false,
      status: 400,
      code: "EMPTY_CART",
      message: "Cannot create an order preview from an empty cart.",
    };
  }

  const validation = validateOrderItemsAndRestaurant(cart.items, user);
  if (!validation.ok) {
    return validation;
  }

  const coords = options?.customer_coordinates ?? user.coordinates;
  const eta = coords ? calculateETA(cart.id, coords, user.id) : undefined;
  const allergensPresent = [
    ...new Set(cart.items.flatMap((item) => item.allergens)),
  ];

  const total = Number((cart.subtotal + DELIVERY_FEE).toFixed(2));
  const budget = checkCartBudget(user, total);
  if (budget) return budget;
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + CONFIRMATION_TTL_MS).toISOString();
  const confirmationId = `cfm_${randomBytes(12).toString("hex")}`;

  const order: Order = {
    id: randomUUID(),
    user_id: user.id,
    cart_id: cart.id,
    confirmation_id: confirmationId,
    confirmation_expires_at: expiresAt,
    confirmation_expires_at_ist: formatIst(expiresAt),
    confirmation_used: false,
    restaurant_id: validation.restaurant_id,
    restaurant_name: validation.restaurant_name,
    items: cart.items.map((item) => ({
      dish_id: item.dish_id,
      name: item.name,
      veg_type: item.veg_type,
      jain_friendly: item.jain_friendly,
      allergens: [...item.allergens],
      quantity: item.quantity,
      unit_price: item.unit_price,
      line_total: item.line_total,
    })),
    subtotal: cart.subtotal,
    delivery_fee: DELIVERY_FEE,
    total,
    requires_high_value_confirmation: total > HIGH_VALUE_ORDER_THRESHOLD,
    high_value_first_confirmed: false,
    allergens_present: allergensPresent,
    diet_verified: true,
    delivery_address:
      options?.delivery_address?.trim() ||
      user.address ||
      `${user.city} (default address)`,
    customer_coordinates: coords ?? null,
    eta_minutes: eta?.total_eta_minutes ?? null,
    estimated_delivery_at: eta?.estimated_delivery_at ?? null,
    estimated_delivery_at_ist: eta?.estimated_delivery_at_ist ?? null,
    status: "PENDING_CONFIRMATION",
    status_history: [
      {
        status: "PENDING_CONFIRMATION",
        timestamp: now,
        note: STATUS_NOTES.PENDING_CONFIRMATION,
      },
    ],
    placed_at: null,
    manual_stage_offset: 0,
    created_at: now,
    updated_at: now,
  };

  // Supersede any previous unused pending preview for this same cart.
  removePendingPreviewsForCart(user.id, cart.id);

  orders.set(order.id, order);
  confirmationToOrderId.set(confirmationId, order.id);
  saveOrderDoc(order);

  return { ok: true, order };
}

function finalizePlacement(
  order: Order,
  user: UserProfile,
  options?: { confirm_high_value?: boolean | undefined }
): OrderOperationResult {
  if (order.user_id !== user.id) {
    return {
      ok: false,
      status: 403,
      code: "FORBIDDEN",
      message: "You do not have access to this order.",
    };
  }

  if (order.confirmation_used || order.status !== "PENDING_CONFIRMATION") {
    return {
      ok: false,
      status: 409,
      code: "CONFIRMATION_ALREADY_USED",
      message: `Order cannot be placed because its status is '${order.status}'.`,
    };
  }

  if (Date.now() > new Date(order.confirmation_expires_at).getTime()) {
    return {
      ok: false,
      status: 410,
      code: "CONFIRMATION_EXPIRED",
      message:
        "This confirmation_id has expired. Call preview_order again to generate a fresh confirmation_id.",
    };
  }

  const current = getCartForUser(order.cart_id, user.id);
  if (!current.ok) return current;
  if (
    current.cart.total !== order.total ||
    current.cart.items.length !== order.items.length ||
    order.items.some((item) => !current.cart.items.some((line) =>
      line.dish_id === item.dish_id &&
      line.quantity === item.quantity &&
      line.unit_price === item.unit_price
    ))
  ) {
    return {
      ok: false,
      status: 409,
      code: "CART_CHANGED",
      message: "Your cart changed after the preview. Review a fresh preview before placing the order.",
    };
  }

  const validation = validateOrderItemsAndRestaurant(order.items, user);
  if (!validation.ok) {
    return validation;
  }

  const budget = checkCartBudget(user, order.total);
  if (budget) return budget;

  if (order.total > HIGH_VALUE_ORDER_THRESHOLD && (!order.high_value_first_confirmed || !options?.confirm_high_value)) {
    if (!order.high_value_first_confirmed && !options?.confirm_high_value) {
      order.high_value_first_confirmed = true;
      order.updated_at = new Date().toISOString();
      saveOrderDoc(order);
    }
    return {
      ok: false,
      status: 422,
      code: "HIGH_VALUE_CONFIRMATION_REQUIRED",
      message: order.high_value_first_confirmed
        ? `First approval recorded for ₹${order.total}. Ask the user to confirm the high-value order separately, then set confirm_high_value: true.`
        : `This ₹${order.total} order requires a first approval with confirm_high_value omitted or false before a separate second approval.`,
      details: {
        order_id: order.id,
        confirmation_id: order.confirmation_id,
        total: order.total,
        threshold: HIGH_VALUE_ORDER_THRESHOLD,
        high_value_first_confirmed: order.high_value_first_confirmed ?? false,
      },
    };
  }

  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  order.confirmation_used = true;
  order.status = "PLACED";
  order.placed_at = now;
  order.placed_at_ist = formatIst(now);
  if (order.eta_minutes !== null) {
    const est = new Date(nowMs + order.eta_minutes * 60 * 1000).toISOString();
    order.estimated_delivery_at = est;
    order.estimated_delivery_at_ist = formatIst(est);
  }
  order.updated_at = now;
  order.status_history.push({
    status: "PLACED",
    timestamp: now,
    note: STATUS_NOTES.PLACED,
  });

  // Remove any leftover stale pending previews for the same cart, then clear the cart.
  removePendingPreviewsForCart(user.id, order.cart_id, order.id);
  clearCart(order.cart_id, user.id);
  saveOrderDoc(order);

  return { ok: true, order: applySimulatedStatus(order) };
}

// Strict contract endpoint: requires a valid, unexpired, single-use confirmation_id from preview_order.
export function placeOrderByConfirmationId(
  confirmationId: string,
  user: UserProfile,
  options?: { confirm_high_value?: boolean | undefined }
): OrderOperationResult {
  const trimmed = confirmationId?.trim();
  if (!trimmed) {
    return {
      ok: false,
      status: 400,
      code: "CONFIRMATION_ID_REQUIRED",
      message:
        "A valid, unexpired confirmation_id from preview_order is required to place an order.",
    };
  }

  const orderId = confirmationToOrderId.get(trimmed);
  if (!orderId) {
    return {
      ok: false,
      status: 404,
      code: "INVALID_CONFIRMATION_ID",
      message: "Invalid confirmation_id. Call preview_order first.",
    };
  }

  const order = orders.get(orderId);
  if (!order) {
    return {
      ok: false,
      status: 404,
      code: "ORDER_NOT_FOUND",
      message: "Order not found.",
    };
  }

  return finalizePlacement(order, user, options);
}

export function confirmOrder(
  orderId: string,
  user: UserProfile,
  options?: { confirm_high_value?: boolean | undefined }
): OrderOperationResult {
  const order = orders.get(orderId);
  if (!order) {
    return {
      ok: false,
      status: 404,
      code: "ORDER_NOT_FOUND",
      message: "Order not found.",
    };
  }
  return finalizePlacement(order, user, options);
}

export function getOrderForUser(
  orderId: string,
  userId: string
): OrderOperationResult {
  const order = orders.get(orderId);
  if (!order) {
    return {
      ok: false,
      status: 404,
      code: "ORDER_NOT_FOUND",
      message: "Order not found.",
    };
  }

  if (order.user_id !== userId) {
    return {
      ok: false,
      status: 403,
      code: "FORBIDDEN",
      message: "You do not have access to this order.",
    };
  }

  return { ok: true, order: applySimulatedStatus(order) };
}

export function listOrdersForUser(userId: string): Order[] {
  const userOrders: Order[] = [];
  for (const order of orders.values()) {
    if (order.user_id === userId) {
      userOrders.push(applySimulatedStatus(order));
    }
  }
  return userOrders.sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export function cancelOrder(
  orderId: string,
  userId: string
): OrderOperationResult {
  const check = getOrderForUser(orderId, userId);
  if (!check.ok) {
    return check;
  }
  const order = check.order;

  if (
    order.status !== "PENDING_CONFIRMATION" &&
    order.status !== "PLACED"
  ) {
    return {
      ok: false,
      status: 409,
      code: "CANNOT_CANCEL",
      message: `Order cannot be cancelled once it is '${order.status}'. Cancellation is only allowed before the restaurant accepts the order.`,
    };
  }

  const now = new Date().toISOString();
  order.status = "CANCELLED";
  order.confirmation_used = true;
  order.updated_at = now;
  order.status_history.push({
    status: "CANCELLED",
    timestamp: now,
    note: STATUS_NOTES.CANCELLED,
  });
  saveOrderDoc(order);

  return { ok: true, order };
}

export function advanceOrderStatus(
  orderId: string,
  userId: string
): OrderOperationResult {
  const check = getOrderForUser(orderId, userId);
  if (!check.ok) {
    return check;
  }
  const order = check.order;

  if (order.status === "PENDING_CONFIRMATION") {
    return {
      ok: false,
      status: 409,
      code: "NOT_PLACED",
      message:
        "Order must be explicitly confirmed and placed before advancing delivery status.",
    };
  }

  if (order.status === "CANCELLED" || order.status === "DELIVERED") {
    return {
      ok: false,
      status: 409,
      code: "TERMINAL_STATE",
      message: `Order is already in terminal state '${order.status}'.`,
    };
  }

  const currentIdx = SIMULATOR_SEQUENCE.indexOf(order.status);
  const nextStatus = SIMULATOR_SEQUENCE[currentIdx + 1];
  if (!nextStatus) {
    return { ok: true, order };
  }

  order.manual_stage_offset += 1;
  order.status = nextStatus;
  const now = new Date().toISOString();
  order.updated_at = now;
  order.status_history.push({
    status: nextStatus,
    timestamp: now,
    note: STATUS_NOTES[nextStatus],
  });
  saveOrderDoc(order);

  return { ok: true, order };
}
