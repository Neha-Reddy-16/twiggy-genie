
import express from "express";
import restaurantRoutes from "./routes/restaurant.routes.js";

const app = express();
const PORT = 3000;

app.use(express.json());

app.get("/health", (_req, res) => {
  res.status(200).json({
    success: true,
    message: "Twiggy Genie API is running",
  });
});

app.use("/restaurants", restaurantRoutes);

app.listen(PORT, () => {
  console.log(`Twiggy Genie API running on port ${PORT}`);
});
