
import express from "express";
import { randomUUID } from "node:crypto";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

import { PORT } from "./config.js";
import { apiRequest } from "./api-client.js";

interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface RestaurantListResponse {
  success: boolean;
  count: number;
  data: Restaurant[];
}

const app = express();
app.use(express.json());

// Store active MCP sessions.
const sessions = new Map<
  string,
  {
    server: McpServer;
    transport: StreamableHTTPServerTransport;
  }
>();

function createMcpServer() {
  const server = new McpServer({
    name: "twiggy-genie",
    version: "1.0.0",
  });

  server.tool(
    "search_restaurants",
    "Search restaurants by city or cuisine.",
    {
      city: z.string().optional(),
      cuisine: z.string().optional(),
    },
    async ({ city, cuisine }) => {
      const params = new URLSearchParams();

      if (city) params.set("city", city);
      if (cuisine) params.set("cuisine", cuisine);

      const query = params.toString();
      const endpoint = query
        ? `/restaurants?${query}`
        : "/restaurants";

      try {
        const result = await apiRequest<RestaurantListResponse>(
            "/restaurants"
        );

        const filteredRestaurants = result.data.filter((restaurant) => {
            const matchesCity =
            !city ||
            restaurant.city.toLowerCase() === city.toLowerCase();

            const matchesCuisine =
            !cuisine ||
            restaurant.cuisine.toLowerCase() === cuisine.toLowerCase();

            return matchesCity && matchesCuisine;
        });

        return {
            content: [
            {
                type: "text",
                text: JSON.stringify(
                {
                    success: true,
                    count: filteredRestaurants.length,
                    data: filteredRestaurants,
                },
                null,
                2
                ),
            },
            ],
        };
        } catch (error) {
        return {
            isError: true,
            content: [
            {
                type: "text",
                text:
                error instanceof Error
                    ? error.message
                    : "Restaurant search failed.",
            },
            ],
        };
        }
    }
  );

  return server;
}

// Handle MCP POST requests.
app.post("/mcp", async (req, res) => {
  const sessionId = req.headers["mcp-session-id"];

  try {
    let session = typeof sessionId === "string"
      ? sessions.get(sessionId)
      : undefined;

    // A new session must begin with initialize.
    if (!session) {
      if (sessionId || !isInitializeRequest(req.body)) {
        res.status(400).json({
          error: "Invalid or missing MCP session. Initialize first.",
        });
        return;
      }

      const server = createMcpServer();

      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        onsessioninitialized: (newSessionId) => {
          sessions.set(newSessionId, { server, transport });
          console.log(`MCP session initialized: ${newSessionId}`);
        },
      });

      transport.onclose = () => {
        const currentSessionId = transport.sessionId;

        if (currentSessionId) {
          sessions.delete(currentSessionId);
          console.log(`MCP session closed: ${currentSessionId}`);
        }
      };

      await server.connect(transport);

      session = { server, transport };
    }

    await session.transport.handleRequest(req, res, req.body);
  } catch (error) {
    console.error("MCP POST request failed:", error);

    if (!res.headersSent) {
      res.status(500).json({
        error: "Internal MCP server error",
      });
    }
  }
});

// Handle client-to-server stream requests.
app.get("/mcp", async (req, res) => {
  const sessionId = req.headers["mcp-session-id"];

  if (typeof sessionId !== "string") {
    res.status(400).json({ error: "Missing MCP session ID" });
    return;
  }

  const session = sessions.get(sessionId);

  if (!session) {
    res.status(404).json({ error: "MCP session not found" });
    return;
  }

  await session.transport.handleRequest(req, res);
});

// Handle session termination.
app.delete("/mcp", async (req, res) => {
  const sessionId = req.headers["mcp-session-id"];

  if (typeof sessionId !== "string") {
    res.status(400).json({ error: "Missing MCP session ID" });
    return;
  }

  const session = sessions.get(sessionId);

  if (!session) {
    res.status(404).json({ error: "MCP session not found" });
    return;
  }

  await session.transport.handleRequest(req, res);
});

app.listen(PORT, () => {
  console.log(`Twiggy Genie MCP Server running on port ${PORT}`);
  console.log(`MCP endpoint: http://localhost:${PORT}/mcp`);
});
