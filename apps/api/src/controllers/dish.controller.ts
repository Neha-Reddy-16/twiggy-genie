
import type { Request, Response } from "express";
import { z } from "zod";
import {
  getAllDishes,
  getDishById,
  searchDishes,
} from "../services/dish.service.js";

const dishFilterSchema = z.object({
  veg_type: z.enum(["veg", "egg", "nonveg"]).optional(),
  max_price: z.coerce.number().nonnegative().optional(),
  max_spice: z.coerce.number().int().min(1).max(5).optional(),
  jain_friendly: z.enum(["true", "false"]).transform(
    (value) => value === "true"
  ).optional(),
  restaurant_id: z.string().min(1).optional(),
});

export function getDishes(req: Request, res: Response): void {
  const parsedFilters = dishFilterSchema.safeParse(req.query);

  if (!parsedFilters.success) {
    res.status(400).json({
      success: false,
      message: "Invalid dish filters",
      errors: parsedFilters.error.issues,
    });
    return;
  }

  const filters = parsedFilters.data;
  const hasFilters = Object.keys(filters).length > 0;

  const dishes = hasFilters
    ? searchDishes(filters)
    : getAllDishes();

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
      message: "Dish not found",
    });
    return;
  }

  res.status(200).json({
    success: true,
    data: dish,
  });
}
