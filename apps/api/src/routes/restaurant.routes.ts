
import { Router } from "express";
import {
  getRestaurants,
  getRestaurant,
} from "../controllers/restaurant.controller.js";

const router = Router();

router.get("/", getRestaurants);
router.get("/:id", getRestaurant);

export default router;
