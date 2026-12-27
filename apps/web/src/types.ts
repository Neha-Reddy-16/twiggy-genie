export type UserDiet = "veg" | "jain" | "eggetarian" | "nonveg";

export interface UserProfile {
  id: string;
  name?: string;
  email?: string;
  address?: string;
  diet: UserDiet;
  allergens: string[];
  city: string;
  budget?: number;
  coordinates?: { latitude: number; longitude: number };
}

export interface CartItem {
  dish_id: string;
  name: string;
  restaurant_id: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  prep_minutes: number;
  quantity: number;
  unit_price: number;
  line_total: number;
}

export interface Cart {
  id: string;
  user_id: string;
  restaurant_id: string | null;
  restaurant_name: string | null;
  items: CartItem[];
  item_count: number;
  subtotal: number;
  delivery_fee: number;
  total: number;
  created_at: string;
  updated_at: string;
}

export interface EtaResult {
  restaurant_id: string;
  restaurant_name: string;
  distance_km: number;
  preparation_minutes: number;
  travel_minutes: number;
  total_eta_minutes: number;
  estimated_delivery_at: string;
  estimated_from_city_center: boolean;
}

export type OrderStatus =
  | "PENDING_CONFIRMATION"
  | "PLACED"
  | "ACCEPTED"
  | "PREPARING"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED";

export interface Order {
  id: string;
  user_id: string;
  cart_id: string;
  confirmation_id: string;
  confirmation_expires_at: string;
  confirmation_used: boolean;
  restaurant_id: string;
  restaurant_name: string;
  items: {
    dish_id: string;
    name: string;
    veg_type: "veg" | "egg" | "nonveg";
    jain_friendly: boolean;
    allergens: string[];
    quantity: number;
    unit_price: number;
    line_total: number;
  }[];
  subtotal: number;
  delivery_fee: number;
  total: number;
  requires_high_value_confirmation: boolean;
  high_value_first_confirmed?: boolean;
  allergens_present: string[];
  diet_verified: boolean;
  delivery_address: string | null;
  eta_minutes: number | null;
  estimated_delivery_at: string | null;
  status: OrderStatus;
  status_history: { status: OrderStatus; timestamp: string; note: string }[];
  placed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ToolCallLog {
  id: string;
  name: string;
  args: unknown;
  status: "running" | "success" | "error";
  duration_ms?: number;
  output?: unknown;
  timestamp: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  toolCalls: ToolCallLog[];
  streaming?: boolean;
  error?: string;
}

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
  untrusted_instruction_flagged?: boolean;
}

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
  restaurant_name?: string;
  restaurant_city?: string;
  restaurant_is_open?: boolean;
}

export interface AgentHealth {
  success: boolean;
  mode: "openai" | "openai_compat" | "mcp_direct";
  provider?: "gemini" | "groq" | "openrouter" | "custom" | "openai" | "mcp_direct";
  model?: string | null;
  openai_configured: boolean;
  commerce_api_url: string;
  mcp_server_url: string;
  upstream: {
    commerce_api: boolean;
    mcp_server: boolean;
  };
}
