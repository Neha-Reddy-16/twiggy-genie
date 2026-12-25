import { Router } from "express";
import { requireAuth } from "../middleware/auth.middleware.js";
import {
  createEvaluationTokenController,
  getMeController,
  updateMeController,
} from "../controllers/eval.controller.js";

const router = Router();

router.post("/token", createEvaluationTokenController);
router.get("/me", requireAuth, getMeController);
router.patch("/me", requireAuth, updateMeController);

export default router;
