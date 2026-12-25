import { Router } from "express";
import { requireAuth } from "../middleware/auth.middleware.js";
import { calculateETAController } from "../controllers/eta.controller.js";

const router = Router();

router.use(requireAuth);
router.post("/", calculateETAController);

export default router;
