
import { randomUUID } from "node:crypto";
import { getCartById } from "./cart.service.js";
import { getDishById } from "./dish.service.js";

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

export function createOrderPreview(cartId: string): Order | undefined {
  const cart = getCartById(cartId);

  // Validate cart existence and ensure it is not empty.
  if (!cart || cart.items.length === 0) {
    return undefined;
  }

  // Validate that all dishes belong to the same restaurant.
  const restaurantIds = new Set(
    cart.items.map(
      (item) => getDishById(item.dish_id)?.restaurant_id
    )
  );

  if (restaurantIds.has(undefined) || restaurantIds.size !== 1) {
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
