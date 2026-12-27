import { useEffect, useState } from "react";
import { addItemToUserCart, fetchDishes, fetchRestaurants } from "../api";
import type { Cart, Dish, Restaurant, UserProfile } from "../types";

interface BrowsePanelProps {
  token: string;
  user: UserProfile;
  cart: Cart | null;
  onCartUpdated: (cart: Cart) => void;
  onError: (msg: string) => void;
}

const CUISINES = [
  "All",
  "South Indian",
  "North Indian",
  "Chinese",
  "Biryani",
  "Street Food",
  "Healthy",
  "Desserts",
  "Seafood",
];

function VegDot({ type }: { type: "veg" | "egg" | "nonveg" }) {
  return (
    <span className={`veg-dot veg-dot--${type}`} title={type}>
      <span className="veg-dot__inner" />
    </span>
  );
}

export function BrowsePanel({
  token,
  user,
  cart,
  onCartUpdated,
  onError,
}: BrowsePanelProps) {
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [search, setSearch] = useState("");
  const [cuisine, setCuisine] = useState("All");
  const [openOnly, setOpenOnly] = useState(false);

  const [selectedRest, setSelectedRest] = useState<Restaurant | null>(null);
  const [dishes, setDishes] = useState<Dish[]>([]);
  const [loadingMenu, setLoadingMenu] = useState(false);
  const [safeOnly, setSafeOnly] = useState(false);
  const [addingId, setAddingId] = useState<string>("");
  const [addedFlash, setAddedFlash] = useState<string>("");

  useEffect(() => {
    let active = true;
    fetchRestaurants({
      city: user.city,
      ...(cuisine !== "All" ? { cuisine } : {}),
      ...(openOnly ? { is_open: true } : {}),
      ...(search.trim() ? { query: search.trim() } : {}),
    })
      .then((res) => {
        if (active) setRestaurants(res.data);
      })
      .catch((err) => {
        if (active) {
          onError(err instanceof Error ? err.message : "Failed to load restaurants");
        }
      })
      .finally(() => {
        if (active) setLoadingList(false);
      });
    return () => {
      active = false;
    };
  }, [user.city, cuisine, openOnly, search, onError]);

  const activeRest =
    selectedRest && selectedRest.city.toLowerCase() === user.city.toLowerCase()
      ? selectedRest
      : null;

  useEffect(() => {
    if (!activeRest) return;
    let active = true;
    fetchDishes({
      restaurant_id: activeRest.id,
      ...(safeOnly
        ? { diet: user.diet, exclude_allergens: user.allergens }
        : {}),
    })
      .then((res) => {
        if (active) setDishes(res.data);
      })
      .catch((err) => {
        if (active) {
          onError(err instanceof Error ? err.message : "Failed to load menu");
        }
      })
      .finally(() => {
        if (active) setLoadingMenu(false);
      });
    return () => {
      active = false;
    };
  }, [activeRest, safeOnly, user.diet, user.allergens, onError]);

  const handleAdd = async (dish: Dish) => {
    if (!cart) {
      onError("Cart is still initializing. Try again in a moment.");
      return;
    }
    onError("");
    setAddingId(dish.id);
    try {
      const res = await addItemToUserCart(token, cart.id, dish.id, 1);
      onCartUpdated(res.data);
      setAddedFlash(dish.id);
      setTimeout(() => setAddedFlash((prev) => (prev === dish.id ? "" : prev)), 1400);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not add dish to cart");
    } finally {
      setAddingId("");
    }
  };

  const isUnsafeForUser = (dish: Dish): boolean => {
    if (user.diet === "jain" && (dish.veg_type !== "veg" || !dish.jain_friendly)) {
      return true;
    }
    if (user.diet === "veg" && dish.veg_type !== "veg") return true;
    if (user.diet === "eggetarian" && dish.veg_type === "nonveg") return true;
    if (
      user.allergens.length > 0 &&
      dish.allergens.some((a) => user.allergens.includes(a.toLowerCase()))
    ) {
      return true;
    }
    return false;
  };

  if (activeRest) {
    return (
      <div className="browse-view">
        <button
          type="button"
          className="btn btn--sm btn--ghost browse-back"
          onClick={() => {
            onError("");
            setSelectedRest(null);
            setDishes([]);
          }}
        >
          ← All {user.city} Restaurants
        </button>

        <div className="browse-rest-header">
          <div>
            <div className="cart-restaurant">{activeRest.name}</div>
            <div className="cart-meta">
              {activeRest.cuisine} · ★{activeRest.rating} · {activeRest.open_hours} ·{" "}
              {"₹".repeat(activeRest.price_band)}
            </div>
          </div>
          <span
            className={`open-badge ${
              activeRest.is_open ? "open-badge--open" : "open-badge--closed"
            }`}
          >
            {activeRest.is_open ? "Open" : "Closed"}
          </span>
        </div>

        <label className="browse-toggle">
          <input
            type="checkbox"
            checked={safeOnly}
            onChange={(e) => {
              setLoadingMenu(true);
              setSafeOnly(e.target.checked);
            }}
          />
          <span>
            Only dishes matching my profile ({user.diet}
            {user.allergens.length ? `, no ${user.allergens.join(", ")}` : ""})
          </span>
        </label>

        {loadingMenu ? (
          <p className="muted-note">Loading menu…</p>
        ) : dishes.length === 0 ? (
          <p className="muted-note">
            No dishes match your filter at this restaurant.
          </p>
        ) : (
          <div className="browse-list">
            {dishes.map((dish) => {
              const unsafe = isUnsafeForUser(dish);
              return (
                <div
                  key={dish.id}
                  className={`menu-item ${unsafe ? "menu-item--unsafe" : ""}`}
                >
                  <div className="cart-item__top">
                    <div className="cart-item__title">
                      <VegDot type={dish.veg_type} />
                      <span>{dish.name}</span>
                    </div>
                    <span className="cart-item__price">₹{dish.price}</span>
                  </div>
                  <div className="cart-item__tags">
                    <span className="tag">{dish.prep_minutes}m prep</span>
                    <span className="tag">Spice {dish.spice_level}/5</span>
                    <span className="tag">★{dish.rating}</span>
                    {dish.jain_friendly && <span className="tag tag--green">Jain</span>}
                    {dish.allergens.length > 0 ? (
                      <span className="tag tag--warn">
                        {dish.allergens.join(", ")}
                      </span>
                    ) : (
                      <span className="tag tag--green">No listed allergens</span>
                    )}
                  </div>
                  <div className="menu-item__foot">
                    {unsafe ? (
                      <span className="unsafe-note">Blocked by your diet/allergens</span>
                    ) : (
                      <span />
                    )}
                    <button
                      type="button"
                      className={`btn btn--sm ${
                        addedFlash === dish.id ? "btn--outline" : "btn--primary"
                      }`}
                      disabled={!activeRest.is_open || addingId === dish.id}
                      onClick={() => void handleAdd(dish)}
                    >
                      {!activeRest.is_open
                        ? "Closed"
                        : addingId === dish.id
                        ? "Adding…"
                        : addedFlash === dish.id
                        ? "Added ✓"
                        : "+ Add"}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="browse-view">
      <div className="browse-filters">
        <input
          type="text"
          className="browse-search"
          placeholder={`Search restaurants in ${user.city}…`}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <div className="browse-filter-row">
          <select
            className="browse-select"
            value={cuisine}
            onChange={(e) => setCuisine(e.target.value)}
          >
            {CUISINES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <label className="browse-toggle browse-toggle--compact">
            <input
              type="checkbox"
              checked={openOnly}
              onChange={(e) => setOpenOnly(e.target.checked)}
            />
            <span>Open only</span>
          </label>
        </div>
      </div>

      {loadingList ? (
        <p className="muted-note">Loading restaurants…</p>
      ) : restaurants.length === 0 ? (
        <p className="muted-note">No restaurants found in {user.city}.</p>
      ) : (
        <div className="browse-list">
          {restaurants.map((rest) => (
            <button
              key={rest.id}
              type="button"
              className="rest-card"
              onClick={() => {
                onError("");
                setLoadingMenu(true);
                setSelectedRest(rest);
              }}
            >
              <div className="rest-card__top">
                <span className="rest-card__name">{rest.name}</span>
                <span
                  className={`open-badge ${
                    rest.is_open ? "open-badge--open" : "open-badge--closed"
                  }`}
                >
                  {rest.is_open ? "Open" : "Closed"}
                </span>
              </div>
              <div className="rest-card__meta">
                {rest.cuisine} · ★{rest.rating} · {rest.open_hours} ·{" "}
                {"₹".repeat(rest.price_band)}
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
