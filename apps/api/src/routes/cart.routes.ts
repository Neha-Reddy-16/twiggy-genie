
import { Router } from "express";

import {
  createCartController,
  getCartController,
  addItemController,
  updateItemController,
  removeItemController,
  clearCartController,
} from "../controllers/cart.controller.js";

const router = Router();

router.post("/", createCartController);
router.get("/:id", getCartController);

router.post("/:id/items", addItemController);

router.patch(
  "/:id/items/:dishId",
  updateItemController
);

router.delete(
  "/:id/items/:dishId",
  removeItemController
);

router.delete("/:id", clearCartController);

export default router;
