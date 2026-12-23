
import { Router } from "express";
import {
  getDishes,
  getDish,
} from "../controllers/dish.controller.js";

const router = Router();

router.get("/", getDishes);
router.get("/:id", getDish);

export default router;
