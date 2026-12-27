import mongoose, { Schema, type Model } from "mongoose";

const userSchema = new Schema(
  {
    id: { type: String, required: true, unique: true, index: true },
    name: { type: String },
    email: { type: String, sparse: true, unique: true, index: true },
    passwordHash: { type: String },
    address: { type: String },
    diet: {
      type: String,
      enum: ["veg", "jain", "eggetarian", "nonveg"],
      required: true,
    },
    allergens: { type: [String], default: [] },
    city: { type: String, required: true },
    budget: { type: Number },
    coordinates: {
      latitude: { type: Number, required: true },
      longitude: { type: Number, required: true },
    },
    created_at: { type: String, required: true },
  },
  { versionKey: false, collection: "users" }
);

const tokenSchema = new Schema(
  {
    token: { type: String, required: true, unique: true, index: true },
    user_id: { type: String, required: true, index: true },
    created_at: { type: Date, default: Date.now },
  },
  { versionKey: false, collection: "tokens" }
);

const cartItemSchema = new Schema(
  {
    dish_id: { type: String, required: true },
    name: { type: String, required: true },
    restaurant_id: { type: String, required: true },
    veg_type: { type: String, enum: ["veg", "egg", "nonveg"], required: true },
    jain_friendly: { type: Boolean, required: true },
    spice_level: { type: Number, required: true },
    allergens: { type: [String], default: [] },
    prep_minutes: { type: Number, required: true },
    quantity: { type: Number, required: true },
    unit_price: { type: Number, required: true },
    line_total: { type: Number, required: true },
  },
  { _id: false }
);

const cartSchema = new Schema(
  {
    id: { type: String, required: true, unique: true, index: true },
    user_id: { type: String, required: true, index: true },
    is_active: { type: Boolean, default: true },
    restaurant_id: { type: String, default: null },
    restaurant_name: { type: String, default: null },
    items: { type: [cartItemSchema], default: [] },
    item_count: { type: Number, default: 0 },
    subtotal: { type: Number, default: 0 },
    delivery_fee: { type: Number, default: 0 },
    total: { type: Number, default: 0 },
    created_at: { type: String, required: true },
    updated_at: { type: String, required: true },
  },
  { versionKey: false, collection: "carts" }
);

const orderSchema = new Schema(
  {
    id: { type: String, required: true, unique: true, index: true },
    user_id: { type: String, required: true, index: true },
    cart_id: { type: String, required: true },
    confirmation_id: { type: String, required: true, unique: true, index: true },
    confirmation_expires_at: { type: String, required: true },
    confirmation_used: { type: Boolean, default: false },
    restaurant_id: { type: String, required: true },
    restaurant_name: { type: String, required: true },
    items: { type: [Schema.Types.Mixed], default: [] },
    subtotal: { type: Number, required: true },
    delivery_fee: { type: Number, required: true },
    total: { type: Number, required: true },
    requires_high_value_confirmation: { type: Boolean, default: false },
    high_value_first_confirmed: { type: Boolean, default: false },
    allergens_present: { type: [String], default: [] },
    diet_verified: { type: Boolean, default: true },
    delivery_address: { type: String, default: null },
    customer_coordinates: { type: Schema.Types.Mixed, default: null },
    eta_minutes: { type: Number, default: null },
    estimated_delivery_at: { type: String, default: null },
    status: { type: String, required: true },
    status_history: { type: [Schema.Types.Mixed], default: [] },
    placed_at: { type: String, default: null },
    manual_stage_offset: { type: Number, default: 0 },
    created_at: { type: String, required: true },
    updated_at: { type: String, required: true },
  },
  { versionKey: false, collection: "orders" }
);

const chatMessageSchema = new Schema(
  {
    id: { type: String, required: true, unique: true, index: true },
    user_id: { type: String, required: true, index: true },
    role: { type: String, enum: ["user", "assistant"], required: true },
    content: { type: String, required: true },
    toolCalls: { type: [Schema.Types.Mixed], default: [] },
    created_at: { type: String, required: true },
  },
  { versionKey: false, collection: "chat_messages" }
);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const UserModel: Model<any> =
  mongoose.models.User ?? mongoose.model("User", userSchema);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const TokenModel: Model<any> =
  mongoose.models.Token ?? mongoose.model("Token", tokenSchema);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const CartModel: Model<any> =
  mongoose.models.Cart ?? mongoose.model("Cart", cartSchema);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const OrderModel: Model<any> =
  mongoose.models.Order ?? mongoose.model("Order", orderSchema);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const ChatMessageModel: Model<any> =
  mongoose.models.ChatMessage ?? mongoose.model("ChatMessage", chatMessageSchema);
