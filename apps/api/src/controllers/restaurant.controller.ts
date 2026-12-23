
import type { Request, Response } from "express";
import {
  getAllRestaurants,
  getRestaurantById,
} from "../services/restaurant.service.js";

export function getRestaurants(_req: Request, res: Response): void {
  const restaurants = getAllRestaurants();

  res.status(200).json({
    success: true,
    count: restaurants.length,
    data: restaurants,
  });
}

export function getRestaurant(
  req: Request,
  res: Response
): void {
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
      message: "Restaurant not found",
    });
    return;
  }

  res.status(200).json({
    success: true,
    data: restaurant,
  });
}
