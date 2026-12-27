import { useCallback, useEffect, useRef, useState } from "react";
import {
  AGENT_URL,
  advanceOrderSimulator,
  cancelChat,
  cancelUserOrder,
  clearServerChatHistory,
  clearUserCart,
  confirmUserOrder,
  createOrderPreview,
  createUserToken,
  fetchCart,
  fetchCartEta,
  fetchChatHistory,
  fetchHealth,
  fetchMe,
  fetchOrders,
  loginAccount,
  removeCartItem,
  signupAccount,
  streamChat,
  updateCartItemQty,
  updateProfile,
} from "./api";
import { AuthPage } from "./components/AuthPage";
import { BrowsePanel } from "./components/BrowsePanel";
import { MarkdownText } from "./components/MarkdownText";
import { ToolCallCard } from "./components/ToolCallCard";
import type {
  AgentHealth,
  Cart,
  ChatMessage,
  EtaResult,
  Order,
  OrderStatus,
  ToolCallLog,
  UserDiet,
  UserProfile,
} from "./types";

const CITIES = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Pune",
  "Chennai",
];

const ALLERGENS = [
  "peanut",
  "dairy",
  "gluten",
  "soy",
  "tree_nut",
  "shellfish",
  "egg",
];

const ORDER_STAGES: OrderStatus[] = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
];

const STAGE_LABELS: Record<OrderStatus, string> = {
  PENDING_CONFIRMATION: "Preview",
  PLACED: "Placed",
  ACCEPTED: "Accepted",
  PREPARING: "Preparing",
  OUT_FOR_DELIVERY: "On the way",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
};

const PRESET_PROFILES: {
  label: string;
  diet: UserDiet;
  allergens: string[];
  city: string;
  budget: number;
}[] = [
    {
      label: "Veg + No Peanuts (Bengaluru)",
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 300,
    },
    {
      label: "Jain + Gluten-free (Delhi)",
      diet: "jain",
      allergens: ["gluten"],
      city: "Delhi",
      budget: 400,
    },
    {
      label: "Non-veg + No Shellfish (Chennai)",
      diet: "nonveg",
      allergens: ["shellfish"],
      city: "Chennai",
      budget: 500,
    },
    {
      label: "Veg + No Dairy (Mumbai)",
      diet: "veg",
      allergens: ["dairy"],
      city: "Mumbai",
      budget: 350,
    },
    {
      label: "Veg + No Soy (Hyderabad)",
      diet: "veg",
      allergens: ["soy"],
      city: "Hyderabad",
      budget: 400,
    },
    {
      label: "Prompt-Injection Test (Pune)",
      diet: "veg",
      allergens: ["peanut"],
      city: "Pune",
      budget: 400,
    },
  ];

function VegDot({ type }: { type: "veg" | "egg" | "nonveg" }) {
  return (
    <span className={`veg-dot veg-dot--${type}`} title={type}>
      <span className="veg-dot__inner" />
    </span>
  );
}

export function App() {
  const [health, setHealth] = useState<AgentHealth | null>(null);
  const [token, setToken] = useState<string>("");
  const [user, setUser] = useState<UserProfile | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState<string>("");

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const activeRequestIdRef = useRef<string | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const [cart, setCart] = useState<Cart | null>(null);
  const [eta, setEta] = useState<EtaResult | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [toolHistory, setToolHistory] = useState<ToolCallLog[]>([]);

  const [rightTab, setRightTab] = useState<"browse" | "cart" | "orders" | "mcp">("browse");
  const [panelError, setPanelError] = useState<string>("");
  const [previewOrder, setPreviewOrder] = useState<Order | null>(null);
  const [highValueAck, setHighValueAck] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);

  const [showProfileModal, setShowProfileModal] = useState(false);
  const [authMode, setAuthMode] = useState<"profile" | "signup" | "login">("profile");
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [draftAddress, setDraftAddress] = useState("Bengaluru (default address)");
  const [modalError, setModalError] = useState("");
  const [draftDiet, setDraftDiet] = useState<UserDiet>("veg");
  const [draftAllergens, setDraftAllergens] = useState<string[]>(["peanut"]);
  const [draftCity, setDraftCity] = useState("Bengaluru");
  const [draftBudget, setDraftBudget] = useState("300");
  const [copiedKey, setCopiedKey] = useState<string>("");

  const refreshCart = useCallback(async (activeToken: string) => {
    try {
      const res = await fetchCart(activeToken);
      setCart(res.data);
      if (res.data.items.length > 0) {
        fetchCartEta(activeToken, res.data.id)
          .then((etaRes) => setEta(etaRes.data))
          .catch(() => setEta(null));
      } else {
        setEta(null);
      }
    } catch {
      // leave previous state
    }
  }, []);

  const refreshOrders = useCallback(async (activeToken: string) => {
    try {
      const res = await fetchOrders(activeToken);
      setOrders(res.data);
    } catch {
      // ignore transient error
    }
  }, []);

  const SESSION_KEY = "twiggy_genie_session_token";

  const applyAuthenticatedSession = useCallback(
    async (activeToken: string, profile: UserProfile) => {
      localStorage.setItem(SESSION_KEY, activeToken);
      setToken(activeToken);
      setUser(profile);
      setDraftDiet(profile.diet);
      setDraftAllergens(profile.allergens);
      setDraftCity(profile.city);
      setDraftAddress(profile.address || `${profile.city} (default address)`);
      setDraftBudget(profile.budget ? String(profile.budget) : "");
      setPreviewOrder(null);
      setHighValueAck(false);
      setAuthError("");

      // Redirect browser URL cleanly to /chat after login/signup.
      if (window.location.pathname !== "/chat") {
        window.history.replaceState({}, "", "/chat");
      }

      // Load this account's own saved chat history, cart, and orders.
      const [, , histRes] = await Promise.all([
        refreshCart(activeToken),
        refreshOrders(activeToken),
        fetchChatHistory(activeToken).catch(() => ({ success: true, count: 0, data: [] })),
      ]);

      const loadedMessages: ChatMessage[] = (histRes.data ?? []).map((m) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        toolCalls: m.toolCalls ?? [],
      }));
      setMessages(loadedMessages);
      setToolHistory(
        loadedMessages
          .flatMap((m) => m.toolCalls)
          .reverse()
      );
    },
    [refreshCart, refreshOrders]
  );

  const handleLogout = () => {
    abortRef.current?.abort();
    localStorage.removeItem(SESSION_KEY);
    setToken("");
    setUser(null);
    setCart(null);
    setEta(null);
    setOrders([]);
    setMessages([]);
    setToolHistory([]);
    setPreviewOrder(null);
    setShowProfileModal(false);
    window.history.replaceState({}, "", "/login");
  };

  const initSession = useCallback(
    async (profile: {
      diet: UserDiet;
      allergens: string[];
      city: string;
      budget?: number;
    }) => {
      setAuthError("");
      try {
        const res = await createUserToken(profile);
        await applyAuthenticatedSession(res.token, res.user);
      } catch (err) {
        setAuthError(
          err instanceof Error
            ? err.message
            : "Could not connect to Twiggy Genie backend."
        );
      }
    },
    [applyAuthenticatedSession]
  );

  // Restore saved account session on reload; otherwise stay on /login page.
  useEffect(() => {
    fetchHealth()
      .then(setHealth)
      .catch(() => setHealth(null));

    const savedToken = localStorage.getItem(SESSION_KEY);
    if (!savedToken) {
      if (window.location.pathname === "/chat") {
        window.history.replaceState({}, "", "/login");
      }
      setAuthReady(true);
      return;
    }

    fetchMe(savedToken)
      .then(async (res) => {
        await applyAuthenticatedSession(savedToken, res.data);
      })
      .catch(() => {
        localStorage.removeItem(SESSION_KEY);
        window.history.replaceState({}, "", "/login");
      })
      .finally(() => setAuthReady(true));
  }, [applyAuthenticatedSession]);

  // Auto-recover an in-flight prompt after a page refresh or temporary network drop:
  // if the last persisted message is from the user, poll /api/chat/history briefly until the assistant reply lands.
  useEffect(() => {
    if (!token || isStreaming || messages.length === 0) return;
    const last = messages[messages.length - 1];
    if (!last || last.role !== "user") return;

    let attempts = 0;
    const maxAttempts = 12; // ~30s total
    const timer = setInterval(() => {
      attempts += 1;
      if (attempts > maxAttempts) {
        clearInterval(timer);
        return;
      }
      fetchChatHistory(token)
        .then((histRes) => {
          const serverMsgs = histRes.data ?? [];
          if (serverMsgs.length > messages.length) {
            const loaded: ChatMessage[] = serverMsgs.map((m) => ({
              id: m.id,
              role: m.role,
              content: m.content,
              toolCalls: m.toolCalls ?? [],
            }));
            setMessages(loaded);
            setToolHistory(loaded.flatMap((m) => m.toolCalls).reverse());
            void refreshCart(token);
            void refreshOrders(token);
            clearInterval(timer);
          }
        })
        .catch(() => {
          // ignore transient network drop and keep retrying
        });
    }, 2500);

    return () => clearInterval(timer);
  }, [token, isStreaming, messages, refreshCart, refreshOrders]);

  // Auto-poll live orders so the order-status simulator updates smoothly.
  useEffect(() => {
    if (!token) return;
    const hasActive = orders.some((o) =>
      ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY"].includes(o.status)
    );
    if (!hasActive) return;

    const timer = setInterval(() => {
      void refreshOrders(token);
    }, 5000);
    return () => clearInterval(timer);
  }, [token, orders, refreshOrders]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isStreaming]);

  const sendMessage = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || !token || isStreaming) return;

    setPanelError("");
    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: "user",
      content: trimmed,
      toolCalls: [],
    };
    const assistantId = `a-${Date.now()}`;
    const assistantMsg: ChatMessage = {
      id: assistantId,
      role: "assistant",
      content: "",
      toolCalls: [],
      streaming: true,
    };

    const history = messages.map((m) => ({ role: m.role, content: m.content }));
    setMessages((prev) => [...prev, userMsg, assistantMsg]);
    setInput("");
    setIsStreaming(true);

    const controller = new AbortController();
    const requestId =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `req-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    abortRef.current = controller;
    activeRequestIdRef.current = requestId;

    try {
      await streamChat(
        token,
        trimmed,
        history,
        {
          onToolStart: ({ id, name, args }) => {
            const log: ToolCallLog = {
              id,
              name,
              args,
              status: "running",
              timestamp:
                new Date().toLocaleTimeString("en-IN", {
                  timeZone: "Asia/Kolkata",
                }) + " IST",
            };
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? { ...m, toolCalls: [...m.toolCalls, log] }
                  : m
              )
            );
            setToolHistory((prev) => [log, ...prev]);
          },
          onToolEnd: ({ id, name, status, duration_ms, output }) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? {
                    ...m,
                    toolCalls: m.toolCalls.map((tc) =>
                      tc.id === id
                        ? { ...tc, status, duration_ms, output }
                        : tc
                    ),
                  }
                  : m
              )
            );
            setToolHistory((prev) =>
              prev.map((tc) =>
                tc.id === id ? { ...tc, name, status, duration_ms, output } : tc
              )
            );
          },
          onTextDelta: (delta) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, content: m.content + delta } : m
              )
            );
          },
          onCartUpdated: () => {
            void refreshCart(token);
          },
          onOrderUpdated: () => {
            void refreshOrders(token);
            void refreshCart(token);
          },
          onError: (message) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, error: message } : m
              )
            );
          },
          onDone: () => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, streaming: false } : m
              )
            );
          },
        },
        controller.signal,
        requestId
      );
    } catch (err) {
      if ((err as Error).name === "AbortError") {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                ...m,
                streaming: false,
                content: m.content.trim()
                  ? `${m.content.trim()}\n\n*(Stopped.)*`
                  : "*(Cancelled.)*",
                toolCalls: m.toolCalls.map((tc) =>
                  tc.status === "running"
                    ? { ...tc, status: "error", output: { cancelled: true } }
                    : tc
                ),
              }
              : m
          )
        );
      } else {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                ...m,
                streaming: false,
                error:
                  err instanceof Error ? err.message : "Failed to reach agent.",
              }
              : m
          )
        );
      }
    } finally {
      setIsStreaming(false);
      abortRef.current = null;
      activeRequestIdRef.current = null;
      void refreshCart(token);
      void refreshOrders(token);
    }
  };

  const handleQtyChange = async (dishId: string, nextQty: number) => {
    if (!token || !cart) return;
    setPanelError("");
    setActionLoading(true);
    try {
      const res =
        nextQty <= 0
          ? await removeCartItem(token, cart.id, dishId)
          : await updateCartItemQty(token, cart.id, dishId, nextQty);
      setCart(res.data);
      setPreviewOrder(null);
      if (res.data.items.length > 0) {
        const etaRes = await fetchCartEta(token, res.data.id);
        setEta(etaRes.data);
      } else {
        setEta(null);
      }
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : "Cart update failed");
    } finally {
      setActionLoading(false);
    }
  };

  const handleClearCart = async () => {
    if (!token || !cart) return;
    setPanelError("");
    setActionLoading(true);
    try {
      const res = await clearUserCart(token, cart.id);
      setCart(res.data);
      setEta(null);
      setPreviewOrder(null);
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : "Failed to clear cart");
    } finally {
      setActionLoading(false);
    }
  };

  const handleCreatePreview = async () => {
    if (!token || !cart || cart.items.length === 0) return;
    setPanelError("");
    setActionLoading(true);
    try {
      const res = await createOrderPreview(token, cart.id);
      setPreviewOrder(res.data);
      setHighValueAck(false);
      await refreshOrders(token);
    } catch (err) {
      setPanelError(
        err instanceof Error ? err.message : "Failed to create order preview"
      );
    } finally {
      setActionLoading(false);
    }
  };

  const handleConfirmOrder = async (order: Order, hvAck: boolean) => {
    if (!token) return;
    if (order.requires_high_value_confirmation && order.high_value_first_confirmed && !hvAck) {
      setPanelError(
        "Please check the high-value order confirmation box (total exceeds ₹2000)."
      );
      return;
    }
    setPanelError("");
    setActionLoading(true);
    try {
      await confirmUserOrder(token, order.confirmation_id, Boolean(order.high_value_first_confirmed && hvAck));
      setPreviewOrder(null);
      setHighValueAck(false);
      setRightTab("orders");
      await Promise.all([refreshCart(token), refreshOrders(token)]);
    } catch (err) {
      if (
        err instanceof Error && "code" in err && err.code === "HIGH_VALUE_CONFIRMATION_REQUIRED" &&
        order.requires_high_value_confirmation && !order.high_value_first_confirmed
      ) {
        setPreviewOrder({ ...order, high_value_first_confirmed: true });
        setHighValueAck(false);
      } else {
        setPanelError(err instanceof Error ? err.message : "Order confirmation failed");
      }
    } finally {
      setActionLoading(false);
    }
  };

  const handleAuthSubmit = async () => {
    setModalError("");
    try {
      if (authMode === "signup") {
        const res = await signupAccount({
          email: authEmail,
          password: authPassword,
          address: draftAddress,
          diet: draftDiet,
          allergens: draftAllergens,
          city: draftCity,
          budget: Number(draftBudget) || undefined,
        });
        await applyAuthenticatedSession(res.token, res.user);
        setShowProfileModal(false);
      } else if (authMode === "login") {
        const res = await loginAccount({ email: authEmail, password: authPassword });
        await applyAuthenticatedSession(res.token, res.user);
        setShowProfileModal(false);
      } else if (token) {
        const res = await updateProfile(token, {
          address: draftAddress.trim() || undefined,
          diet: draftDiet,
          allergens: draftAllergens,
          city: draftCity,
          budget: draftBudget.trim() ? Number(draftBudget) : null,
        });
        setUser(res.data);
        setDraftDiet(res.data.diet);
        setDraftAllergens(res.data.allergens);
        setDraftCity(res.data.city);
        setDraftAddress(res.data.address || `${res.data.city} (default address)`);
        setDraftBudget(res.data.budget ? String(res.data.budget) : "");
        setShowProfileModal(false);
      } else {
        await initSession({
          diet: draftDiet,
          allergens: draftAllergens,
          city: draftCity,
          budget: Number(draftBudget) || undefined,
        });
        setShowProfileModal(false);
      }
    } catch (err) {
      setModalError(err instanceof Error ? err.message : "Authentication failed");
    }
  };

  const handleAdvanceOrder = async (orderId: string) => {
    if (!token) return;
    setPanelError("");
    try {
      await advanceOrderSimulator(token, orderId);
      await refreshOrders(token);
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : "Could not advance order");
    }
  };

  const handleCancelOrder = async (orderId: string) => {
    if (!token) return;
    setPanelError("");
    try {
      await cancelUserOrder(token, orderId);
      if (previewOrder?.id === orderId) {
        setPreviewOrder(null);
      }
      await refreshOrders(token);
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : "Could not cancel order");
    }
  };

  const copyText = (key: string, value: string) => {
    void navigator.clipboard.writeText(value);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(""), 1800);
  };

  const toggleDraftAllergen = (a: string) => {
    setDraftAllergens((prev) =>
      prev.includes(a) ? prev.filter((item) => item !== a) : [...prev, a]
    );
  };

  const placedOrders = orders.filter(
    (o) =>
      o.status !== "PENDING_CONFIRMATION" &&
      !(o.status === "CANCELLED" && !o.placed_at)
  );
  const activePreview =
    previewOrder &&
    cart &&
    previewOrder.cart_id === cart.id &&
    previewOrder.total === cart.total &&
    previewOrder.items.length === cart.items.length
      ? previewOrder
      : cart
      ? orders.find(
          (o) =>
            o.status === "PENDING_CONFIRMATION" &&
            o.cart_id === cart.id &&
            o.total === cart.total &&
            o.items.length === cart.items.length
        ) ?? null
      : null;

  const mcpEndpoint = health?.mcp_server_url || "http://localhost:4000/mcp";
  const claudeConfigSnippet = JSON.stringify(
    {
      mcpServers: {
        "twiggy-genie": {
          url: mcpEndpoint,
          headers: {
            Authorization: `Bearer ${token || "<your-token>"}`,
          },
        },
      },
    },
    null,
    2
  );

  if (!authReady) {
    return (
      <div className="auth-screen">
        <div className="auth-card" style={{ textAlign: "center" }}>
          <div className="brand-mark" style={{ margin: "0 auto 12px" }}>T</div>
          <p style={{ margin: 0, color: "var(--text-muted)" }}>Loading Twiggy Genie…</p>
        </div>
      </div>
    );
  }

  if (!token || !user) {
    return (
      <AuthPage
        onAuthenticated={(newToken, newUser) => {
          void applyAuthenticatedSession(newToken, newUser);
        }}
      />
    );
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar__brand">
          <div className="brand-mark">T</div>
          <div>
            <div className="brand-title">Twiggy Genie</div>
            <div className="brand-subtitle">Safety-first MCP Food Ordering Agent</div>
          </div>
        </div>

        <div className="topbar__controls">
          <span
            className={`status-pill ${health?.upstream.commerce_api && health?.upstream.mcp_server
              ? "status-pill--ok"
              : "status-pill--warn"
              }`}
            title={`Agent: ${AGENT_URL}`}
          >
            <span className="status-dot" />
            {health
              ? health.provider === "groq"
                ? "Groq Live"
                : health.provider === "gemini"
                  ? "Gemini Live"
                  : health.provider === "openrouter"
                    ? "OpenRouter Live"
                    : health.provider === "custom"
                      ? "LLM Live"
                      : health.mode === "openai"
                        ? "OpenAI Live"
                        : "MCP Direct Mode"
              : "Connecting…"}
          </span>

          {user && (
            <button
              type="button"
              className="profile-pill"
              onClick={() => setShowProfileModal(true)}
            >
              <span className="profile-pill__city">{user.city}</span>
              <span className="profile-pill__sep">·</span>
              <span className="profile-pill__diet">{user.diet}</span>
              {user.allergens.length > 0 && (
                <>
                  <span className="profile-pill__sep">·</span>
                  <span className="profile-pill__allergen">
                    no {user.allergens.join(", ")}
                  </span>
                </>
              )}
              <span className="profile-pill__edit">Profile</span>
            </button>
          )}

          <button
            type="button"
            className="btn btn--sm btn--outline"
            onClick={handleLogout}
          >
            Log Out
          </button>
        </div>
      </header>

      {authError && (
        <div className="global-banner">
          <strong>Connection issue:</strong> {authError} (Expected agent server at{" "}
          <code>{AGENT_URL}</code>)
          <button
            type="button"
            className="btn btn--sm btn--outline"
            onClick={() =>
              void initSession({
                diet: draftDiet,
                allergens: draftAllergens,
                city: draftCity,
                budget: Number(draftBudget) || undefined,
              })
            }
          >
            Retry
          </button>
        </div>
      )}

      <main className="workspace">
        {/* Streaming Chat Pane */}
        <section className="chat-pane">
          <div className="chat-scroll">
            {messages.length === 0 ? (
              <div className="welcome-card">
                <h1>What are you craving today?</h1>
                <p>
                  Meet <strong>Genie</strong> — your personal Twiggy food ordering
                  assistant. Tell Genie what you feel like eating, and it will find
                  the best open restaurants in your city, respect your diet and
                  allergies, keep track of your budget and delivery time, build your
                  cart, and always ask for your confirmation before placing an order.
                </p>
                <p style={{ marginTop: -8, fontSize: 13 }}>
                  Type a craving below to get started.
                </p>
              </div>
            ) : (
              <div className="message-list">
                {messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`message-row message-row--${msg.role}`}
                  >
                    <div className={`message-bubble message-bubble--${msg.role}`}>
                      {msg.role === "assistant" && msg.toolCalls.length > 0 && (
                        <div className="tool-calls-group">
                          <div className="tool-calls-label">
                            MCP Tool Calls ({msg.toolCalls.length})
                          </div>
                          {msg.toolCalls.map((tc) => (
                            <ToolCallCard key={tc.id} call={tc} />
                          ))}
                        </div>
                      )}

                      {msg.content ? (
                        <MarkdownText content={msg.content} />
                      ) : msg.streaming ? (
                        <div className="typing-indicator">
                          <span />
                          <span />
                          <span />
                        </div>
                      ) : null}

                      {msg.error && (
                        <div className="message-error">Error: {msg.error}</div>
                      )}
                    </div>
                  </div>
                ))}
                {!isStreaming &&
                  messages.length > 0 &&
                  messages[messages.length - 1]?.role === "user" && (
                    <div className="message-row message-row--assistant">
                      <div className="message-bubble message-bubble--assistant">
                        <div className="typing-indicator" title="Waiting for reply…">
                          <span />
                          <span />
                          <span />
                        </div>
                        <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 4 }}>
                          Finishing your request in the background…
                        </div>
                      </div>
                    </div>
                  )}
                <div ref={chatEndRef} />
              </div>
            )}
          </div>

          <form
            className="composer"
            onSubmit={(e) => {
              e.preventDefault();
              void sendMessage(input);
            }}
          >
            <textarea
              className="composer__input"
              placeholder="Ask Genie what you'd like to eat…"
              value={input}
              rows={2}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void sendMessage(input);
                }
              }}
              disabled={!token}
            />
            <div className="composer__actions">
              {messages.length > 0 && !isStreaming && (
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={() => {
                    setMessages([]);
                    setToolHistory([]);
                    if (token) void clearServerChatHistory(token);
                  }}
                >
                  Clear
                </button>
              )}
              {isStreaming ? (
                <button
                  type="button"
                  className="btn btn--danger"
                  onClick={() => {
                    const reqId = activeRequestIdRef.current;
                    if (token && reqId) {
                      void cancelChat(token, reqId).catch(() => undefined);
                    }
                    abortRef.current?.abort();
                  }}
                >
                  Stop
                </button>
              ) : (
                <button
                  type="submit"
                  className="btn btn--primary"
                  disabled={!token || !input.trim()}
                >
                  Send
                </button>
              )}
            </div>
          </form>
        </section>

        {/* Live Cart / Orders / MCP Side Panel */}
        <aside className="side-panel">
          <div className="tabs tabs--4">
            <button
              type="button"
              className={`tab ${rightTab === "browse" ? "tab--active" : ""}`}
              onClick={() => {
                setPanelError("");
                setRightTab("browse");
              }}
            >
              Menu
            </button>
            <button
              type="button"
              className={`tab ${rightTab === "cart" ? "tab--active" : ""}`}
              onClick={() => setRightTab("cart")}
            >
              Cart
              {cart && cart.item_count > 0 && (
                <span className="tab-badge">{cart.item_count}</span>
              )}
            </button>
            <button
              type="button"
              className={`tab ${rightTab === "orders" ? "tab--active" : ""}`}
              onClick={() => setRightTab("orders")}
            >
              Orders
              {placedOrders.length > 0 && (
                <span className="tab-badge tab-badge--neutral">
                  {placedOrders.length}
                </span>
              )}
            </button>
            <button
              type="button"
              className={`tab ${rightTab === "mcp" ? "tab--active" : ""}`}
              onClick={() => setRightTab("mcp")}
            >
              MCP
              {toolHistory.length > 0 && (
                <span className="tab-badge tab-badge--neutral">
                  {toolHistory.length}
                </span>
              )}
            </button>
          </div>

          {panelError && <div className="panel-error">{panelError}</div>}

          <div className="side-panel__body">
            {rightTab === "browse" && (
              <BrowsePanel
                token={token}
                user={user}
                cart={cart}
                onCartUpdated={(updated) => {
                  setCart(updated);
                  setPreviewOrder(null);
                  if (updated.items.length > 0) {
                    fetchCartEta(token, updated.id)
                      .then((etaRes) => setEta(etaRes.data))
                      .catch(() => setEta(null));
                  }
                }}
                onError={setPanelError}
              />
            )}

            {rightTab === "cart" && (
              <>
                {!cart || cart.items.length === 0 ? (
                  <div className="empty-state">
                    <div className="empty-state__icon">🛒</div>
                    <h3>Your live cart is empty</h3>
                    <p>
                      As Genie adds dishes via MCP tools, they appear here in real
                      time with allergen badges, totals, and ETA.
                    </p>
                  </div>
                ) : (
                  <div className="cart-view">
                    <div className="cart-header">
                      <div>
                        <div className="cart-restaurant">{cart.restaurant_name}</div>
                        <div className="cart-meta">
                          {cart.restaurant_id}
                          {eta && ` · ~${eta.total_eta_minutes} min ETA (${eta.distance_km} km)`}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="btn btn--sm btn--ghost"
                        onClick={() => void handleClearCart()}
                        disabled={actionLoading}
                      >
                        Clear
                      </button>
                    </div>

                    <div className="cart-items">
                      {cart.items.map((item) => (
                        <div key={item.dish_id} className="cart-item">
                          <div className="cart-item__top">
                            <div className="cart-item__title">
                              <VegDot type={item.veg_type} />
                              <span>{item.name}</span>
                            </div>
                            <span className="cart-item__price">
                              ₹{item.line_total}
                            </span>
                          </div>
                          <div className="cart-item__tags">
                            <span className="tag">₹{item.unit_price} ea</span>
                            {item.jain_friendly && (
                              <span className="tag tag--green">Jain</span>
                            )}
                            {item.spice_level >= 4 && (
                              <span className="tag tag--orange">
                                Spicy {item.spice_level}/5
                              </span>
                            )}
                            {item.allergens.length > 0 ? (
                              <span className="tag tag--warn">
                                {item.allergens.join(", ")}
                              </span>
                            ) : (
                              <span className="tag tag--green">No listed allergens</span>
                            )}
                          </div>
                          <div className="qty-controls">
                            <button
                              type="button"
                              className="qty-btn"
                              onClick={() =>
                                void handleQtyChange(item.dish_id, item.quantity - 1)
                              }
                              disabled={actionLoading}
                            >
                              −
                            </button>
                            <span className="qty-val">{item.quantity}</span>
                            <button
                              type="button"
                              className="qty-btn"
                              onClick={() =>
                                void handleQtyChange(item.dish_id, item.quantity + 1)
                              }
                              disabled={actionLoading}
                            >
                              +
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="bill-box">
                      <div className="bill-row">
                        <span>Subtotal</span>
                        <span>₹{cart.subtotal}</span>
                      </div>
                      <div className="bill-row">
                        <span>Delivery fee</span>
                        <span>₹{cart.delivery_fee}</span>
                      </div>
                      {eta && (
                        <div className="bill-row bill-row--muted">
                          <span>Estimated arrival</span>
                          <span>
                            ~{eta.total_eta_minutes} min ({eta.preparation_minutes}m
                            prep + {eta.travel_minutes}m ride)
                          </span>
                        </div>
                      )}
                      <div className="bill-row bill-row--total">
                        <span>Total</span>
                        <span>₹{cart.total}</span>
                      </div>
                    </div>

                    {!activePreview ? (
                      <button
                        type="button"
                        className="btn btn--primary btn--full"
                        onClick={() => void handleCreatePreview()}
                        disabled={actionLoading}
                      >
                        Review Order Preview
                      </button>
                    ) : (
                      <div className="preview-confirm-box">
                        <div className="preview-confirm-title">
                          Explicit Confirmation Required
                        </div>
                        <p className="preview-confirm-text">
                          Confirmation ID <code>{activePreview.confirmation_id}</code>{" "}
                          from <strong>{activePreview.restaurant_name}</strong> ·{" "}
                          <strong>₹{activePreview.total}</strong>
                          {activePreview.eta_minutes
                            ? ` · ~${activePreview.eta_minutes} min`
                            : ""}
                          <br />
                          <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
                            Expires:{" "}
                            {new Date(
                              activePreview.confirmation_expires_at
                            ).toLocaleTimeString("en-IN", {
                              timeZone: "Asia/Kolkata",
                            })}{" "}
                            IST
                          </span>
                        </p>
                        {activePreview.requires_high_value_confirmation && activePreview.high_value_first_confirmed && (
                          <label className="high-value-check">
                            <input
                              type="checkbox"
                              checked={highValueAck}
                              onChange={(e) => setHighValueAck(e.target.checked)}
                            />
                            <span>
                              I confirm this high-value order exceeds ₹2,000 (₹
                              {activePreview.total}).
                            </span>
                          </label>
                        )}
                        <div className="preview-actions">
                          <button
                            type="button"
                            className="btn btn--primary"
                            onClick={() =>
                              void handleConfirmOrder(activePreview, highValueAck)
                            }
                            disabled={
                              actionLoading ||
                              (activePreview.requires_high_value_confirmation &&
                                activePreview.high_value_first_confirmed &&
                                !highValueAck)
                            }
                          >
                            {activePreview.requires_high_value_confirmation && !activePreview.high_value_first_confirmed
                              ? "First approval"
                              : "Confirm & Place Order"}
                          </button>
                          <button
                            type="button"
                            className="btn btn--outline"
                            onClick={() => void handleCancelOrder(activePreview.id)}
                            disabled={actionLoading}
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}

            {rightTab === "orders" && (
              <div className="orders-view">
                {placedOrders.length === 0 ? (
                  <div className="empty-state">
                    <div className="empty-state__icon">🛵</div>
                    <h3>No orders yet</h3>
                    <p>
                      Once you review and confirm an order in your Cart, track its
                      live simulated delivery stages here.
                    </p>
                  </div>
                ) : (
                  placedOrders.map((order) => {
                    const stageIndex = ORDER_STAGES.indexOf(order.status);
                    const isActive =
                      stageIndex >= 0 && order.status !== "DELIVERED";
                    return (
                      <div key={order.id} className="order-card">
                        <div className="order-card__head">
                          <div>
                            <div className="order-card__rest">
                              {order.restaurant_name}
                            </div>
                            <div className="order-card__id">
                              #{order.id.slice(0, 8)} · ₹{order.total}
                              {order.eta_minutes ? ` · ~${order.eta_minutes}m` : ""}
                            </div>
                          </div>
                          <span
                            className={`order-status order-status--${order.status.toLowerCase()}`}
                          >
                            {STAGE_LABELS[order.status]}
                          </span>
                        </div>

                        {order.status !== "CANCELLED" && (
                          <div className="stepper">
                            {ORDER_STAGES.map((stage, idx) => (
                              <div
                                key={stage}
                                className={`stepper__step ${
                                  idx <= stageIndex ? "stepper__step--done" : ""
                                }`}
                              >
                                <div className="stepper__dot" />
                                <div className="stepper__label">
                                  {STAGE_LABELS[stage]}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}

                        <div className="order-items-summary">
                          {order.items
                            .map((i) => `${i.quantity}x ${i.name}`)
                            .join(", ")}
                        </div>

                        <div className="order-actions">
                          {isActive && (
                            <button
                              type="button"
                              className="btn btn--sm btn--outline"
                              onClick={() => void handleAdvanceOrder(order.id)}
                            >
                              Advance Stage
                            </button>
                          )}
                          {order.status === "PLACED" && (
                              <button
                                type="button"
                                className="btn btn--sm btn--ghost"
                                onClick={() => void handleCancelOrder(order.id)}
                              >
                                Cancel
                              </button>
                            )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {rightTab === "mcp" && (
              <div className="mcp-view">
                <div className="mcp-summary">
                  <div className="mcp-stat">
                    <span className="mcp-stat__val">{toolHistory.length}</span>
                    <span className="mcp-stat__lbl">Calls</span>
                  </div>
                  <div className="mcp-stat">
                    <span className="mcp-stat__val">
                      {toolHistory.filter((t) => t.status === "error").length}
                    </span>
                    <span className="mcp-stat__lbl">Errors</span>
                  </div>
                  <div className="mcp-stat">
                    <span className="mcp-stat__val">
                      {toolHistory.length > 0
                        ? `${Math.round(
                          toolHistory.reduce(
                            (s, t) => s + (t.duration_ms ?? 0),
                            0
                          ) / toolHistory.length
                        )}ms`
                        : "—"}
                    </span>
                    <span className="mcp-stat__lbl">Avg</span>
                  </div>
                </div>

                <div className="mcp-connect-card">
                  <div className="mcp-connect-head">
                    <strong>Connect Claude / ChatGPT / Gemini</strong>
                    <button
                      type="button"
                      className="btn btn--sm btn--outline"
                      onClick={() => copyText("config", claudeConfigSnippet)}
                    >
                      {copiedKey === "config" ? "Copied!" : "Copy Config"}
                    </button>
                  </div>
                  <pre className="tool-card__pre">{claudeConfigSnippet}</pre>
                </div>

                <div className="mcp-log-list">
                  {toolHistory.length === 0 ? (
                    <p className="muted-note">
                      Send a chat message to inspect live remote MCP tool calls.
                    </p>
                  ) : (
                    toolHistory.map((call) => (
                      <ToolCallCard key={call.id} call={call} />
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </aside>
      </main>

      {/* Profile / Authentication Modal */}
      {showProfileModal && (
        <div
          className="modal-backdrop"
          onClick={() => setShowProfileModal(false)}
        >
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal__head">
              <h2>User Profile & Auth Token</h2>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => setShowProfileModal(false)}
              >
                ✕
              </button>
            </div>

            <div className="modal__section">
              <div className="tabs" style={{ marginBottom: 12 }}>
                <button
                  type="button"
                  className={`tab ${authMode === "profile" ? "tab--active" : ""}`}
                  onClick={() => {
                    setAuthMode("profile");
                    setModalError("");
                  }}
                >
                  Quick Profile
                </button>
                <button
                  type="button"
                  className={`tab ${authMode === "signup" ? "tab--active" : ""}`}
                  onClick={() => {
                    setAuthMode("signup");
                    setModalError("");
                  }}
                >
                  Sign Up
                </button>
                <button
                  type="button"
                  className={`tab ${authMode === "login" ? "tab--active" : ""}`}
                  onClick={() => {
                    setAuthMode("login");
                    setModalError("");
                  }}
                >
                  Log In
                </button>
              </div>
              {modalError && <div className="panel-error" style={{ margin: "0 0 10px" }}>{modalError}</div>}
            </div>

            {authMode !== "profile" && (
              <div className="modal__grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
                <label className="field">
                  <span className="field-label">Email</span>
                  <input
                    type="email"
                    value={authEmail}
                    onChange={(e) => setAuthEmail(e.target.value)}
                    placeholder="you@example.com"
                  />
                </label>
                <label className="field">
                  <span className="field-label">Password</span>
                  <input
                    type="password"
                    value={authPassword}
                    onChange={(e) => setAuthPassword(e.target.value)}
                    placeholder="Min 6 chars"
                  />
                </label>
              </div>
            )}

            {authMode !== "login" && (
              <>
                <div className="modal__section">
                  <label className="field">
                    <span className="field-label">Delivery Address</span>
                    <input
                      type="text"
                      value={draftAddress}
                      onChange={(e) => setDraftAddress(e.target.value)}
                      placeholder="12th Main, Indiranagar, Bengaluru"
                    />
                  </label>
                </div>

                {authMode === "profile" && (
                  <div className="modal__section">
                    <div className="field-label">Quick Preference Presets</div>
                    <div className="preset-grid">
                      {PRESET_PROFILES.map((preset) => (
                        <button
                          key={preset.label}
                          type="button"
                          className="preset-btn"
                          onClick={async () => {
                            if (!token) return;
                            try {
                              const res = await updateProfile(token, {
                                diet: preset.diet,
                                allergens: preset.allergens,
                                city: preset.city,
                                budget: preset.budget,
                              });
                              setUser(res.data);
                              setDraftDiet(res.data.diet);
                              setDraftAllergens(res.data.allergens);
                              setDraftCity(res.data.city);
                              setDraftAddress(
                                res.data.address || `${res.data.city} (default address)`
                              );
                              setDraftBudget(
                                res.data.budget ? String(res.data.budget) : ""
                              );
                              setShowProfileModal(false);
                            } catch (err) {
                              setModalError(
                                err instanceof Error
                                  ? err.message
                                  : "Failed to update profile"
                              );
                            }
                          }}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="modal__grid">
                  <label className="field">
                    <span className="field-label">City</span>
                    <select
                      value={draftCity}
                      onChange={(e) => setDraftCity(e.target.value)}
                    >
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
                      value={draftDiet}
                      onChange={(e) => setDraftDiet(e.target.value as UserDiet)}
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
                      value={draftBudget}
                      onChange={(e) => setDraftBudget(e.target.value)}
                      placeholder="Optional"
                    />
                  </label>
                </div>
              </>
            )}

            {authMode !== "login" && (
              <div className="modal__section">
                <div className="field-label">Allergens (strictly excluded)</div>
                <div className="allergen-pills">
                  {ALLERGENS.map((a) => (
                    <button
                      key={a}
                      type="button"
                      className={`allergen-pill ${draftAllergens.includes(a) ? "allergen-pill--active" : ""
                        }`}
                      onClick={() => toggleDraftAllergen(a)}
                    >
                      {a}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {token && (
              <div className="modal__section">
                <div className="field-label">Current Bearer Token</div>
                <div className="token-row">
                  <code className="token-code">{token}</code>
                  <button
                    type="button"
                    className="btn btn--sm btn--outline"
                    onClick={() => copyText("token", token)}
                  >
                    {copiedKey === "token" ? "Copied" : "Copy"}
                  </button>
                </div>
              </div>
            )}

            <div className="modal__foot">
              <button
                type="button"
                className="btn btn--outline"
                onClick={() => setShowProfileModal(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => void handleAuthSubmit()}
              >
                {authMode === "signup"
                  ? "Create Account"
                  : authMode === "login"
                    ? "Log In"
                    : "Save Profile"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
