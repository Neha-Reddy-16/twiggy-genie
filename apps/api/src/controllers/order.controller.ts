
import type { Request, Response } from "express";

import {
  createOrderPreview,
  confirmOrder,
  getOrderById,
  cancelOrder,
} from "../services/order.service.js";

export function createOrderPreviewController(
  _req: Request,
  res: Response
): void {
  const { cart_id } = _req.body;

  if (typeof cart_id !== "string" || cart_id.trim().length === 0) {
    res.status(400).json({
      success: false,
      message: "A valid cart_id is required",
    });
    return;
  }

  const order = createOrderPreview(cart_id);

  if (!order) {
    res.status(404).json({
      success: false,
      message: "Cart not found or cart is empty",
    });
    return;
  }

  res.status(201).json({
    success: true,
    message: "Order preview created. Confirmation required before placement.",
    data: order,
  });
}

export function confirmOrderController(
  req: Request,
  res: Response
): void {
  const orderId = req.params.id;

  if (typeof orderId !== "string") {
    res.status(400).json({
      success: false,
      message: "Invalid order ID",
    });
    return;
  }

  const order = confirmOrder(orderId);

  if (!order) {
    res.status(404).json({
      success: false,
      message: "Order not found or cannot be confirmed",
    });
    return;
  }

  res.status(200).json({
    success: true,
    message: "Order confirmed and placed successfully",
    data: order,
  });
}

export function getOrderController(
  req: Request,
  res: Response
): void {
  const orderId = req.params.id;

  if (typeof orderId !== "string") {
    res.status(400).json({
      success: false,
      message: "Invalid order ID",
    });
    return;
  }

  const order = getOrderById(orderId);

  if (!order) {
    res.status(404).json({
      success: false,
      message: "Order not found",
    });
    return;
  }

  res.status(200).json({
    success: true,
    data: order,
  });
}

export function cancelOrderController(
  req: Request,
  res: Response
): void {
  const orderId = req.params.id;

  if (typeof orderId !== "string") {
    res.status(400).json({
      success: false,
      message: "Invalid order ID",
    });
    return;
  }

  const order = cancelOrder(orderId);

  if (!order) {
    res.status(404).json({
      success: false,
      message: "Order not found or cannot be cancelled",
    });
    return;
  }

  res.status(200).json({
    success: true,
    message: "Order cancelled successfully",
    data: order,
  });
}
