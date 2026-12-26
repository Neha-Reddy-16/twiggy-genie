import type { Request, Response } from "express";
import { z } from "zod";
import type { AuthenticatedRequest } from "../middleware/auth.middleware.js";
import {
  createEvaluationUser,
  loginUser,
  signupUser,
  updateUserProfile,
} from "../services/user.service.js";

const evaluationProfileSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  email: z.string().email().optional(),
  address: z.string().trim().min(1).max(200).optional(),
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]),
  allergens: z.array(z.string()).default([]),
  city: z.string().trim().min(1),
  budget: z.number().positive().optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
});

const signupSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6).max(128),
  name: z.string().trim().min(1).max(80).optional(),
  address: z.string().trim().min(1).max(200).optional(),
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).default("veg"),
  allergens: z.array(z.string()).default([]),
  city: z.string().trim().min(1).default("Bengaluru"),
  budget: z.number().positive().optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const updateProfileSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  address: z.string().trim().min(1).max(200).optional(),
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).optional(),
  allergens: z.array(z.string()).optional(),
  city: z.string().trim().min(1).optional(),
  budget: z.number().positive().nullable().optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
});

export function createEvaluationTokenController(
  req: Request,
  res: Response
): void {
  const validation = evaluationProfileSchema.safeParse(req.body);

  if (!validation.success) {
    res.status(400).json({
      success: false,
      code: "INVALID_PROFILE",
      message: "Invalid evaluation profile",
      errors: validation.error.issues,
    });
    return;
  }

  const { latitude, longitude, ...profileInput } = validation.data;
  const coordinates =
    latitude !== undefined && longitude !== undefined
      ? { latitude, longitude }
      : undefined;

  const user = createEvaluationUser({
    ...profileInput,
    coordinates,
  });

  res.status(201).json({
    success: true,
    token: user.token,
    user: user.profile,
  });
}

export async function signupController(
  req: Request,
  res: Response
): Promise<void> {
  const validation = signupSchema.safeParse(req.body);
  if (!validation.success) {
    res.status(400).json({
      success: false,
      code: "INVALID_SIGNUP",
      message: "Invalid signup payload",
      errors: validation.error.issues,
    });
    return;
  }

  const { latitude, longitude, ...rest } = validation.data;
  const coordinates =
    latitude !== undefined && longitude !== undefined
      ? { latitude, longitude }
      : undefined;

  const result = await signupUser({ ...rest, coordinates });
  if (!result.ok) {
    res.status(result.status).json({
      success: false,
      code: result.code,
      message: result.message,
    });
    return;
  }

  res.status(201).json({
    success: true,
    token: result.auth.token,
    user: result.auth.profile,
  });
}

export async function loginController(
  req: Request,
  res: Response
): Promise<void> {
  const validation = loginSchema.safeParse(req.body);
  if (!validation.success) {
    res.status(400).json({
      success: false,
      code: "INVALID_LOGIN",
      message: "Email and password are required.",
      errors: validation.error.issues,
    });
    return;
  }

  const result = await loginUser(validation.data.email, validation.data.password);
  if (!result.ok) {
    res.status(result.status).json({
      success: false,
      code: result.code,
      message: result.message,
    });
    return;
  }

  res.status(200).json({
    success: true,
    token: result.auth.token,
    user: result.auth.profile,
  });
}

export function getMeController(
  req: AuthenticatedRequest,
  res: Response
): void {
  if (!req.user) {
    res.status(401).json({
      success: false,
      code: "AUTH_REQUIRED",
      message: "Authentication required.",
    });
    return;
  }

  res.status(200).json({
    success: true,
    data: req.user,
  });
}

export function updateMeController(
  req: AuthenticatedRequest,
  res: Response
): void {
  if (!req.user) {
    res.status(401).json({
      success: false,
      code: "AUTH_REQUIRED",
      message: "Authentication required.",
    });
    return;
  }

  const validation = updateProfileSchema.safeParse(req.body);
  if (!validation.success) {
    res.status(400).json({
      success: false,
      code: "INVALID_PROFILE",
      message: "Invalid profile updates",
      errors: validation.error.issues,
    });
    return;
  }

  const { latitude, longitude, ...rest } = validation.data;
  const coordinates =
    latitude !== undefined && longitude !== undefined
      ? { latitude, longitude }
      : undefined;

  const updated = updateUserProfile(req.user.id, {
    ...rest,
    coordinates,
  });

  res.status(200).json({
    success: true,
    data: updated,
  });
}
