
import { Router } from "express";

import {
  createOrderPreviewController,
  confirmOrderController,
  getOrderController,
  cancelOrderController,
} from "../controllers/order.controller.js";

const router = Router();

// Create an order preview
router.post("/", createOrderPreviewController);

// Confirm and place an order
router.post("/:id/confirm", confirmOrderController);

// Get order details
router.get("/:id", getOrderController);

// Cancel an order before confirmation
router.post("/:id/cancel", cancelOrderController);

export default router;
