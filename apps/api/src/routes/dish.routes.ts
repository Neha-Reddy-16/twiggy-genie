
import { Router } from "express";
import { optionalAuth } from "../middleware/auth.middleware.js";
import {
  getDishes,
  getDish,
} from "../controllers/dish.controller.js";

const router = Router();

router.get("/", optionalAuth, getDishes);
router.get("/:id", getDish);

export default router;
