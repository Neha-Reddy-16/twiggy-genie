
import { Router } from "express";
import { optionalAuth } from "../middleware/auth.middleware.js";
import {
  getRestaurants,
  getRestaurant,
} from "../controllers/restaurant.controller.js";

const router = Router();

router.get("/", optionalAuth, getRestaurants);
router.get("/:id", getRestaurant);

export default router;
