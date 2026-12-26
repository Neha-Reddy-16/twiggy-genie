import { Router } from "express";
import { requireAuth } from "../middleware/auth.middleware.js";
import {
  appendChatMessageController,
  clearChatHistoryController,
  getChatHistoryController,
} from "../controllers/chat.controller.js";

const router = Router();

router.use(requireAuth);

router.get("/history", getChatHistoryController);
router.post("/history", appendChatMessageController);
router.delete("/history", clearChatHistoryController);

export default router;
