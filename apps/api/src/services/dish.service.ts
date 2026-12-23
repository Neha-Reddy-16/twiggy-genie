
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export interface Dish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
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
