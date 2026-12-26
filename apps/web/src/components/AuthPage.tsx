import { useState } from "react";
import { createUserToken, loginAccount, signupAccount } from "../api";
import type { UserDiet, UserProfile } from "../types";

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Pune", "Chennai"];
const ALLERGENS = ["peanut", "dairy", "gluten", "soy", "tree_nut", "shellfish", "egg"];

interface AuthPageProps {
  onAuthenticated: (token: string, user: UserProfile) => void;
}

export function AuthPage({ onAuthenticated }: AuthPageProps) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [city, setCity] = useState("Bengaluru");
  const [diet, setDiet] = useState<UserDiet>("veg");
  const [budget, setBudget] = useState("400");
  const [allergens, setAllergens] = useState<string[]>(["peanut"]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const toggleAllergen = (a: string) => {
    setAllergens((prev) =>
      prev.includes(a) ? prev.filter((item) => item !== a) : [...prev, a]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      if (mode === "login") {
        const res = await loginAccount({ email, password });
        onAuthenticated(res.token, res.user);
      } else {
        const res = await signupAccount({
          email,
          password,
          name: name.trim() || undefined,
          address: address.trim() || `${city} (default address)`,
          city,
          diet,
          allergens,
          budget: Number(budget) || undefined,
        });
        onAuthenticated(res.token, res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed");
    } finally {
      setLoading(false);
    }
  };

  const handleDemoGuest = async () => {
    setError("");
    setLoading(true);
    try {
      const res = await createUserToken({
        name: "Demo Guest",
        address: "Indiranagar, Bengaluru",
        diet: "veg",
        allergens: ["peanut"],
        city: "Bengaluru",
        budget: 300,
      });
      onAuthenticated(res.token, res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start demo session");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-screen">
      <div className="auth-card">
        <div className="auth-brand">
          <div className="brand-mark">T</div>
          <div>
            <h1>Twiggy Genie</h1>
            <p>Sign in to access your private cart, saved chat context, and orders.</p>
          </div>
        </div>

        <div className="tabs auth-tabs">
          <button
            type="button"
            className={`tab ${mode === "login" ? "tab--active" : ""}`}
            onClick={() => {
              setMode("login");
              setError("");
            }}
          >
            Log In
          </button>
          <button
            type="button"
            className={`tab ${mode === "signup" ? "tab--active" : ""}`}
            onClick={() => {
              setMode("signup");
              setError("");
            }}
          >
            Create Account
          </button>
        </div>

        {error && <div className="panel-error auth-error">{error}</div>}

        <form className="auth-form" onSubmit={(e) => void handleSubmit(e)}>
          {mode === "signup" && (
            <label className="field">
              <span className="field-label">Name (optional)</span>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Neha Reddy"
              />
            </label>
          )}

          <label className="field">
            <span className="field-label">Email</span>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
            />
          </label>

          <label className="field">
            <span className="field-label">Password</span>
            <input
              type="password"
              required
              minLength={mode === "signup" ? 6 : 1}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={mode === "signup" ? "Minimum 6 characters" : "Your password"}
            />
          </label>

          {mode === "signup" && (
            <>
              <label className="field">
                <span className="field-label">Delivery Address</span>
                <input
                  type="text"
                  required
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="12th Main, Indiranagar, Bengaluru"
                />
              </label>

              <div className="modal__grid">
                <label className="field">
                  <span className="field-label">City</span>
                  <select value={city} onChange={(e) => setCity(e.target.value)}>
                    {CITIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="field">
                  <span className="field-label">Diet</span>
                  <select
                    value={diet}
                    onChange={(e) => setDiet(e.target.value as UserDiet)}
                  >
                    <option value="veg">veg</option>
                    <option value="jain">jain</option>
                    <option value="eggetarian">eggetarian</option>
                    <option value="nonveg">nonveg</option>
                  </select>
                </label>

                <label className="field">
                  <span className="field-label">Budget (₹)</span>
                  <input
                    type="number"
                    min="50"
                    value={budget}
                    onChange={(e) => setBudget(e.target.value)}
                  />
                </label>
              </div>

              <div className="field">
                <span className="field-label">Allergens (strictly blocked)</span>
                <div className="allergen-pills">
                  {ALLERGENS.map((a) => (
                    <button
                      key={a}
                      type="button"
                      className={`allergen-pill ${
                        allergens.includes(a) ? "allergen-pill--active" : ""
                      }`}
                      onClick={() => toggleAllergen(a)}
                    >
                      {a}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          <button
            type="submit"
            className="btn btn--primary btn--full"
            disabled={loading}
          >
            {loading
              ? "Please wait…"
              : mode === "login"
              ? "Log In to Twiggy Genie"
              : "Create Account & Continue"}
          </button>
        </form>

        <div className="auth-divider">
          <span>or for quick evaluation</span>
        </div>

        <button
          type="button"
          className="btn btn--outline btn--full"
          onClick={() => void handleDemoGuest()}
          disabled={loading}
        >
          Continue as Demo Guest (Bengaluru · Veg · No Peanuts)
        </button>
      </div>
    </div>
  );
}
