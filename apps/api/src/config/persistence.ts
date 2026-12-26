import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import mongoose from "mongoose";
import {
  CartModel,
  ChatMessageModel,
  OrderModel,
  TokenModel,
  UserModel,
} from "../models/store.models.js";

export type PersistenceBackend = "mongodb" | "file";

export interface PersistedUserDoc {
  id: string;
  name?: string | undefined;
  email?: string | undefined;
  passwordHash?: string | undefined;
  address?: string | undefined;
  diet: "veg" | "jain" | "eggetarian" | "nonveg";
  allergens: string[];
  city: string;
  budget?: number | undefined;
  coordinates: { latitude: number; longitude: number };
  created_at: string;
}

export interface PersistedTokenDoc {
  token: string;
  user_id: string;
}

export interface PersistedCartDoc {
  id: string;
  user_id: string;
  is_active: boolean;
  restaurant_id: string | null;
  restaurant_name: string | null;
  items: unknown[];
  item_count: number;
  subtotal: number;
  delivery_fee: number;
  total: number;
  created_at: string;
  updated_at: string;
}

export interface PersistedOrderDoc {
  id: string;
  user_id: string;
  cart_id: string;
  confirmation_id: string;
  confirmation_expires_at: string;
  confirmation_used: boolean;
  [key: string]: unknown;
}

export interface PersistedChatDoc {
  id: string;
  user_id: string;
  role: "user" | "assistant";
  content: string;
  toolCalls: unknown[];
  created_at: string;
}

interface FileSnapshot {
  users: PersistedUserDoc[];
  tokens: PersistedTokenDoc[];
  carts: PersistedCartDoc[];
  orders: PersistedOrderDoc[];
  chatMessages: PersistedChatDoc[];
}

const currentDir = dirname(fileURLToPath(import.meta.url));
const fallbackFilePath = resolve(
  process.env.STATE_FILE_PATH || resolve(currentDir, "../../../data-store/state.json")
);

let activeBackend: PersistenceBackend = "file";
let fileState: FileSnapshot = {
  users: [],
  tokens: [],
  carts: [],
  orders: [],
  chatMessages: [],
};

function flushFileSnapshot(): void {
  try {
    mkdirSync(dirname(fallbackFilePath), { recursive: true });
    writeFileSync(fallbackFilePath, JSON.stringify(fileState), "utf-8");
  } catch (err) {
    console.warn("Failed to write fallback state file:", err);
  }
}

export function getPersistenceBackend(): PersistenceBackend {
  return activeBackend;
}

export async function initPersistence(): Promise<PersistenceBackend> {
  const mongoUri = process.env.MONGODB_URI?.trim();
  if (mongoUri && !mongoUri.includes("<") && !mongoUri.includes("placeholder")) {
    try {
      await mongoose.connect(mongoUri, {
        serverSelectionTimeoutMS: 8000,
      });
      activeBackend = "mongodb";
      console.log("Persistence: Connected to MongoDB");
      return activeBackend;
    } catch (err) {
      console.error("MongoDB connection failed, falling back to local file store:", err);
    }
  }

  activeBackend = "file";
  if (existsSync(fallbackFilePath)) {
    try {
      const parsed = JSON.parse(readFileSync(fallbackFilePath, "utf-8")) as Partial<FileSnapshot>;
      fileState = {
        users: Array.isArray(parsed.users) ? parsed.users : [],
        tokens: Array.isArray(parsed.tokens) ? parsed.tokens : [],
        carts: Array.isArray(parsed.carts) ? parsed.carts : [],
        orders: Array.isArray(parsed.orders) ? parsed.orders : [],
        chatMessages: Array.isArray(parsed.chatMessages) ? parsed.chatMessages : [],
      };
      console.log(
        `Persistence: Loaded file store (${fileState.users.length} users, ${fileState.orders.length} orders, ${fileState.chatMessages.length} chat msgs)`
      );
    } catch (err) {
      console.warn("Could not parse fallback state file, starting fresh:", err);
    }
  } else {
    console.log(`Persistence: Using local file store (${fallbackFilePath})`);
  }
  return activeBackend;
}

export async function loadAllPersistedData(): Promise<FileSnapshot> {
  if (activeBackend === "mongodb") {
    const [users, tokens, carts, orders, chatMessages] = await Promise.all([
      UserModel.find({}).lean(),
      TokenModel.find({}).lean(),
      CartModel.find({}).lean(),
      OrderModel.find({}).lean(),
      ChatMessageModel.find({}).sort({ created_at: 1 }).lean(),
    ]);
    return {
      users: users as unknown as PersistedUserDoc[],
      tokens: tokens as unknown as PersistedTokenDoc[],
      carts: carts as unknown as PersistedCartDoc[],
      orders: orders as unknown as PersistedOrderDoc[],
      chatMessages: chatMessages as unknown as PersistedChatDoc[],
    };
  }
  return fileState;
}

function runBg(task: Promise<unknown>, label: string): void {
  task.catch((err) => {
    console.warn(`Persistence write error (${label}):`, err);
  });
}

export function persistUser(doc: PersistedUserDoc): void {
  if (activeBackend === "mongodb") {
    runBg(
      UserModel.updateOne({ id: doc.id }, { $set: doc }, { upsert: true }),
      "user"
    );
    return;
  }
  const idx = fileState.users.findIndex((u) => u.id === doc.id);
  if (idx >= 0) fileState.users[idx] = doc;
  else fileState.users.push(doc);
  flushFileSnapshot();
}

export function persistToken(doc: PersistedTokenDoc): void {
  if (activeBackend === "mongodb") {
    runBg(
      TokenModel.updateOne({ token: doc.token }, { $set: doc }, { upsert: true }),
      "token"
    );
    return;
  }
  const idx = fileState.tokens.findIndex((t) => t.token === doc.token);
  if (idx >= 0) fileState.tokens[idx] = doc;
  else fileState.tokens.push(doc);
  flushFileSnapshot();
}

export function persistCart(doc: PersistedCartDoc): void {
  if (activeBackend === "mongodb") {
    runBg(
      CartModel.updateOne({ id: doc.id }, { $set: doc }, { upsert: true }),
      "cart"
    );
    return;
  }
  const idx = fileState.carts.findIndex((c) => c.id === doc.id);
  if (idx >= 0) fileState.carts[idx] = doc;
  else fileState.carts.push(doc);
  flushFileSnapshot();
}

export function persistOrder(doc: PersistedOrderDoc): void {
  if (activeBackend === "mongodb") {
    runBg(
      OrderModel.updateOne({ id: doc.id }, { $set: doc }, { upsert: true }),
      "order"
    );
    return;
  }
  const idx = fileState.orders.findIndex((o) => o.id === doc.id);
  if (idx >= 0) fileState.orders[idx] = doc;
  else fileState.orders.push(doc);
  flushFileSnapshot();
}

export function deletePersistedOrder(orderId: string): void {
  if (activeBackend === "mongodb") {
    runBg(OrderModel.deleteOne({ id: orderId }), "delete_order");
    return;
  }
  fileState.orders = fileState.orders.filter((o) => o.id !== orderId);
  flushFileSnapshot();
}

export function persistChatMessage(doc: PersistedChatDoc): void {
  if (activeBackend === "mongodb") {
    runBg(
      ChatMessageModel.updateOne({ id: doc.id }, { $set: doc }, { upsert: true }),
      "chat"
    );
    return;
  }
  fileState.chatMessages.push(doc);
  flushFileSnapshot();
}

export function deletePersistedChatForUser(userId: string): void {
  if (activeBackend === "mongodb") {
    runBg(ChatMessageModel.deleteMany({ user_id: userId }), "clear_chat");
    return;
  }
  fileState.chatMessages = fileState.chatMessages.filter(
    (m) => m.user_id !== userId
  );
  flushFileSnapshot();
}
