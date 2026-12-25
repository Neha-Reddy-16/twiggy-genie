import { randomBytes, randomUUID } from "node:crypto";
import {
  getCityCoordinates,
  normalizeAllergens,
  type CityCoordinates,
} from "../config/constants.js";

export type UserDiet = "veg" | "jain" | "eggetarian" | "nonveg";

export interface UserProfile {
  id: string;
  name?: string | undefined;
  diet: UserDiet;
  allergens: string[];
  city: string;
  budget?: number | undefined;
  coordinates: CityCoordinates;
  created_at: string;
}

export interface AuthenticatedUser {
  token: string;
  profile: UserProfile;
}

const users = new Map<string, UserProfile>();
const tokens = new Map<string, string>();

export function createEvaluationUser(input: {
  name?: string | undefined;
  diet: UserDiet;
  allergens?: string[] | undefined;
  city: string;
  budget?: number | undefined;
  coordinates?: CityCoordinates | undefined;
}): AuthenticatedUser {
  const defaultCoords = getCityCoordinates(input.city) ?? {
    latitude: 12.968,
    longitude: 77.5871,
  };

  const user: UserProfile = {
    id: randomUUID(),
    name: input.name,
    diet: input.diet,
    allergens: normalizeAllergens(input.allergens ?? []),
    city: input.city.trim(),
    budget: input.budget,
    coordinates: input.coordinates ?? defaultCoords,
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

export function getUserByToken(token: string): UserProfile | undefined {
  const userId = tokens.get(token);
  if (!userId) {
    return undefined;
  }
  return users.get(userId);
}

export function getUserById(userId: string): UserProfile | undefined {
  return users.get(userId);
}

export function updateUserProfile(
  userId: string,
  updates: {
    name?: string | undefined;
    diet?: UserDiet | undefined;
    allergens?: string[] | undefined;
    city?: string | undefined;
    budget?: number | null | undefined;
    coordinates?: CityCoordinates | undefined;
  }
): UserProfile | undefined {
  const user = users.get(userId);
  if (!user) {
    return undefined;
  }

  if (updates.name !== undefined) {
    user.name = updates.name;
  }
  if (updates.diet !== undefined) {
    user.diet = updates.diet;
  }
  if (updates.allergens !== undefined) {
    user.allergens = normalizeAllergens(updates.allergens);
  }
  if (updates.city !== undefined) {
    user.city = updates.city.trim();
    if (!updates.coordinates) {
      const cityCoords = getCityCoordinates(user.city);
      if (cityCoords) {
        user.coordinates = cityCoords;
      }
    }
  }
  if (updates.budget === null) {
    user.budget = undefined;
  } else if (updates.budget !== undefined) {
    user.budget = updates.budget;
  }
  if (updates.coordinates !== undefined) {
    user.coordinates = updates.coordinates;
  }

  return user;
}
