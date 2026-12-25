import { Router } from "express";
import { requireAuth } from "../middleware/auth.middleware.js";
import {
  createCartController,
  getActiveCartController,
  getCartController,
  addItemController,
  updateItemController,
  removeItemController,
  clearCartController,
} from "../controllers/cart.controller.js";

const router = Router();

router.use(requireAuth);

router.get("/", getActiveCartController);
router.post("/", createCartController);
router.get("/:id", getCartController);
router.post("/:id/items", addItemController);
router.patch("/:id/items/:dishId", updateItemController);
router.delete("/:id/items/:dishId", removeItemController);
router.delete("/:id", clearCartController);

export default router;
