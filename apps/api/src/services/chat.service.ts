import { randomUUID } from "node:crypto";
import {
  deletePersistedChatForUser,
  persistChatMessage,
  type PersistedChatDoc,
} from "../config/persistence.js";

export interface StoredToolCall {
  id: string;
  name: string;
  args?: unknown;
  status: "running" | "success" | "error";
  duration_ms?: number | undefined;
  output?: unknown;
  timestamp: string;
}

export interface StoredChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  toolCalls: StoredToolCall[];
  created_at: string;
}

// Per-user chat history strictly keyed by user.id
const chatHistories = new Map<string, StoredChatMessage[]>();
const MAX_MESSAGES_PER_USER = 100;

export function hydrateChatHistories(persistedMessages: PersistedChatDoc[]): void {
  for (const doc of persistedMessages) {
    const existing = chatHistories.get(doc.user_id) ?? [];
    existing.push({
      id: doc.id,
      role: doc.role,
      content: doc.content,
      toolCalls: Array.isArray(doc.toolCalls)
        ? (doc.toolCalls as StoredToolCall[])
        : [],
      created_at: doc.created_at,
    });
    if (existing.length > MAX_MESSAGES_PER_USER) {
      existing.splice(0, existing.length - MAX_MESSAGES_PER_USER);
    }
    chatHistories.set(doc.user_id, existing);
  }
}

export function getChatHistory(userId: string): StoredChatMessage[] {
  return chatHistories.get(userId) ?? [];
}

export function appendChatMessage(
  userId: string,
  input: {
    id?: string | undefined;
    role: "user" | "assistant";
    content: string;
    toolCalls?: StoredToolCall[] | undefined;
  }
): StoredChatMessage {
  const existing = chatHistories.get(userId) ?? [];
  const msg: StoredChatMessage = {
    id: input.id ?? randomUUID(),
    role: input.role,
    content: input.content,
    toolCalls: input.toolCalls ?? [],
    created_at: new Date().toISOString(),
  };

  existing.push(msg);
  if (existing.length > MAX_MESSAGES_PER_USER) {
    existing.splice(0, existing.length - MAX_MESSAGES_PER_USER);
  }
  chatHistories.set(userId, existing);

  persistChatMessage({
    ...msg,
    user_id: userId,
  });

  return msg;
}

export function clearChatHistory(userId: string): void {
  chatHistories.set(userId, []);
  deletePersistedChatForUser(userId);
}
