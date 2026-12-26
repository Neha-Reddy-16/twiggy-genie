import type { Response } from "express";
import { z } from "zod";
import type { AuthenticatedRequest } from "../middleware/auth.middleware.js";
import {
  advanceOrderStatus,
  cancelOrder,
  confirmOrder,
  createOrderPreview,
  getOrderForUser,
  listOrdersForUser,
  placeOrderByConfirmationId,
} from "../services/order.service.js";

const createOrderSchema = z.object({
  cart_id: z.string().trim().min(1),
  delivery_address: z.string().trim().min(1).optional(),
  customer_latitude: z.coerce.number().min(-90).max(90).optional(),
  customer_longitude: z.coerce.number().min(-180).max(180).optional(),
});

const confirmOrderSchema = z.object({
  confirm_high_value: z.boolean().optional(),
});

const placeOrderSchema = z.object({
  confirmation_id: z.string().trim().min(1),
  confirm_high_value: z.boolean().optional(),
});

export function createOrderPreviewController(
  req: AuthenticatedRequest,
  res: Response
): void {
  if (!req.user) {
    res.status(401).json({ success: false, message: "Authentication required" });
    return;
  }

  const parsed = createOrderSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      code: "INVALID_ORDER_REQUEST",
      message: "A valid cart_id is required",
      errors: parsed.error.issues,
    });
    return;
  }

  const coords =
    parsed.data.customer_latitude !== undefined &&
    parsed.data.customer_longitude !== undefined
      ? {
          latitude: parsed.data.customer_latitude,
          longitude: parsed.data.customer_longitude,
        }
      : undefined;

  const result = createOrderPreview(parsed.data.cart_id, req.user, {
    delivery_address: parsed.data.delivery_address,
    customer_coordinates: coords,
  });

  if (!result.ok) {
    res.status(result.status).json({
      success: false,
      code: result.code,
      message: result.message,
      ...(result.details !== undefined ? { details: result.details } : {}),
    });
    return;
  }

  res.status(201).json({
    success: true,
    message: result.order.requires_high_value_confirmation
      ? "Order preview created. Total exceeds ₹2000 — double confirmation required before placement."
      : "Order preview created. Explicit user confirmation required before placement.",
    data: result.order,
  });
}

export function placeOrderController(
  req: AuthenticatedRequest,
  res: Response
): void {
  if (!req.user) {
    res.status(401).json({ success: false, message: "Authentication required" });
    return;
  }

  const parsed = placeOrderSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      code: "CONFIRMATION_ID_REQUIRED",
      message:
        "A valid confirmation_id from preview_order is required to place an order.",
      errors: parsed.error.issues,
    });
    return;
  }

  const result = placeOrderByConfirmationId(
    parsed.data.confirmation_id,
    req.user,
    { confirm_high_value: parsed.data.confirm_high_value }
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
    message: "Order placed successfully",
    data: result.order,
  });
}

export function confirmOrderController(
  req: AuthenticatedRequest,
  res: Response
): void {
  if (!req.user) {
    res.status(401).json({ success: false, message: "Authentication required" });
    return;
  }

  const orderId = req.params.id;
  if (typeof orderId !== "string") {
    res.status(400).json({ success: false, message: "Invalid order ID" });
    return;
  }

  const parsed = confirmOrderSchema.safeParse(req.body ?? {});
  const confirmHighValue = parsed.success
    ? parsed.data.confirm_high_value
    : undefined;

  const result = confirmOrder(orderId, req.user, {
    confirm_high_value: confirmHighValue,
  });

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
    message: "Order confirmed and placed successfully",
    data: result.order,
  });
}

export function getOrderController(
  req: AuthenticatedRequest,
  res: Response
): void {
  if (!req.user) {
    res.status(401).json({ success: false, message: "Authentication required" });
    return;
  }

  const orderId = req.params.id;
  if (typeof orderId !== "string") {
    res.status(400).json({ success: false, message: "Invalid order ID" });
    return;
  }

  const result = getOrderForUser(orderId, req.user.id);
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
    data: result.order,
  });
}

export function listOrdersController(
  req: AuthenticatedRequest,
  res: Response
): void {
  if (!req.user) {
    res.status(401).json({ success: false, message: "Authentication required" });
    return;
  }

  const userOrders = listOrdersForUser(req.user.id);

  res.status(200).json({
    success: true,
    count: userOrders.length,
    data: userOrders,
  });
}

export function cancelOrderController(
  req: AuthenticatedRequest,
  res: Response
): void {
  if (!req.user) {
    res.status(401).json({ success: false, message: "Authentication required" });
    return;
  }

  const orderId = req.params.id;
  if (typeof orderId !== "string") {
    res.status(400).json({ success: false, message: "Invalid order ID" });
    return;
  }

  const result = cancelOrder(orderId, req.user.id);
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
    message: "Order cancelled successfully",
    data: result.order,
  });
}

export function advanceOrderStatusController(
  req: AuthenticatedRequest,
  res: Response
): void {
  if (!req.user) {
    res.status(401).json({ success: false, message: "Authentication required" });
    return;
  }

  const orderId = req.params.id;
  if (typeof orderId !== "string") {
    res.status(400).json({ success: false, message: "Invalid order ID" });
    return;
  }

  const result = advanceOrderStatus(orderId, req.user.id);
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
    message: `Order status updated to '${result.order.status}'`,
    data: result.order,
  });
}
