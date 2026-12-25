import { randomUUID } from "node:crypto";
import { clearCart, DELIVERY_FEE, getCartForUser } from "./cart.service.js";
import { checkDishSafety, getDishById } from "./dish.service.js";
import { calculateETA, type Coordinates } from "./eta.service.js";
import { getRestaurantById } from "./restaurant.service.js";
import type { UserProfile } from "./user.service.js";

export const HIGH_VALUE_ORDER_THRESHOLD = 2000;

// Default 15 seconds per simulated delivery stage so live demos progress quickly.
const SIM_STEP_MS = Math.max(
  1000,
  Number(process.env.ORDER_SIM_STEP_MS) || 15_000
);

export type OrderStatus =
  | "pending_confirmation"
  | "placed"
  | "confirmed"
  | "preparing"
  | "out_for_delivery"
  | "delivered"
  | "cancelled";

export const SIMULATOR_SEQUENCE: OrderStatus[] = [
  "placed",
  "confirmed",
  "preparing",
  "out_for_delivery",
  "delivered",
];

const STATUS_NOTES: Record<OrderStatus, string> = {
  pending_confirmation: "Order preview created. Awaiting explicit user confirmation.",
  placed: "Order confirmed and placed by user.",
  confirmed: "Restaurant accepted the order.",
  preparing: "Chef is preparing your dishes.",
  out_for_delivery: "Delivery partner picked up your order and is on the way.",
  delivered: "Order delivered. Enjoy your meal!",
  cancelled: "Order was cancelled.",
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
  restaurant_id: string;
  restaurant_name: string;
  items: OrderItem[];
  subtotal: number;
  delivery_fee: number;
  total: number;
  requires_high_value_confirmation: boolean;
  allergens_present: string[];
  diet_verified: boolean;
  delivery_address: string | null;
  customer_coordinates: Coordinates | null;
  eta_minutes: number | null;
  estimated_delivery_at: string | null;
  status: OrderStatus;
  status_history: StatusHistoryEntry[];
  placed_at: string | null;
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

function applySimulatedStatus(order: Order): Order {
  if (
    order.status === "pending_confirmation" ||
    order.status === "cancelled" ||
    order.status === "delivered" ||
    !order.placed_at
  ) {
    return order;
  }

  const placedMs = new Date(order.placed_at).getTime();
  const elapsedSteps = Math.floor((Date.now() - placedMs) / SIM_STEP_MS);
  const targetIndex = Math.min(
    SIMULATOR_SEQUENCE.length - 1,
    Math.max(0, elapsedSteps + order.manual_stage_offset)
  );

  const currentIndex = SIMULATOR_SEQUENCE.indexOf(order.status);
  if (targetIndex > currentIndex) {
    for (let i = currentIndex + 1; i <= targetIndex; i++) {
      const nextStatus = SIMULATOR_SEQUENCE[i];
      if (!nextStatus) continue;
      const stepTime = new Date(
        Math.min(Date.now(), placedMs + Math.max(0, i - order.manual_stage_offset) * SIM_STEP_MS)
      ).toISOString();
      order.status = nextStatus;
      order.status_history.push({
        status: nextStatus,
        timestamp: stepTime,
        note: STATUS_NOTES[nextStatus],
      });
      order.updated_at = stepTime;
    }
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
  const now = new Date().toISOString();

  const order: Order = {
    id: randomUUID(),
    user_id: user.id,
    cart_id: cart.id,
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
    allergens_present: allergensPresent,
    diet_verified: true,
    delivery_address: options?.delivery_address?.trim() || `${user.city} (default address)`,
    customer_coordinates: coords ?? null,
    eta_minutes: eta?.total_eta_minutes ?? null,
    estimated_delivery_at: eta?.estimated_delivery_at ?? null,
    status: "pending_confirmation",
    status_history: [
      {
        status: "pending_confirmation",
        timestamp: now,
        note: STATUS_NOTES.pending_confirmation,
      },
    ],
    placed_at: null,
    manual_stage_offset: 0,
    created_at: now,
    updated_at: now,
  };

  orders.set(order.id, order);

  return { ok: true, order };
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

  if (order.user_id !== user.id) {
    return {
      ok: false,
      status: 403,
      code: "FORBIDDEN",
      message: "You do not have access to this order.",
    };
  }

  if (order.status !== "pending_confirmation") {
    return {
      ok: false,
      status: 409,
      code: "INVALID_ORDER_STATE",
      message: `Order cannot be confirmed because its status is '${order.status}'.`,
    };
  }

  const validation = validateOrderItemsAndRestaurant(order.items, user);
  if (!validation.ok) {
    return validation;
  }

  if (order.total > HIGH_VALUE_ORDER_THRESHOLD && !options?.confirm_high_value) {
    return {
      ok: false,
      status: 422,
      code: "HIGH_VALUE_CONFIRMATION_REQUIRED",
      message: `This order total is ₹${order.total}, which exceeds ₹${HIGH_VALUE_ORDER_THRESHOLD}. Please ask the user to explicitly confirm this high-value order again (set confirm_high_value: true).`,
      details: {
        order_id: order.id,
        total: order.total,
        threshold: HIGH_VALUE_ORDER_THRESHOLD,
      },
    };
  }

  const now = new Date().toISOString();
  order.status = "placed";
  order.placed_at = now;
  order.updated_at = now;
  order.status_history.push({
    status: "placed",
    timestamp: now,
    note: STATUS_NOTES.placed,
  });

  // Clear the originating cart now that the order is placed.
  clearCart(order.cart_id, user.id);

  return { ok: true, order: applySimulatedStatus(order) };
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
    order.status !== "pending_confirmation" &&
    order.status !== "placed" &&
    order.status !== "confirmed"
  ) {
    return {
      ok: false,
      status: 409,
      code: "CANNOT_CANCEL",
      message: `Order cannot be cancelled while in status '${order.status}'.`,
    };
  }

  const now = new Date().toISOString();
  order.status = "cancelled";
  order.updated_at = now;
  order.status_history.push({
    status: "cancelled",
    timestamp: now,
    note: STATUS_NOTES.cancelled,
  });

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

  if (order.status === "pending_confirmation") {
    return {
      ok: false,
      status: 409,
      code: "NOT_PLACED",
      message: "Order must be explicitly confirmed and placed before advancing delivery status.",
    };
  }

  if (order.status === "cancelled" || order.status === "delivered") {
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

  return { ok: true, order };
}
