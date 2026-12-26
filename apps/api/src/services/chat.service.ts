import { randomUUID } from "node:crypto";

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
  return msg;
}

export function clearChatHistory(userId: string): void {
  chatHistories.set(userId, []);
}
