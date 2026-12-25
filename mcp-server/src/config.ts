export const PORT = Number(process.env.PORT || process.env.MCP_PORT) || 4000;

export const COMMERCE_API_URL = (
  process.env.COMMERCE_API_URL || "http://localhost:3000"
).replace(/\/+$/, "");

export const SESSION_TTL_MS = Number(process.env.MCP_SESSION_TTL_MS) || 60 * 60 * 1000;
