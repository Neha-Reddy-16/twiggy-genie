
import type { Request, Response } from "express";
import { z } from "zod";

import { calculateETA } from "../services/eta.service.js";

const etaRequestSchema = z.object({
  cart_id: z.string().min(1),
  customer_latitude: z.coerce.number().min(-90).max(90),
  customer_longitude: z.coerce.number().min(-180).max(180),
});

export function calculateETAController(
  req: Request,
  res: Response
): void {
  const validation = etaRequestSchema.safeParse(req.body);

  if (!validation.success) {
    res.status(400).json({
      success: false,
      message: "Invalid ETA request",
      errors: validation.error.issues,
    });
    return;
  }

  const {
    cart_id,
    customer_latitude,
    customer_longitude,
  } = validation.data;

  const eta = calculateETA(cart_id, {
    latitude: customer_latitude,
    longitude: customer_longitude,
  });

  if (!eta) {
    res.status(400).json({
      success: false,
      message:
        "Unable to calculate ETA. Check cart, dishes and restaurant availability.",
    });
    return;
  }

  res.status(200).json({
    success: true,
    message: "ETA calculated successfully",
    data: eta,
  });
}
