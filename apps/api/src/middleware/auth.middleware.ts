import type { Request, Response, NextFunction } from "express";
import { getUserByToken, type UserProfile } from "../services/user.service.js";

export interface AuthenticatedRequest extends Request {
  user?: UserProfile;
  authToken?: string;
}

function extractBearerToken(req: Request): string | undefined {
  const authHeader = req.headers.authorization;
  if (!authHeader || typeof authHeader !== "string") {
    return undefined;
  }

  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match || !match[1]) {
    return undefined;
  }

  return match[1].trim();
}

export function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void {
  const token = extractBearerToken(req);

  if (!token) {
    res.setHeader("WWW-Authenticate", 'Bearer realm="twiggy-genie"');
    res.status(401).json({
      success: false,
      code: "AUTH_REQUIRED",
      message:
        "Authentication required. Provide a valid Authorization: Bearer <token> header.",
    });
    return;
  }

  const user = getUserByToken(token);

  if (!user) {
    res.setHeader("WWW-Authenticate", 'Bearer realm="twiggy-genie", error="invalid_token"');
    res.status(401).json({
      success: false,
      code: "INVALID_TOKEN",
      message: "Invalid or expired authentication token.",
    });
    return;
  }

  req.user = user;
  req.authToken = token;
  next();
}

export function optionalAuth(
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction
): void {
  const token = extractBearerToken(req);
  if (token) {
    const user = getUserByToken(token);
    if (user) {
      req.user = user;
      req.authToken = token;
    }
  }
  next();
}
