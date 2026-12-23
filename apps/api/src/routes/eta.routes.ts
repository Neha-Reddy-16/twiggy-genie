
import { Router } from "express";
import { calculateETAController } from "../controllers/eta.controller.js";

const router = Router();

router.post("/", calculateETAController);

export default router;
