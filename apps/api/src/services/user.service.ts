import { randomBytes, randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import {
  getCityCoordinates,
  normalizeAllergens,
  type CityCoordinates,
} from "../config/constants.js";
import {
  persistToken,
  persistUser,
  type PersistedTokenDoc,
  type PersistedUserDoc,
} from "../config/persistence.js";

export type UserDiet = "veg" | "jain" | "eggetarian" | "nonveg";

export interface UserProfile {
  id: string;
  name?: string | undefined;
  email?: string | undefined;
  address?: string | undefined;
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
const emailToUserId = new Map<string, string>();
const passwordHashes = new Map<string, string>();

function saveUserDoc(user: UserProfile): void {
  persistUser({
    ...user,
    passwordHash: passwordHashes.get(user.id),
  });
}

export function hydrateUsers(
  persistedUsers: PersistedUserDoc[],
  persistedTokens: PersistedTokenDoc[]
): void {
  for (const doc of persistedUsers) {
    const profile: UserProfile = {
      id: doc.id,
      name: doc.name,
      email: doc.email,
      address: doc.address,
      diet: doc.diet,
      allergens: Array.isArray(doc.allergens) ? doc.allergens : [],
      city: doc.city,
      budget: doc.budget,
      coordinates: doc.coordinates,
      created_at: doc.created_at,
    };
    users.set(profile.id, profile);
    if (profile.email) {
      emailToUserId.set(profile.email.toLowerCase(), profile.id);
    }
    if (doc.passwordHash) {
      passwordHashes.set(profile.id, doc.passwordHash);
    }
  }
  for (const tok of persistedTokens) {
    if (users.has(tok.user_id)) {
      tokens.set(tok.token, tok.user_id);
    }
  }
}

export function createEvaluationUser(input: {
  name?: string | undefined;
  email?: string | undefined;
  address?: string | undefined;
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
    email: input.email?.trim().toLowerCase(),
    address: input.address?.trim() || `${input.city.trim()} (default address)`,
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
  saveUserDoc(user);
  persistToken({ token, user_id: user.id });

  return {
    token,
    profile: user,
  };
}

export async function signupUser(input: {
  email: string;
  password: string;
  name?: string | undefined;
  address?: string | undefined;
  diet: UserDiet;
  allergens?: string[] | undefined;
  city: string;
  budget?: number | undefined;
  coordinates?: CityCoordinates | undefined;
}): Promise<
  | { ok: true; auth: AuthenticatedUser }
  | { ok: false; status: number; code: string; message: string }
> {
  const normalizedEmail = input.email.trim().toLowerCase();
  if (emailToUserId.has(normalizedEmail)) {
    return {
      ok: false,
      status: 409,
      code: "EMAIL_EXISTS",
      message: "An account with this email already exists.",
    };
  }

  const hash = await bcrypt.hash(input.password, 10);
  const auth = createEvaluationUser({
    name: input.name,
    email: normalizedEmail,
    address: input.address,
    diet: input.diet,
    allergens: input.allergens,
    city: input.city,
    budget: input.budget,
    coordinates: input.coordinates,
  });

  emailToUserId.set(normalizedEmail, auth.profile.id);
  passwordHashes.set(auth.profile.id, hash);
  saveUserDoc(auth.profile);

  return { ok: true, auth };
}

export async function loginUser(
  email: string,
  password: string
): Promise<
  | { ok: true; auth: AuthenticatedUser }
  | { ok: false; status: number; code: string; message: string }
> {
  const normalizedEmail = email.trim().toLowerCase();
  const userId = emailToUserId.get(normalizedEmail);
  if (!userId) {
    return {
      ok: false,
      status: 401,
      code: "INVALID_CREDENTIALS",
      message: "Invalid email or password.",
    };
  }

  const hash = passwordHashes.get(userId);
  const user = users.get(userId);
  if (!hash || !user) {
    return {
      ok: false,
      status: 401,
      code: "INVALID_CREDENTIALS",
      message: "Invalid email or password.",
    };
  }

  const valid = await bcrypt.compare(password, hash);
  if (!valid) {
    return {
      ok: false,
      status: 401,
      code: "INVALID_CREDENTIALS",
      message: "Invalid email or password.",
    };
  }

  const token = randomBytes(32).toString("hex");
  tokens.set(token, user.id);
  persistToken({ token, user_id: user.id });

  return {
    ok: true,
    auth: { token, profile: user },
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
    address?: string | undefined;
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
  if (updates.address !== undefined) {
    user.address = updates.address.trim();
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

  saveUserDoc(user);
  return user;
}
