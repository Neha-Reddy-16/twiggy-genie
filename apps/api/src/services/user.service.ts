import { randomBytes, randomUUID } from "node:crypto";

export type UserDiet =
  | "veg"
  | "jain"
  | "eggetarian"
  | "nonveg";

export interface UserProfile {
  id: string;
  diet: UserDiet;
  allergens: string[];
  city: string;
  budget: number;
  created_at: string;
}

export interface AuthenticatedUser {
  token: string;
  profile: UserProfile;
}

const users = new Map<string, UserProfile>();

const tokens = new Map<string, string>();

export function createEvaluationUser(
  profile: Omit<UserProfile, "id" | "created_at">
): AuthenticatedUser {
  const user: UserProfile = {
    id: randomUUID(),
    ...profile,
    created_at: new Date().toISOString(),
  };

  const token = randomBytes(32).toString("hex");

  users.set(user.id, user);
  tokens.set(token, user.id);

  return {
    token,
    profile: user,
  };
}

export function getUserByToken(
  token: string
): UserProfile | undefined {
  const userId = tokens.get(token);

  if (!userId) {
    return undefined;
  }

  return users.get(userId);
}