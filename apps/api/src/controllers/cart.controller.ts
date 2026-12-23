
import type { Request, Response } from "express";
import { z } from "zod";

import {
  createCart,
  getCartById,
  addItemToCart,
  updateCartItem,
  removeItemFromCart,
  clearCart,
} from "../services/cart.service.js";

const addItemSchema = z.object({
  dish_id: z.string().min(1),
  quantity: z.number().int().positive(),
});

const updateItemSchema = z.object({
  quantity: z.number().int().positive(),
});

export function createCartController(
  _req: Request,
  res: Response
): void {
  const cart = createCart();

  res.status(201).json({
    success: true,
    message: "Cart created successfully",
    data: cart,
  });
}

export function getCartController(
  req: Request,
  res: Response
): void {
  const cartId = req.params.id;

  if (typeof cartId !== "string") {
    res.status(400).json({
      success: false,
      message: "Invalid cart ID",
    });
    return;
  }

  const cart = getCartById(cartId);

  if (!cart) {
    res.status(404).json({
      success: false,
      message: "Cart not found",
    });
    return;
  }

  res.status(200).json({
    success: true,
    data: cart,
  });
}

export function addItemController(
  req: Request,
  res: Response
): void {
  const cartId = req.params.id;

  if (typeof cartId !== "string") {
    res.status(400).json({
      success: false,
      message: "Invalid cart ID",
    });
    return;
  }

  const parsed = addItemSchema.safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({
      success: false,
      message: "Invalid item details",
      errors: parsed.error.issues,
    });
    return;
  }

  const cart = addItemToCart(
    cartId,
    parsed.data.dish_id,
    parsed.data.quantity
  );

  if (!cart) {
    res.status(404).json({
      success: false,
      message: "Cart or dish not found",
    });
    return;
  }

  res.status(200).json({
    success: true,
    message: "Item added to cart",
    data: cart,
  });
}

export function updateItemController(
  req: Request,
  res: Response
): void {
  const cartId = req.params.id;
  const dishId = req.params.dishId;

  if (
    typeof cartId !== "string" ||
    typeof dishId !== "string"
  ) {
    res.status(400).json({
      success: false,
      message: "Invalid cart or dish ID",
    });
    return;
  }

  const parsed = updateItemSchema.safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({
      success: false,
      message: "Invalid quantity",
      errors: parsed.error.issues,
    });
    return;
  }

  const cart = updateCartItem(
    cartId,
    dishId,
    parsed.data.quantity
  );

  if (!cart) {
    res.status(404).json({
      success: false,
      message: "Cart or cart item not found",
    });
    return;
  }

  res.status(200).json({
    success: true,
    message: "Cart item updated",
    data: cart,
  });
}

export function removeItemController(
  req: Request,
  res: Response
): void {
  const cartId = req.params.id;
  const dishId = req.params.dishId;

  if (
    typeof cartId !== "string" ||
    typeof dishId !== "string"
  ) {
    res.status(400).json({
      success: false,
      message: "Invalid cart or dish ID",
    });
    return;
  }

  const existingCart = getCartById(cartId);

  if (!existingCart) {
    res.status(404).json({
      success: false,
      message: "Cart not found",
    });
    return;
  }

  const itemExists = existingCart.items.some(
    (item) => item.dish_id === dishId
  );

  if (!itemExists) {
    res.status(404).json({
      success: false,
      message: "Cart item not found",
    });
    return;
  }

  const cart = removeItemFromCart(cartId, dishId);

  res.status(200).json({
    success: true,
    message: "Item removed from cart",
    data: cart,
  });
}

export function clearCartController(
  req: Request,
  res: Response
): void {
  const cartId = req.params.id;

  if (typeof cartId !== "string") {
    res.status(400).json({
      success: false,
      message: "Invalid cart ID",
    });
    return;
  }

  const cart = clearCart(cartId);

  if (!cart) {
    res.status(404).json({
      success: false,
      message: "Cart not found",
    });
    return;
  }

  res.status(200).json({
    success: true,
    message: "Cart cleared",
    data: cart,
  });
}
