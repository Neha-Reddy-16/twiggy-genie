import { loadJsonDataset } from "../config/dataset.js";
import { normalizeAllergens } from "../config/constants.js";
import { getRestaurantById, type Restaurant } from "./restaurant.service.js";
import type { UserDiet, UserProfile } from "./user.service.js";

export interface Dish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export interface EnrichedDish extends Dish {
  restaurant_name: string;
  restaurant_city: string;
  restaurant_cuisine: string;
  restaurant_is_open: boolean;
  restaurant_rating: number;
}

export interface DishFilters {
  veg_type?: "veg" | "egg" | "nonveg" | undefined;
  diet?: UserDiet | undefined;
  exclude_allergens?: string[] | undefined;
  max_price?: number | undefined;
  min_spice?: number | undefined;
  max_spice?: number | undefined;
  max_prep_minutes?: number | undefined;
  jain_friendly?: boolean | undefined;
  restaurant_id?: string | undefined;
  city?: string | undefined;
  cuisine?: string | undefined;
  open_only?: boolean | undefined;
  query?: string | undefined;
  sort?:
    | "price_asc"
    | "price_desc"
    | "rating_desc"
    | "prep_asc"
    | "spice_desc"
    | undefined;
  limit?: number | undefined;
}

export interface SafetyCheckResult {
  safe: boolean;
  diet_ok: boolean;
  allergens_ok: boolean;
  unknown_allergens: boolean;
  violated_allergens: string[];
  reasons: string[];
}

const dishes: Dish[] = loadJsonDataset<Dish[]>("dishes.json");

export function enrichDish(dish: Dish, restaurant?: Restaurant): EnrichedDish {
  const rest = restaurant ?? getRestaurantById(dish.restaurant_id);
  return {
    ...dish,
    restaurant_name: rest?.name ?? "Unknown Restaurant",
    restaurant_city: rest?.city ?? "Unknown",
    restaurant_cuisine: rest?.cuisine ?? "Unknown",
    restaurant_is_open: rest?.is_open ?? false,
    restaurant_rating: rest?.rating ?? 0,
  };
}

export function getAllDishes(): Dish[] {
  return dishes;
}

export function getDishById(id: string): Dish | undefined {
  return dishes.find((dish) => dish.id.toLowerCase() === id.toLowerCase());
}

export function isDishCompatibleWithDiet(dish: Dish, diet: UserDiet): boolean {
  switch (diet) {
    case "jain":
      return dish.veg_type === "veg" && dish.jain_friendly === true;
    case "veg":
      return dish.veg_type === "veg";
    case "eggetarian":
      return dish.veg_type === "veg" || dish.veg_type === "egg";
    case "nonveg":
      return true;
  }
}

export function checkDishSafety(
  dish: Dish,
  profile: Pick<UserProfile, "diet" | "allergens">
): SafetyCheckResult {
  const reasons: string[] = [];
  const violatedAllergens: string[] = [];
  const unknownAllergens = !Array.isArray(dish.allergens);
  const userAllergens = normalizeAllergens(profile.allergens);

  let allergensOk = true;

  if (userAllergens.length > 0) {
    if (unknownAllergens) {
      allergensOk = false;
      reasons.push(
        `Allergen information is missing for "${dish.name}". Cannot confirm it is safe for your allergies (${userAllergens.join(", ")}).`
      );
    } else {
      const dishAllergens = normalizeAllergens(dish.allergens);
      for (const allergen of userAllergens) {
        if (dishAllergens.includes(allergen)) {
          violatedAllergens.push(allergen);
        }
      }
      if (violatedAllergens.length > 0) {
        allergensOk = false;
        reasons.push(
          `"${dish.name}" contains restricted allergen(s): ${violatedAllergens.join(", ")}.`
        );
      }
    }
  }

  const dietOk = isDishCompatibleWithDiet(dish, profile.diet);
  if (!dietOk) {
    if (profile.diet === "jain") {
      reasons.push(
        `"${dish.name}" is not Jain-friendly (veg_type: ${dish.veg_type}, jain_friendly: ${dish.jain_friendly}).`
      );
    } else {
      reasons.push(
        `"${dish.name}" (${dish.veg_type}) does not match your ${profile.diet} dietary preference.`
      );
    }
  }

  return {
    safe: dietOk && allergensOk,
    diet_ok: dietOk,
    allergens_ok: allergensOk,
    unknown_allergens: unknownAllergens,
    violated_allergens: violatedAllergens,
    reasons,
  };
}

export function searchDishes(filters: DishFilters): EnrichedDish[] {
  const excludedAllergens = filters.exclude_allergens
    ? normalizeAllergens(filters.exclude_allergens)
    : [];

  const matched = dishes.filter((dish) => {
    const restaurant = getRestaurantById(dish.restaurant_id);

    if (
      filters.restaurant_id &&
      dish.restaurant_id.toLowerCase() !== filters.restaurant_id.trim().toLowerCase()
    ) {
      return false;
    }

    if (
      filters.open_only === true &&
      (!restaurant || !restaurant.is_open)
    ) {
      return false;
    }

    if (
      filters.city &&
      (!restaurant ||
        restaurant.city.toLowerCase() !== filters.city.trim().toLowerCase())
    ) {
      return false;
    }

    if (
      filters.cuisine &&
      (!restaurant ||
        !restaurant.cuisine.toLowerCase().includes(filters.cuisine.trim().toLowerCase()))
    ) {
      return false;
    }

    if (filters.veg_type && dish.veg_type !== filters.veg_type) {
      return false;
    }

    if (filters.diet && !isDishCompatibleWithDiet(dish, filters.diet)) {
      return false;
    }

    if (excludedAllergens.length > 0) {
      // Fail-safe: exclude dishes with missing/uncertain allergen info.
      if (!Array.isArray(dish.allergens)) {
        return false;
      }
      const dishAllergens = normalizeAllergens(dish.allergens);
      if (excludedAllergens.some((a) => dishAllergens.includes(a))) {
        return false;
      }
    }

    if (filters.max_price !== undefined && dish.price > filters.max_price) {
      return false;
    }

    if (filters.min_spice !== undefined && dish.spice_level < filters.min_spice) {
      return false;
    }

    if (filters.max_spice !== undefined && dish.spice_level > filters.max_spice) {
      return false;
    }

    if (
      filters.max_prep_minutes !== undefined &&
      dish.prep_minutes > filters.max_prep_minutes
    ) {
      return false;
    }

    if (
      filters.jain_friendly !== undefined &&
      dish.jain_friendly !== filters.jain_friendly
    ) {
      return false;
    }

    if (filters.query) {
      const q = filters.query.trim().toLowerCase();
      const tokens = q.split(/\s+/).filter(Boolean);
      const haystack = `${dish.name} ${restaurant?.cuisine ?? ""} ${restaurant?.name ?? ""}`.toLowerCase();
      if (!tokens.every((token) => haystack.includes(token))) {
        return false;
      }
    }

    return true;
  });

  const enriched = matched.map((dish) => enrichDish(dish));

  const sortBy = filters.sort;
  if (sortBy) {
    enriched.sort((a, b) => {
      switch (sortBy) {
        case "price_asc":
          return a.price - b.price;
        case "price_desc":
          return b.price - a.price;
        case "rating_desc":
          return b.rating - a.rating;
        case "prep_asc":
          return a.prep_minutes - b.prep_minutes;
        case "spice_desc":
          return b.spice_level - a.spice_level || b.rating - a.rating;
      }
    });
  }

  if (filters.limit !== undefined && filters.limit > 0) {
    return enriched.slice(0, filters.limit);
  }

  return enriched;
}
