
import { randomUUID } from "node:crypto";
import { getDishById } from "./dish.service.js";

export interface CartItem {
  dish_id: string;
  name: string;
  quantity: number;
  unit_price: number;
  line_total: number;
}

export interface Cart {
  id: string;
  items: CartItem[];
  subtotal: number;
  created_at: string;
  updated_at: string;
}

// Temporary in-memory storage.
// Carts will be lost when the API server restarts.
const carts = new Map<string, Cart>();

export function createCart(): Cart {
  const now = new Date().toISOString();

  const cart: Cart = {
    id: randomUUID(),
    items: [],
    subtotal: 0,
    created_at: now,
    updated_at: now,
  };

  carts.set(cart.id, cart);

  return cart;
}

export function getCartById(id: string): Cart | undefined {
  return carts.get(id);
}

export function addItemToCart(
  cartId: string,
  dishId: string,
  quantity: number
): Cart | undefined {
  const cart = carts.get(cartId);
  const dish = getDishById(dishId);

  if (!cart || !dish) {
    return undefined;
  }

  // Prevent adding dishes from different restaurants.
  const firstItem = cart.items[0];

  if (firstItem) {
    const existingDish = getDishById(firstItem.dish_id);

    if (!existingDish) {
      return undefined;
    }

    if (existingDish.restaurant_id !== dish.restaurant_id) {
      return undefined;
    }
  }

  // Check whether the dish already exists in the cart.
  const existingItem = cart.items.find(
    (item) => item.dish_id === dishId
  );

  if (existingItem) {
    existingItem.quantity += quantity;
    existingItem.line_total =
      existingItem.quantity * existingItem.unit_price;
  } else {
    cart.items.push({
      dish_id: dish.id,
      name: dish.name,
      quantity,
      unit_price: dish.price,
      line_total: dish.price * quantity,
    });
  }

  // Recalculate cart subtotal.
  cart.subtotal = cart.items.reduce(
    (total, item) => total + item.line_total,
    0
  );

  cart.updated_at = new Date().toISOString();

  return cart;
}

export function updateCartItem(
  cartId: string,
  dishId: string,
  quantity: number
): Cart | undefined {
  const cart = carts.get(cartId);

  if (!cart) {
    return undefined;
  }

  const item = cart.items.find(
    (cartItem) => cartItem.dish_id === dishId
  );

  if (!item) {
    return undefined;
  }

  item.quantity = quantity;
  item.line_total = item.unit_price * quantity;

  cart.subtotal = cart.items.reduce(
    (total, cartItem) => total + cartItem.line_total,
    0
  );

  cart.updated_at = new Date().toISOString();

  return cart;
}

export function removeItemFromCart(
  cartId: string,
  dishId: string
): Cart | undefined {
  const cart = carts.get(cartId);

  if (!cart) {
    return undefined;
  }

  cart.items = cart.items.filter(
    (item) => item.dish_id !== dishId
  );

  cart.subtotal = cart.items.reduce(
    (total, item) => total + item.line_total,
    0
  );

  cart.updated_at = new Date().toISOString();

  return cart;
}

export function clearCart(cartId: string): Cart | undefined {
  const cart = carts.get(cartId);

  if (!cart) {
    return undefined;
  }

  cart.items = [];
  cart.subtotal = 0;
  cart.updated_at = new Date().toISOString();

  return cart;
}
