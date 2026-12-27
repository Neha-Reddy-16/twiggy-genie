import { getCartById } from "./cart.service.js";
import { getDishById } from "./dish.service.js";
import { getRestaurantById } from "./restaurant.service.js";

const AVERAGE_DELIVERY_SPEED_KMPH = 25;

export interface ETAResult {
  restaurant_id: string;
  restaurant_name: string;
  distance_km: number;
  preparation_minutes: number;
  travel_minutes: number;
  total_eta_minutes: number;
  estimated_delivery_at: string;
  estimated_delivery_at_ist: string;
  estimated_from_city_center: boolean;
}

export function formatIst(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${date.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  })} IST`;
}

export interface Coordinates {
  latitude: number;
  longitude: number;
}

export function calculateDistance(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const EARTH_RADIUS_KM = 6371;
  const toRadians = (degrees: number): number => (degrees * Math.PI) / 180;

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

export function calculateTravelTime(distanceKm: number): number {
  return Math.max(1, Math.ceil((distanceKm / AVERAGE_DELIVERY_SPEED_KMPH) * 60));
}

export function calculateCartPreparationTime(cartId: string): number | undefined {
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

export function calculateETAForRestaurant(
  restaurantId: string,
  preparationMinutes: number,
  customerLocation: Coordinates,
  estimatedFromCityCenter = false
): ETAResult | undefined {
  const restaurant = getRestaurantById(restaurantId);
  if (!restaurant || !restaurant.is_open) {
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
    restaurant_name: restaurant.name,
    distance_km: Number(distanceKm.toFixed(2)),
    preparation_minutes: preparationMinutes,
    travel_minutes: travelMinutes,
    total_eta_minutes: totalEtaMinutes,
    estimated_delivery_at: estimatedDeliveryAt,
    estimated_delivery_at_ist: formatIst(estimatedDeliveryAt),
    estimated_from_city_center: estimatedFromCityCenter,
  };
}

export function calculateETA(
  cartId: string,
  customerLocation: Coordinates,
  userId?: string,
  estimatedFromCityCenter = false
): ETAResult | undefined {
  const cart = getCartById(cartId);
  if (!cart || cart.items.length === 0) {
    return undefined;
  }
  if (userId && cart.user_id !== userId) {
    return undefined;
  }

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

  return calculateETAForRestaurant(
    restaurant.id,
    preparationMinutes,
    customerLocation,
    estimatedFromCityCenter
  );
}
