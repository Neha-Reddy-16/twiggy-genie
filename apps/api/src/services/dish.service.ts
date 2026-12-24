
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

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

export interface DishFilters {
  veg_type?: "veg" | "egg" | "nonveg" | undefined;
  max_price?: number | undefined;
  max_spice?: number | undefined;
  jain_friendly?: boolean | undefined;
  restaurant_id?: string | undefined;
}

const dishFilePath = resolve(
  process.cwd(),
  "../../data/dishes.json"
);

const dishes: Dish[] = JSON.parse(
  readFileSync(dishFilePath, "utf-8")
);

export function getAllDishes(): Dish[] {
  return dishes;
}

export function getDishById(id: string): Dish | undefined {
  return dishes.find((dish) => dish.id === id);
}

export function searchDishes(filters: DishFilters): Dish[] {
  return dishes.filter((dish) => {
    if (filters.veg_type && dish.veg_type !== filters.veg_type) {
      return false;
    }

    if (
      filters.max_price !== undefined &&
      dish.price > filters.max_price
    ) {
      return false;
    }

    if (
      filters.max_spice !== undefined &&
      dish.spice_level > filters.max_spice
    ) {
      return false;
    }

    if (
      filters.jain_friendly !== undefined &&
      dish.jain_friendly !== filters.jain_friendly
    ) {
      return false;
    }

    if (
      filters.restaurant_id &&
      dish.restaurant_id !== filters.restaurant_id
    ) {
      return false;
    }

    return true;
  });
}
