import { Router } from "express";
import { createEvaluationTokenController } from "../controllers/eval.controller.js";

const router = Router();

router.post("/token", createEvaluationTokenController);

export default router;