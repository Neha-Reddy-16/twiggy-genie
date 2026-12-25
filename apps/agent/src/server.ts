import "dotenv/config";
import express from "express";

const app = express();
const PORT = Number(process.env.AGENT_PORT) || 5000;

app.use(express.json());

app.get("/health", (_req, res) => {
  res.status(200).json({
    success: true,
    message: "Twiggy Genie Agent is running",
  });
});

app.listen(PORT, () => {
  console.log(`Twiggy Genie Agent running on port ${PORT}`);
});