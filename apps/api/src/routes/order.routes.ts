import { Router } from "express";
import { requireAuth } from "../middleware/auth.middleware.js";
import {
  createOrderPreviewController,
  placeOrderController,
  confirmOrderController,
  getOrderController,
  listOrdersController,
  cancelOrderController,
  advanceOrderStatusController,
} from "../controllers/order.controller.js";

const router = Router();

router.use(requireAuth);

router.get("/", listOrdersController);
router.post("/", createOrderPreviewController);
router.post("/place", placeOrderController);
router.get("/:id", getOrderController);
router.post("/:id/confirm", confirmOrderController);
router.post("/:id/cancel", cancelOrderController);
router.post("/:id/advance", advanceOrderStatusController);

export default router;
