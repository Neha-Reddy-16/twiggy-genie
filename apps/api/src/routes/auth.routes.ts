import { Router } from "express";
import { requireAuth } from "../middleware/auth.middleware.js";
import {
  loginController,
  signupController,
  getMeController,
  updateMeController,
} from "../controllers/eval.controller.js";

const router = Router();

router.post("/signup", signupController);
router.post("/login", loginController);
router.get("/me", requireAuth, getMeController);
router.patch("/me", requireAuth, updateMeController);

export default router;
