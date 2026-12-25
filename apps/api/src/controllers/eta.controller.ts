import type { Response } from "express";
import { z } from "zod";
import { getCityCoordinates } from "../config/constants.js";
import type { AuthenticatedRequest } from "../middleware/auth.middleware.js";
import { getCartForUser } from "../services/cart.service.js";
import { getDishById } from "../services/dish.service.js";
import {
  calculateETA,
  calculateETAForRestaurant,
} from "../services/eta.service.js";

const etaRequestSchema = z.object({
  cart_id: z.string().min(1).optional(),
  restaurant_id: z.string().min(1).optional(),
  dish_id: z.string().min(1).optional(),
  prep_minutes: z.coerce.number().int().positive().optional(),
  customer_latitude: z.coerce.number().min(-90).max(90).optional(),
  customer_longitude: z.coerce.number().min(-180).max(180).optional(),
  city: z.string().min(1).optional(),
});

export function calculateETAController(
  req: AuthenticatedRequest,
  res: Response
): void {
  if (!req.user) {
    res.status(401).json({ success: false, message: "Authentication required" });
    return;
  }

  const validation = etaRequestSchema.safeParse(req.body);
  if (!validation.success) {
    res.status(400).json({
      success: false,
      code: "INVALID_ETA_REQUEST",
      message: "Invalid ETA request",
      errors: validation.error.issues,
    });
    return;
  }

  const {
    cart_id,
    restaurant_id,
    dish_id,
    prep_minutes,
    customer_latitude,
    customer_longitude,
    city,
  } = validation.data;

  let coords =
    customer_latitude !== undefined && customer_longitude !== undefined
      ? { latitude: customer_latitude, longitude: customer_longitude }
      : undefined;
  let estimatedFromCityCenter = false;

  if (!coords) {
    const targetCity = city ?? req.user.city;
    const cityCoords = getCityCoordinates(targetCity);
    if (cityCoords) {
      coords = cityCoords;
      estimatedFromCityCenter = true;
    } else if (req.user.coordinates) {
      coords = req.user.coordinates;
      estimatedFromCityCenter = true;
    }
  }

  if (!coords) {
    res.status(400).json({
      success: false,
      code: "MISSING_COORDINATES",
      message: "Provide customer_latitude & customer_longitude or a valid city.",
    });
    return;
  }

  if (cart_id) {
    const cartCheck = getCartForUser(cart_id, req.user.id);
    if (!cartCheck.ok) {
      res.status(cartCheck.status).json({
        success: false,
        code: cartCheck.code,
        message: cartCheck.message,
      });
      return;
    }

    const eta = calculateETA(
      cart_id,
      coords,
      req.user.id,
      estimatedFromCityCenter
    );

    if (!eta) {
      res.status(409).json({
        success: false,
        code: "ETA_UNAVAILABLE",
        message:
          "Unable to calculate ETA. Check that the cart is not empty and the restaurant is open.",
      });
      return;
    }

    res.status(200).json({
      success: true,
      message: "ETA calculated successfully",
      data: eta,
    });
    return;
  }

  if (dish_id) {
    const dish = getDishById(dish_id);
    if (!dish) {
      res.status(404).json({
        success: false,
        code: "DISH_NOT_FOUND",
        message: `Dish '${dish_id}' not found.`,
      });
      return;
    }
    const eta = calculateETAForRestaurant(
      dish.restaurant_id,
      dish.prep_minutes,
      coords,
      estimatedFromCityCenter
    );
    if (!eta) {
      res.status(409).json({
        success: false,
        code: "RESTAURANT_CLOSED",
        message: "Restaurant is closed or unavailable for ETA calculation.",
      });
      return;
    }
    res.status(200).json({
      success: true,
      message: "ETA calculated successfully",
      data: eta,
    });
    return;
  }

  if (restaurant_id) {
    const eta = calculateETAForRestaurant(
      restaurant_id,
      prep_minutes ?? 15,
      coords,
      estimatedFromCityCenter
    );
    if (!eta) {
      res.status(409).json({
        success: false,
        code: "RESTAURANT_CLOSED",
        message: "Restaurant not found or currently closed.",
      });
      return;
    }
    res.status(200).json({
      success: true,
      message: "ETA calculated successfully",
      data: eta,
    });
    return;
  }

  res.status(400).json({
    success: false,
    code: "MISSING_TARGET",
    message: "Provide cart_id, dish_id, or restaurant_id to calculate ETA.",
  });
}
