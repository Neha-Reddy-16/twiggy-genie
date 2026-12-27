import type { Request, Response } from "express";
import { z } from "zod";
import { getCityCoordinates } from "../config/constants.js";
import type { AuthenticatedRequest } from "../middleware/auth.middleware.js";
import {
  enrichDish,
  getAllDishes,
  getDishById,
  searchDishes,
} from "../services/dish.service.js";
import { calculateETAForRestaurant } from "../services/eta.service.js";

const dishFilterSchema = z.object({
  veg_type: z.enum(["veg", "egg", "nonveg"]).optional(),
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).optional(),
  exclude_allergens: z.string().optional(),
  max_price: z.coerce.number().nonnegative().optional(),
  min_spice: z.coerce.number().int().min(0).max(5).optional(),
  max_spice: z.coerce.number().int().min(0).max(5).optional(),
  max_prep_minutes: z.coerce.number().int().positive().optional(),
  max_eta_minutes: z.coerce.number().positive().optional(),
  jain_friendly: z
    .enum(["true", "false"])
    .transform((value) => value === "true")
    .optional(),
  open_only: z
    .enum(["true", "false"])
    .transform((value) => value === "true")
    .optional(),
  restaurant_id: z.string().min(1).optional(),
  city: z.string().min(1).optional(),
  cuisine: z.string().min(1).optional(),
  query: z.string().min(1).optional(),
  q: z.string().min(1).optional(),
  sort: z
    .enum(["price_asc", "price_desc", "rating_desc", "prep_asc", "spice_desc"])
    .optional(),
  limit: z.coerce.number().int().min(1).max(3000).optional(),
});

export function getDishes(req: AuthenticatedRequest, res: Response): void {
  const parsedFilters = dishFilterSchema.safeParse(req.query);

  if (!parsedFilters.success) {
    res.status(400).json({
      success: false,
      code: "INVALID_FILTERS",
      message: "Invalid dish filters",
      errors: parsedFilters.error.issues,
    });
    return;
  }

  const { exclude_allergens, query, q, max_eta_minutes, limit, ...rest } = parsedFilters.data;
  const parsedAllergens = exclude_allergens
    ? exclude_allergens
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    : undefined;
  const searchQuery = query ?? q;

  const filters = {
    ...rest,
    ...(parsedAllergens && parsedAllergens.length > 0
      ? { exclude_allergens: parsedAllergens }
      : {}),
    ...(searchQuery !== undefined ? { query: searchQuery } : {}),
  };

  const hasFilters = Object.values(filters).some((v) => v !== undefined);
  let dishes = hasFilters
    ? searchDishes(filters)
    : getAllDishes().map((dish) => enrichDish(dish));

  if (max_eta_minutes !== undefined) {
    dishes = dishes.filter((dish) => {
      const location = req.user?.city.toLowerCase() === dish.restaurant_city.toLowerCase()
        ? req.user?.coordinates : getCityCoordinates(dish.restaurant_city);
      if (!location) return false;
      const eta = calculateETAForRestaurant(dish.restaurant_id, dish.prep_minutes, location);
      return eta !== undefined && eta.total_eta_minutes <= max_eta_minutes;
    });
  }
  if (limit !== undefined) dishes = dishes.slice(0, limit);

  res.status(200).json({
    success: true,
    count: dishes.length,
    data: dishes,
  });
}

export function getDish(req: Request, res: Response): void {
  const dishId = req.params.id;

  if (typeof dishId !== "string") {
    res.status(400).json({
      success: false,
      message: "Invalid dish ID",
    });
    return;
  }

  const dish = getDishById(dishId);

  if (!dish) {
    res.status(404).json({
      success: false,
      code: "DISH_NOT_FOUND",
      message: "Dish not found",
    });
    return;
  }

  res.status(200).json({
    success: true,
    data: enrichDish(dish),
  });
}
