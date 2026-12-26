import type { Response } from "express";
import { z } from "zod";
import type { AuthenticatedRequest } from "../middleware/auth.middleware.js";
import {
  appendChatMessage,
  clearChatHistory,
  getChatHistory,
} from "../services/chat.service.js";

const toolCallSchema = z.object({
  id: z.string(),
  name: z.string(),
  args: z.unknown().optional(),
  status: z.enum(["running", "success", "error"]).default("success"),
  duration_ms: z.number().optional(),
  output: z.unknown().optional(),
  timestamp: z.string().default(() => new Date().toISOString()),
});

const appendMessageSchema = z.object({
  id: z.string().optional(),
  role: z.enum(["user", "assistant"]),
  content: z.string(),
  toolCalls: z.array(toolCallSchema).optional(),
});

export function getChatHistoryController(
  req: AuthenticatedRequest,
  res: Response
): void {
  if (!req.user) {
    res.status(401).json({ success: false, message: "Authentication required" });
    return;
  }

  const messages = getChatHistory(req.user.id);
  res.status(200).json({
    success: true,
    count: messages.length,
    data: messages,
  });
}

export function appendChatMessageController(
  req: AuthenticatedRequest,
  res: Response
): void {
  if (!req.user) {
    res.status(401).json({ success: false, message: "Authentication required" });
    return;
  }

  const parsed = appendMessageSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      code: "INVALID_MESSAGE",
      message: "Invalid chat message payload",
      errors: parsed.error.issues,
    });
    return;
  }

  const saved = appendChatMessage(req.user.id, parsed.data);
  res.status(201).json({
    success: true,
    data: saved,
  });
}

export function clearChatHistoryController(
  req: AuthenticatedRequest,
  res: Response
): void {
  if (!req.user) {
    res.status(401).json({ success: false, message: "Authentication required" });
    return;
  }

  clearChatHistory(req.user.id);
  res.status(200).json({
    success: true,
    message: "Chat history cleared",
    data: [],
  });
}
