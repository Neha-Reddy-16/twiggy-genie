
import express from "express";
import restaurantRoutes from "./routes/restaurant.routes.js";
import dishRoutes from "./routes/dish.routes.js";
import cartRoutes from "./routes/cart.routes.js";
import orderRoutes from "./routes/order.routes.js";
import etaRoutes from "./routes/eta.routes.js";
import evalRoutes from "./routes/eval.routes.js";

const app = express();
const PORT = 3000;

app.use(express.json());
app.use("/orders", orderRoutes);
app.use("/eta", etaRoutes);
app.use("/api/eval", evalRoutes);

app.get("/health", (_req, res) => {
  res.status(200).json({
    success: true,
    message: "Twiggy Genie API is running",
  });
});

app.use("/restaurants", restaurantRoutes);
app.use("/dishes", dishRoutes);
app.use("/cart", cartRoutes);

app.listen(PORT, () => {
  console.log(`Twiggy Genie API running on port ${PORT}`);
});
