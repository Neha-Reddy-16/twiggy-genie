import type { Request, Response } from "express";
import { z } from "zod";
import { getCityCoordinates } from "../config/constants.js";
import type { AuthenticatedRequest } from "../middleware/auth.middleware.js";
import { checkDishSafety, getAllDishes } from "../services/dish.service.js";
import { calculateDistance, calculateTravelTime } from "../services/eta.service.js";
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
  veg: z.enum(["true", "false"]).transform((value) => value === "true").optional(),
  max_price: z.coerce.number().positive().optional(),
  max_eta_minutes: z.coerce.number().positive().optional(),
});

export function getRestaurants(req: AuthenticatedRequest, res: Response): void {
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

  const { query, q, veg, max_price, max_eta_minutes, ...rest } = parsed.data;
  const searchQuery = query ?? q;
  const filters = {
    ...rest,
    ...(searchQuery !== undefined ? { query: searchQuery } : {}),
  };

  const hasFilters = Object.values(filters).some((v) => v !== undefined);
  let restaurants = hasFilters
    ? searchRestaurants(filters)
    : getAllRestaurants();

  if (veg || max_price !== undefined || max_eta_minutes !== undefined) {
    const byId = new Map(restaurants.map((restaurant) => [restaurant.id, restaurant]));
    const matches = new Set<string>();
    for (const dish of getAllDishes()) {
      const restaurant = byId.get(dish.restaurant_id);
      if (!restaurant?.is_open || matches.has(restaurant.id)) continue;
      if (veg && dish.veg_type !== "veg") continue;
      if (max_price !== undefined && dish.price > max_price) continue;
      if (req.user && !checkDishSafety(dish, req.user).safe) continue;
      if (max_eta_minutes !== undefined) {
        const location = req.user?.city.toLowerCase() === restaurant.city.toLowerCase()
          ? req.user?.coordinates : getCityCoordinates(restaurant.city);
        if (!location) continue;
        const travel = calculateTravelTime(calculateDistance(
          restaurant.lat, restaurant.lng, location.latitude, location.longitude
        ));
        if (dish.prep_minutes + travel > max_eta_minutes) continue;
      }
      matches.add(restaurant.id);
    }
    restaurants = restaurants.filter((restaurant) => matches.has(restaurant.id));
  }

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
