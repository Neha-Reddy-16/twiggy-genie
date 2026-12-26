import "dotenv/config";
import express, { type NextFunction, type Request, type Response } from "express";
import cors from "cors";
import restaurantRoutes from "./routes/restaurant.routes.js";
import dishRoutes from "./routes/dish.routes.js";
import cartRoutes from "./routes/cart.routes.js";
import orderRoutes from "./routes/order.routes.js";
import etaRoutes from "./routes/eta.routes.js";
import evalRoutes from "./routes/eval.routes.js";
import authRoutes from "./routes/auth.routes.js";
import chatRoutes from "./routes/chat.routes.js";
import { getAllRestaurants } from "./services/restaurant.service.js";
import { getAllDishes } from "./services/dish.service.js";
import {
  getPersistenceBackend,
  initPersistence,
  loadAllPersistedData,
} from "./config/persistence.js";
import { hydrateUsers } from "./services/user.service.js";
import { hydrateCarts } from "./services/cart.service.js";
import { hydrateOrders } from "./services/order.service.js";
import { hydrateChatHistories } from "./services/chat.service.js";

const app = express();
const PORT = Number(process.env.PORT || process.env.API_PORT) || 3000;

const allowedOrigins = process.env.CORS_ORIGIN
  ? process.env.CORS_ORIGIN.split(",").map((s) => s.trim()).filter(Boolean)
  : true;

app.use(
  cors({
    origin: allowedOrigins,
    credentials: true,
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);
app.use(express.json({ limit: "1mb" }));

app.get("/health", (_req, res) => {
  res.status(200).json({
    success: true,
    service: "twiggy-genie-api",
    message: "Twiggy Genie API is running",
    persistence: getPersistenceBackend(),
    dataset: {
      restaurants: getAllRestaurants().length,
      dishes: getAllDishes().length,
    },
  });
});

app.use("/restaurants", restaurantRoutes);
app.use("/dishes", dishRoutes);
app.use("/cart", cartRoutes);
app.use("/orders", orderRoutes);
app.use("/eta", etaRoutes);
app.use("/api/eval", evalRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/chat", chatRoutes);

app.use((_req, res) => {
  res.status(404).json({
    success: false,
    code: "NOT_FOUND",
    message: "Endpoint not found",
  });
});

app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  console.error("Unhandled API error:", err);
  res.status(500).json({
    success: false,
    code: "INTERNAL_ERROR",
    message: "Internal server error",
  });
});

async function startServer(): Promise<void> {
  await initPersistence();
  const data = await loadAllPersistedData();
  hydrateUsers(data.users, data.tokens);
  hydrateCarts(data.carts);
  hydrateOrders(data.orders);
  hydrateChatHistories(data.chatMessages);

  app.listen(PORT, () => {
    console.log(`Twiggy Genie API running on port ${PORT}`);
    console.log(
      `Loaded ${getAllRestaurants().length} restaurants and ${getAllDishes().length} dishes`
    );
    console.log(
      `Persistence backend: ${getPersistenceBackend()} (${data.users.length} users, ${data.carts.length} carts, ${data.orders.length} orders, ${data.chatMessages.length} chat msgs)`
    );
  });
}

void startServer();
