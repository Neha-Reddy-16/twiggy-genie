import type { Response } from "express";
import { z } from "zod";
import type { AuthenticatedRequest } from "../middleware/auth.middleware.js";
import {
  createCart,
  getOrCreateActiveCart,
  getCartForUser,
  addItemToCart,
  updateCartItem,
  removeItemFromCart,
  clearCart,
} from "../services/cart.service.js";

const addItemSchema = z.object({
  dish_id: z.string().min(1),
  quantity: z.number().int().positive().max(50),
});

const updateItemSchema = z.object({
  quantity: z.number().int().positive().max(50),
});

export function createCartController(
  req: AuthenticatedRequest,
  res: Response
): void {
  if (!req.user) {
    res.status(401).json({ success: false, message: "Authentication required" });
    return;
  }

  const cart = createCart(req.user.id);

  res.status(201).json({
    success: true,
    message: "Cart created successfully",
    data: cart,
  });
}

export function getActiveCartController(
  req: AuthenticatedRequest,
  res: Response
): void {
  if (!req.user) {
    res.status(401).json({ success: false, message: "Authentication required" });
    return;
  }

  const cart = getOrCreateActiveCart(req.user.id);

  res.status(200).json({
    success: true,
    data: cart,
  });
}

export function getCartController(
  req: AuthenticatedRequest,
  res: Response
): void {
  if (!req.user) {
    res.status(401).json({ success: false, message: "Authentication required" });
    return;
  }

  const cartId = req.params.id;
  if (typeof cartId !== "string") {
    res.status(400).json({ success: false, message: "Invalid cart ID" });
    return;
  }

  const result = getCartForUser(cartId, req.user.id);
  if (!result.ok) {
    res.status(result.status).json({
      success: false,
      code: result.code,
      message: result.message,
    });
    return;
  }

  res.status(200).json({
    success: true,
    data: result.cart,
  });
}

export function addItemController(
  req: AuthenticatedRequest,
  res: Response
): void {
  if (!req.user) {
    res.status(401).json({ success: false, message: "Authentication required" });
    return;
  }

  const cartId = req.params.id;
  if (typeof cartId !== "string") {
    res.status(400).json({ success: false, message: "Invalid cart ID" });
    return;
  }

  const parsed = addItemSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      code: "INVALID_ITEM",
      message: "Invalid item details",
      errors: parsed.error.issues,
    });
    return;
  }

  const result = addItemToCart(
    cartId,
    req.user,
    parsed.data.dish_id,
    parsed.data.quantity
  );

  if (!result.ok) {
    res.status(result.status).json({
      success: false,
      code: result.code,
      message: result.message,
      ...(result.details !== undefined ? { details: result.details } : {}),
    });
    return;
  }

  res.status(200).json({
    success: true,
    message: "Item added to cart",
    data: result.cart,
  });
}

export function updateItemController(
  req: AuthenticatedRequest,
  res: Response
): void {
  if (!req.user) {
    res.status(401).json({ success: false, message: "Authentication required" });
    return;
  }

  const cartId = req.params.id;
  const dishId = req.params.dishId;

  if (typeof cartId !== "string" || typeof dishId !== "string") {
    res.status(400).json({ success: false, message: "Invalid cart or dish ID" });
    return;
  }

  const parsed = updateItemSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      code: "INVALID_QUANTITY",
      message: "Invalid quantity",
      errors: parsed.error.issues,
    });
    return;
  }

  const result = updateCartItem(
    cartId,
    req.user.id,
    dishId,
    parsed.data.quantity
  );

  if (!result.ok) {
    res.status(result.status).json({
      success: false,
      code: result.code,
      message: result.message,
    });
    return;
  }

  res.status(200).json({
    success: true,
    message: "Cart item updated",
    data: result.cart,
  });
}

export function removeItemController(
  req: AuthenticatedRequest,
  res: Response
): void {
  if (!req.user) {
    res.status(401).json({ success: false, message: "Authentication required" });
    return;
  }

  const cartId = req.params.id;
  const dishId = req.params.dishId;

  if (typeof cartId !== "string" || typeof dishId !== "string") {
    res.status(400).json({ success: false, message: "Invalid cart or dish ID" });
    return;
  }

  const result = removeItemFromCart(cartId, req.user.id, dishId);

  if (!result.ok) {
    res.status(result.status).json({
      success: false,
      code: result.code,
      message: result.message,
    });
    return;
  }

  res.status(200).json({
    success: true,
    message: "Item removed from cart",
    data: result.cart,
  });
}

export function clearCartController(
  req: AuthenticatedRequest,
  res: Response
): void {
  if (!req.user) {
    res.status(401).json({ success: false, message: "Authentication required" });
    return;
  }

  const cartId = req.params.id;
  if (typeof cartId !== "string") {
    res.status(400).json({ success: false, message: "Invalid cart ID" });
    return;
  }

  const result = clearCart(cartId, req.user.id);

  if (!result.ok) {
    res.status(result.status).json({
      success: false,
      code: result.code,
      message: result.message,
    });
    return;
  }

  res.status(200).json({
    success: true,
    message: "Cart cleared",
    data: result.cart,
  });
}
