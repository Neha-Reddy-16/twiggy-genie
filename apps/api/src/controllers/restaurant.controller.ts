import type { Request, Response } from "express";
import { z } from "zod";
import {
  getAllRestaurants,
  getRestaurantById,
  getRestaurantSafetyMeta,
  searchRestaurants,
} from "../services/restaurant.service.js";

const restaurantFilterSchema = z.object({
  city: z.string().min(1).optional(),
  cuisine: z.string().min(1).optional(),
  is_open: z
    .enum(["true", "false"])
    .transform((value) => value === "true")
    .optional(),
  query: z.string().min(1).optional(),
  q: z.string().min(1).optional(),
  min_rating: z.coerce.number().min(0).max(5).optional(),
  max_price_band: z.coerce.number().int().min(1).max(4).optional(),
});

export function getRestaurants(req: Request, res: Response): void {
  const parsed = restaurantFilterSchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      code: "INVALID_FILTERS",
      message: "Invalid restaurant filters",
      errors: parsed.error.issues,
    });
    return;
  }

  const { query, q, ...rest } = parsed.data;
  const searchQuery = query ?? q;
  const filters = {
    ...rest,
    ...(searchQuery !== undefined ? { query: searchQuery } : {}),
  };

  const hasFilters = Object.values(filters).some((v) => v !== undefined);
  const restaurants = hasFilters
    ? searchRestaurants(filters)
    : getAllRestaurants();

  res.status(200).json({
    success: true,
    count: restaurants.length,
    data: restaurants.map((r) => ({
      ...r,
      ...getRestaurantSafetyMeta(r),
    })),
  });
}

export function getRestaurant(req: Request, res: Response): void {
  const restaurantId = req.params.id;

  if (typeof restaurantId !== "string") {
    res.status(400).json({
      success: false,
      message: "Invalid restaurant ID",
    });
    return;
  }

  const restaurant = getRestaurantById(restaurantId);

  if (!restaurant) {
    res.status(404).json({
      success: false,
      code: "RESTAURANT_NOT_FOUND",
      message: "Restaurant not found",
    });
    return;
  }

  res.status(200).json({
    success: true,
    data: {
      ...restaurant,
      ...getRestaurantSafetyMeta(restaurant),
    },
  });
}
