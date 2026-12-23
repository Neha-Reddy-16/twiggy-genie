
import type { Request, Response } from "express";
import {
  getAllDishes,
  getDishById,
} from "../services/dish.service.js";

export function getDishes(_req: Request, res: Response): void {
  const dishes = getAllDishes();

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
