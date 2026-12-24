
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

  server.tool(
    "search_dishes",
    "Search dishes using dietary preferences, price, spice level, Jain preference, or restaurant ID.",
    {
      veg_type: z.enum(["veg", "egg", "nonveg"]).optional(),
      max_price: z.number().nonnegative().optional(),
      max_spice: z.number().int().min(1).max(5).optional(),
      jain_friendly: z.boolean().optional(),
      restaurant_id: z.string().optional(),
    },
    async ({
      veg_type,
      max_price,
      max_spice,
      jain_friendly,
      restaurant_id,
    }) => {
      const params = new URLSearchParams();

      if (veg_type) params.set("veg_type", veg_type);
      if (max_price !== undefined) {
        params.set("max_price", String(max_price));
      }
      if (max_spice !== undefined) {
        params.set("max_spice", String(max_spice));
      }
      if (jain_friendly !== undefined) {
        params.set("jain_friendly", String(jain_friendly));
      }
      if (restaurant_id) {
        params.set("restaurant_id", restaurant_id);
      }

      const query = params.toString();
      const endpoint = query ? `/dishes?${query}` : "/dishes";

      try {
        const result = await apiRequest<unknown>(endpoint);

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(result, null, 2),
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
                  : "Dish search failed.",
            },
          ],
        };
      }
    }
  );
    // Get complete details of a restaurant using its ID.
  server.tool(
    "get_restaurant_details",
    "Get complete details of a restaurant using its restaurant ID.",
    {
      restaurant_id: z.string().min(1),
    },
    async ({ restaurant_id }) => {
      try {
        const result = await apiRequest<unknown>(
          `/restaurants/${encodeURIComponent(restaurant_id)}`
        );

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(result, null, 2),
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
                  : "Failed to retrieve restaurant details.",
            },
          ],
        };
      }
    }
  );

  // Get complete details of a dish using its ID.
  server.tool(
    "get_dish_details",
    "Get complete details of a dish using its dish ID.",
    {
      dish_id: z.string().min(1),
    },
    async ({ dish_id }) => {
      try {
        const result = await apiRequest<unknown>(
          `/dishes/${encodeURIComponent(dish_id)}`
        );

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(result, null, 2),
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
                  : "Failed to retrieve dish details.",
            },
          ],
        };
      }
    }
  );
  server.tool(
  "get_menu",
  "Get a restaurant's details and complete menu using its restaurant ID.",
  {
    restaurant_id: z.string().min(1),
  },
  async ({ restaurant_id }) => {
    try {
      const [restaurant, menu] = await Promise.all([
        apiRequest<unknown>(
          `/restaurants/${encodeURIComponent(restaurant_id)}`
        ),
        apiRequest<unknown>(
          `/dishes?restaurant_id=${encodeURIComponent(restaurant_id)}`
        ),
      ]);

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                restaurant,
                menu,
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
                : "Failed to retrieve restaurant menu.",
          },
        ],
      };
    }
  }
);
  server.tool(
    "create_cart",
    "Create a new empty shopping cart for the user.",
    {},
    async () => {
      try {
        const result = await apiRequest<unknown>(
          "/cart",
          "POST"
        );

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(result, null, 2),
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
                  : "Failed to create cart.",
            },
          ],
        };
      }
    }
  );
  server.tool(
    "add_to_cart",
    "Add a dish to the user's cart with the specified quantity.",
    {
      cart_id: z.string().min(1),
      dish_id: z.string().min(1),
      quantity: z.number().int().positive(),
    },
    async ({ cart_id, dish_id, quantity }) => {
      try {
        const result = await apiRequest<unknown>(
          `/cart/${encodeURIComponent(cart_id)}/items`,
          "POST",
          {
            dish_id,
            quantity,
          }
        );

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(result, null, 2),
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
                  : "Failed to add dish to cart.",
            },
          ],
        };
      }
    }
  );
  server.tool(
    "get_cart",
    "Retrieve the user's cart, including items and subtotal.",
    {
      cart_id: z.string().min(1),
    },
    async ({ cart_id }) => {
      try {
        const result = await apiRequest<unknown>(
          `/cart/${encodeURIComponent(cart_id)}`
        );

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(result, null, 2),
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
                  : "Failed to retrieve cart.",
            },
          ],
        };
      }
    }
  );
  server.tool(
    "update_cart",
    "Update the quantity of an existing dish in the user's cart.",
    {
      cart_id: z.string().min(1),
      dish_id: z.string().min(1),
      quantity: z.number().int().positive(),
    },
    async ({ cart_id, dish_id, quantity }) => {
      try {
        const result = await apiRequest<unknown>(
          `/cart/${encodeURIComponent(cart_id)}/items/${encodeURIComponent(dish_id)}`,
          "PATCH",
          { quantity }
        );

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(result, null, 2),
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
                  : "Failed to update cart item.",
            },
          ],
        };
      }
    }
  );
  server.tool(
    "remove_from_cart",
    "Remove a dish from the user's cart.",
    {
      cart_id: z.string().min(1),
      dish_id: z.string().min(1),
    },
    async ({ cart_id, dish_id }) => {
      try {
        const result = await apiRequest<unknown>(
          `/cart/${encodeURIComponent(cart_id)}/items/${encodeURIComponent(dish_id)}`,
          "DELETE"
        );

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(result, null, 2),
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
                  : "Failed to remove cart item.",
            },
          ],
        };
      }
    }
  );
    server.tool(
    "create_order",
    "Create an order preview from a cart. This does not place the order.",
    {
      cart_id: z.string().min(1),
    },
    async ({ cart_id }) => {
      try {
        const result = await apiRequest<unknown>(
          "/orders",
          "POST",
          { cart_id }
        );

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(result, null, 2),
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
                  : "Failed to create order preview.",
            },
          ],
        };
      }
    }
  );
  server.tool(
    "confirm_order",
    "Confirm and place an order after the user explicitly approves the order preview.",
    {
      order_id: z.string().min(1),
    },
    async ({ order_id }) => {
      try {
        const result = await apiRequest<unknown>(
          `/orders/${encodeURIComponent(order_id)}/confirm`,
          "POST"
        );

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(result, null, 2),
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
                  : "Failed to confirm order.",
            },
          ],
        };
      }
    }
  );
    server.tool(
    "get_order_status",
    "Retrieve order details and its current status using the order ID.",
    {
      order_id: z.string().min(1),
    },
    async ({ order_id }) => {
      try {
        const result = await apiRequest<unknown>(
          `/orders/${encodeURIComponent(order_id)}`
        );

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(result, null, 2),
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
                  : "Failed to retrieve order status.",
            },
          ],
        };
      }
    }
  );
  server.tool(
    "cancel_order",
    "Cancel an order that is still pending confirmation.",
    {
      order_id: z.string().min(1),
    },
    async ({ order_id }) => {
      try {
        const result = await apiRequest<unknown>(
          `/orders/${encodeURIComponent(order_id)}/cancel`,
          "POST"
        );

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(result, null, 2),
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
                  : "Failed to cancel order.",
            },
          ],
        };
      }
    }
  );
  server.tool(
  "calculate_eta",
  "Calculate delivery ETA for a cart using the customer's latitude and longitude.",
  {
    cart_id: z.string().min(1),
    customer_latitude: z.number().min(-90).max(90),
    customer_longitude: z.number().min(-180).max(180),
  },
  async ({ cart_id, customer_latitude, customer_longitude }) => {
    try {
      const result = await apiRequest<unknown>(
        "/eta",
        "POST",
        {
          cart_id,
          customer_latitude,
          customer_longitude,
        }
      );

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(result, null, 2),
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
                : "Failed to calculate delivery ETA.",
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
