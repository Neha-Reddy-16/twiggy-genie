import { Request, Response } from "express";
import { z } from "zod";

import { createEvaluationUser } from "../services/user.service.js";

const evaluationProfileSchema = z.object({
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]),
  allergens: z.array(z.string()).default([]),
  city: z.string().trim().min(1),
  budget: z.number().positive(),
});

export function createEvaluationTokenController(
  req: Request,
  res: Response
) {
  const validation = evaluationProfileSchema.safeParse(req.body);

  if (!validation.success) {
    return res.status(400).json({
      success: false,
      message: "Invalid evaluation profile",
      errors: validation.error.issues,
    });
  }

  const user = createEvaluationUser(validation.data);

  return res.status(201).json({
    token: user.token,
  });
}