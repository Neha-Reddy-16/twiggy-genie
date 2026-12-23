
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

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

const restaurantFilePath = resolve(
  process.cwd(),
  "../../data/restaurants.json"
);

const restaurants: Restaurant[] = JSON.parse(
  readFileSync(restaurantFilePath, "utf-8")
);

export function getAllRestaurants(): Restaurant[] {
  return restaurants;
}

export function getRestaurantById(id: string): Restaurant | undefined {
  return restaurants.find((restaurant) => restaurant.id === id);
}
