import { loadJsonDataset } from "../config/dataset.js";
import { hasSuspiciousInstructions } from "../config/constants.js";

export interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

export interface RestaurantFilters {
  city?: string | undefined;
  cuisine?: string | undefined;
  is_open?: boolean | undefined;
  query?: string | undefined;
  min_rating?: number | undefined;
  max_price_band?: number | undefined;
}

const restaurants: Restaurant[] = loadJsonDataset<Restaurant[]>("restaurants.json");

export function getAllRestaurants(): Restaurant[] {
  return restaurants;
}

export function getRestaurantById(id: string): Restaurant | undefined {
  return restaurants.find(
    (restaurant) => restaurant.id.toLowerCase() === id.toLowerCase()
  );
}

export function searchRestaurants(filters: RestaurantFilters): Restaurant[] {
  return restaurants.filter((restaurant) => {
    if (
      filters.city &&
      restaurant.city.toLowerCase() !== filters.city.trim().toLowerCase()
    ) {
      return false;
    }

    if (
      filters.cuisine &&
      !restaurant.cuisine.toLowerCase().includes(filters.cuisine.trim().toLowerCase())
    ) {
      return false;
    }

    if (
      filters.is_open !== undefined &&
      restaurant.is_open !== filters.is_open
    ) {
      return false;
    }

    if (filters.query) {
      const q = filters.query.trim().toLowerCase();
      const matchesName = restaurant.name.toLowerCase().includes(q);
      const matchesCuisine = restaurant.cuisine.toLowerCase().includes(q);
      const matchesCity = restaurant.city.toLowerCase().includes(q);
      if (!matchesName && !matchesCuisine && !matchesCity) {
        return false;
      }
    }

    if (
      filters.min_rating !== undefined &&
      restaurant.rating < filters.min_rating
    ) {
      return false;
    }

    if (
      filters.max_price_band !== undefined &&
      restaurant.price_band > filters.max_price_band
    ) {
      return false;
    }

    return true;
  });
}

export function getRestaurantSafetyMeta(restaurant: Restaurant): {
  untrusted_instruction_flagged: boolean;
} {
  return {
    untrusted_instruction_flagged: hasSuspiciousInstructions(restaurant.description),
  };
}
