
import { getCartById } from "./cart.service.js";
import { getDishById } from "./dish.service.js";
import { getRestaurantById } from "./restaurant.service.js";

const AVERAGE_DELIVERY_SPEED_KMPH = 25;

export interface ETAResult {
  restaurant_id: string;
  distance_km: number;
  preparation_minutes: number;
  travel_minutes: number;
  total_eta_minutes: number;
  estimated_delivery_at: string;
}

export interface Coordinates {
  latitude: number;
  longitude: number;
}

// Calculate distance using the Haversine formula.
export function calculateDistance(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const EARTH_RADIUS_KM = 6371;

  const toRadians = (degrees: number): number =>
    (degrees * Math.PI) / 180;

  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLon / 2) ** 2;

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return EARTH_RADIUS_KM * c;
}

// Estimate travel time using average delivery speed.
export function calculateTravelTime(distanceKm: number): number {
  return Math.ceil(
    (distanceKm / AVERAGE_DELIVERY_SPEED_KMPH) * 60
  );
}

// Calculate the maximum preparation time among cart dishes.
export function calculateCartPreparationTime(
  cartId: string
): number | undefined {
  const cart = getCartById(cartId);

  if (!cart || cart.items.length === 0) {
    return undefined;
  }

  const preparationTimes: number[] = [];

  for (const item of cart.items) {
    const dish = getDishById(item.dish_id);

    if (!dish) {
      return undefined;
    }

    preparationTimes.push(dish.prep_minutes);
  }

  return Math.max(...preparationTimes);
}

// Calculate complete cart delivery ETA.
export function calculateETA(
  cartId: string,
  customerLocation: Coordinates
): ETAResult | undefined {
  const cart = getCartById(cartId);

  if (!cart || cart.items.length === 0) {
    return undefined;
  }

  // Safely retrieve the first cart item.
  const firstItem = cart.items[0];

  if (!firstItem) {
    return undefined;
  }

  const firstDish = getDishById(firstItem.dish_id);

  if (!firstDish) {
    return undefined;
  }

  const restaurant = getRestaurantById(firstDish.restaurant_id);

  if (!restaurant || !restaurant.is_open) {
    return undefined;
  }

  // Ensure every cart dish belongs to the same restaurant.
  for (const item of cart.items) {
    const dish = getDishById(item.dish_id);

    if (!dish || dish.restaurant_id !== restaurant.id) {
      return undefined;
    }
  }

  const preparationMinutes = calculateCartPreparationTime(cartId);

  if (preparationMinutes === undefined) {
    return undefined;
  }

  const distanceKm = calculateDistance(
    restaurant.lat,
    restaurant.lng,
    customerLocation.latitude,
    customerLocation.longitude
  );

  const travelMinutes = calculateTravelTime(distanceKm);

  const totalEtaMinutes = preparationMinutes + travelMinutes;

  const estimatedDeliveryAt = new Date(
    Date.now() + totalEtaMinutes * 60 * 1000
  ).toISOString();

  return {
    restaurant_id: restaurant.id,
    distance_km: Number(distanceKm.toFixed(2)),
    preparation_minutes: preparationMinutes,
    travel_minutes: travelMinutes,
    total_eta_minutes: totalEtaMinutes,
    estimated_delivery_at: estimatedDeliveryAt,
  };
}
