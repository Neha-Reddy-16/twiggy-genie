import { randomUUID } from "node:crypto";
import { persistCart, type PersistedCartDoc } from "../config/persistence.js";
import { checkDishSafety, getDishById } from "./dish.service.js";
import { getRestaurantById } from "./restaurant.service.js";
import type { UserProfile } from "./user.service.js";

export const DELIVERY_FEE = 30;

export interface CartItem {
  dish_id: string;
  name: string;
  restaurant_id: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  prep_minutes: number;
  quantity: number;
  unit_price: number;
  line_total: number;
}

export interface Cart {
  id: string;
  user_id: string;
  restaurant_id: string | null;
  restaurant_name: string | null;
  items: CartItem[];
  item_count: number;
  subtotal: number;
  delivery_fee: number;
  total: number;
  created_at: string;
  updated_at: string;
}

export type CartOperationResult =
  | { ok: true; cart: Cart }
  | {
      ok: false;
      status: number;
      code: string;
      message: string;
      details?: unknown;
    };

export function checkCartBudget(user: UserProfile, total: number) {
  if (user.budget === undefined || total <= user.budget) return null;
  return {
    ok: false as const,
    status: 422,
    code: "BUDGET_EXCEEDED",
    message: `The payable total of ₹${total} including delivery exceeds your ₹${user.budget} budget.`,
    details: { total, budget: user.budget },
  };
}

const carts = new Map<string, Cart>();
const activeCartByUser = new Map<string, string>();

function saveCartDoc(cart: Cart): void {
  persistCart({
    ...cart,
    is_active: activeCartByUser.get(cart.user_id) === cart.id,
  });
}

export function hydrateCarts(persistedCarts: PersistedCartDoc[]): void {
  for (const doc of persistedCarts) {
    const cart: Cart = {
      id: doc.id,
      user_id: doc.user_id,
      restaurant_id: doc.restaurant_id ?? null,
      restaurant_name: doc.restaurant_name ?? null,
      items: Array.isArray(doc.items) ? (doc.items as CartItem[]) : [],
      item_count: doc.item_count ?? 0,
      subtotal: doc.subtotal ?? 0,
      delivery_fee: doc.delivery_fee ?? 0,
      total: doc.total ?? 0,
      created_at: doc.created_at,
      updated_at: doc.updated_at,
    };
    carts.set(cart.id, cart);
    if (doc.is_active) {
      activeCartByUser.set(cart.user_id, cart.id);
    }
  }
}

function recalculateCart(cart: Cart): void {
  cart.item_count = cart.items.reduce((sum, item) => sum + item.quantity, 0);
  cart.subtotal = Number(
    cart.items.reduce((total, item) => total + item.line_total, 0).toFixed(2)
  );
  cart.delivery_fee = cart.items.length > 0 ? DELIVERY_FEE : 0;
  cart.total = Number((cart.subtotal + cart.delivery_fee).toFixed(2));

  if (cart.items.length === 0) {
    cart.restaurant_id = null;
    cart.restaurant_name = null;
  } else {
    const first = cart.items[0];
    if (first) {
      const rest = getRestaurantById(first.restaurant_id);
      cart.restaurant_id = first.restaurant_id;
      cart.restaurant_name = rest?.name ?? null;
    }
  }

  cart.updated_at = new Date().toISOString();
  saveCartDoc(cart);
}

export function createCart(userId: string): Cart {
  const prevId = activeCartByUser.get(userId);
  const now = new Date().toISOString();

  const cart: Cart = {
    id: randomUUID(),
    user_id: userId,
    restaurant_id: null,
    restaurant_name: null,
    items: [],
    item_count: 0,
    subtotal: 0,
    delivery_fee: 0,
    total: 0,
    created_at: now,
    updated_at: now,
  };

  carts.set(cart.id, cart);
  activeCartByUser.set(userId, cart.id);

  if (prevId) {
    const prev = carts.get(prevId);
    if (prev) saveCartDoc(prev);
  }
  saveCartDoc(cart);

  return cart;
}

export function getOrCreateActiveCart(userId: string): Cart {
  const activeId = activeCartByUser.get(userId);
  if (activeId) {
    const existing = carts.get(activeId);
    if (existing && existing.user_id === userId) {
      return existing;
    }
  }
  return createCart(userId);
}

export function getCartById(id: string): Cart | undefined {
  return carts.get(id);
}

export function getCartForUser(cartId: string, userId: string): CartOperationResult {
  const cart = carts.get(cartId);
  if (!cart) {
    return {
      ok: false,
      status: 404,
      code: "CART_NOT_FOUND",
      message: "Cart not found.",
    };
  }

  if (cart.user_id !== userId) {
    return {
      ok: false,
      status: 403,
      code: "FORBIDDEN",
      message: "You do not have access to this cart.",
    };
  }

  return { ok: true, cart };
}

export function addItemToCart(
  cartId: string,
  user: UserProfile,
  dishId: string,
  quantity: number
): CartOperationResult {
  const cartCheck = getCartForUser(cartId, user.id);
  if (!cartCheck.ok) {
    return cartCheck;
  }
  const cart = cartCheck.cart;

  const dish = getDishById(dishId);
  if (!dish) {
    return {
      ok: false,
      status: 404,
      code: "DISH_NOT_FOUND",
      message: `Dish '${dishId}' not found.`,
    };
  }

  const restaurant = getRestaurantById(dish.restaurant_id);
  if (!restaurant) {
    return {
      ok: false,
      status: 404,
      code: "RESTAURANT_NOT_FOUND",
      message: `Restaurant '${dish.restaurant_id}' not found.`,
    };
  }

  if (!restaurant.is_open) {
    return {
      ok: false,
      status: 409,
      code: "RESTAURANT_CLOSED",
      message: `${restaurant.name} (${restaurant.id}) is currently closed and not accepting orders.`,
    };
  }

  // Enforce strict diet and allergen safety for the authenticated user.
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
        dish_allergens: dish.allergens,
        dish_veg_type: dish.veg_type,
        dish_jain_friendly: dish.jain_friendly,
        violated_allergens: safety.violated_allergens,
        user_diet: user.diet,
        user_allergens: user.allergens,
      },
    };
  }

  // Enforce single-restaurant cart rule.
  const firstItem = cart.items[0];
  if (firstItem && firstItem.restaurant_id !== dish.restaurant_id) {
    const existingRest = getRestaurantById(firstItem.restaurant_id);
    return {
      ok: false,
      status: 409,
      code: "MULTIPLE_RESTAURANTS",
      message: `Your cart already contains items from ${existingRest?.name ?? firstItem.restaurant_id}. Clear the cart or create a new cart before adding items from ${restaurant.name}.`,
      details: {
        current_restaurant_id: firstItem.restaurant_id,
        attempted_restaurant_id: dish.restaurant_id,
      },
    };
  }

  const existingItem = cart.items.find((item) => item.dish_id === dish.id);
  const unitPrice = existingItem?.unit_price ?? dish.price;
  const budget = checkCartBudget(user, Number((cart.subtotal + unitPrice * quantity + DELIVERY_FEE).toFixed(2)));
  if (budget) return budget;

  if (existingItem) {
    existingItem.quantity += quantity;
    existingItem.line_total = Number(
      (existingItem.quantity * existingItem.unit_price).toFixed(2)
    );
  } else {
    cart.items.push({
      dish_id: dish.id,
      name: dish.name,
      restaurant_id: dish.restaurant_id,
      veg_type: dish.veg_type,
      jain_friendly: dish.jain_friendly,
      spice_level: dish.spice_level,
      allergens: Array.isArray(dish.allergens) ? [...dish.allergens] : [],
      prep_minutes: dish.prep_minutes,
      quantity,
      unit_price: dish.price,
      line_total: Number((dish.price * quantity).toFixed(2)),
    });
  }

  activeCartByUser.set(user.id, cart.id);
  recalculateCart(cart);

  return { ok: true, cart };
}

export function updateCartItem(
  cartId: string,
  user: UserProfile,
  dishId: string,
  quantity: number
): CartOperationResult {
  const cartCheck = getCartForUser(cartId, user.id);
  if (!cartCheck.ok) {
    return cartCheck;
  }
  const cart = cartCheck.cart;

  const item = cart.items.find(
    (cartItem) => cartItem.dish_id.toLowerCase() === dishId.toLowerCase()
  );

  if (!item) {
    return {
      ok: false,
      status: 404,
      code: "ITEM_NOT_FOUND",
      message: `Dish '${dishId}' is not in the cart.`,
    };
  }

  if (quantity > item.quantity) {
    const total = Number((cart.total + (quantity - item.quantity) * item.unit_price).toFixed(2));
    const budget = checkCartBudget(user, total);
    if (budget) return budget;
  }
  item.quantity = quantity;
  item.line_total = Number((item.unit_price * quantity).toFixed(2));
  recalculateCart(cart);

  return { ok: true, cart };
}

export function removeItemFromCart(
  cartId: string,
  userId: string,
  dishId: string
): CartOperationResult {
  const cartCheck = getCartForUser(cartId, userId);
  if (!cartCheck.ok) {
    return cartCheck;
  }
  const cart = cartCheck.cart;

  const beforeLen = cart.items.length;
  cart.items = cart.items.filter(
    (item) => item.dish_id.toLowerCase() !== dishId.toLowerCase()
  );

  if (cart.items.length === beforeLen) {
    return {
      ok: false,
      status: 404,
      code: "ITEM_NOT_FOUND",
      message: `Dish '${dishId}' is not in the cart.`,
    };
  }

  recalculateCart(cart);
  return { ok: true, cart };
}

export function clearCart(cartId: string, userId: string): CartOperationResult {
  const cartCheck = getCartForUser(cartId, userId);
  if (!cartCheck.ok) {
    return cartCheck;
  }
  const cart = cartCheck.cart;

  cart.items = [];
  recalculateCart(cart);
  return { ok: true, cart };
}
