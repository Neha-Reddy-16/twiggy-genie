
import { randomUUID } from "node:crypto";
import { getCartById } from "./cart.service.js";
import { getDishById } from "./dish.service.js";
import { getRestaurantById } from "./restaurant.service.js";

export type OrderStatus =
  | "pending_confirmation"
  | "placed"
  | "cancelled";

export interface Order {
  id: string;
  cart_id: string;
  items: {
    dish_id: string;
    name: string;
    quantity: number;
    unit_price: number;
    line_total: number;
  }[];
  subtotal: number;
  delivery_fee: number;
  total: number;
  status: OrderStatus;
  created_at: string;
  updated_at: string;
}

const orders = new Map<string, Order>();

const DELIVERY_FEE = 30;

// Validates that the restaurant associated with an order is open.
function isOrderRestaurantOpen(
  items: Order["items"]
): boolean {
  const firstItem = items[0];

  if (!firstItem) {
    return false;
  }

  const firstDish = getDishById(firstItem.dish_id);

  if (!firstDish) {
    return false;
  }

  const restaurant = getRestaurantById(firstDish.restaurant_id);

  if (!restaurant || !restaurant.is_open) {
    return false;
  }

  // Ensure every dish belongs to the same restaurant.
  return items.every((item) => {
    const dish = getDishById(item.dish_id);
    return dish?.restaurant_id === restaurant.id;
  });
}

export function createOrderPreview(cartId: string): Order | undefined {
  const cart = getCartById(cartId);

  // Validate cart existence and ensure it is not empty.
  if (!cart || cart.items.length === 0) {
    return undefined;
  }

  // Validate restaurant availability before creating an order.
  if (!isOrderRestaurantOpen(cart.items)) {
    return undefined;
  }

  const now = new Date().toISOString();

  const order: Order = {
    id: randomUUID(),
    cart_id: cart.id,
    items: cart.items.map((item) => ({ ...item })),
    subtotal: cart.subtotal,
    delivery_fee: DELIVERY_FEE,
    total: cart.subtotal + DELIVERY_FEE,
    status: "pending_confirmation",
    created_at: now,
    updated_at: now,
  };

  orders.set(order.id, order);

  return order;
}

export function confirmOrder(orderId: string): Order | undefined {
  const order = orders.get(orderId);

  if (!order || order.status !== "pending_confirmation") {
    return undefined;
  }

  // Recheck restaurant availability at confirmation time.
  if (!isOrderRestaurantOpen(order.items)) {
    return undefined;
  }

  order.status = "placed";
  order.updated_at = new Date().toISOString();

  return order;
}

export function getOrderById(orderId: string): Order | undefined {
  return orders.get(orderId);
}

export function cancelOrder(orderId: string): Order | undefined {
  const order = orders.get(orderId);

  if (!order || order.status !== "pending_confirmation") {
    return undefined;
  }

  order.status = "cancelled";
  order.updated_at = new Date().toISOString();

  return order;
}
