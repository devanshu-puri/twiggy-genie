import { useCallback, useEffect, useRef, useState } from "react";
import { CloudSun, ShoppingBag, X } from "lucide-react";
import {
  AuthExpiredError,
  cancelOrderById,
  confirmPendingOrder,
  deleteChatSession,
  fetchCart,
  fetchCatalogSuggestions,
  fetchChatSession,
  fetchChatSessions,
  fetchContextSuggestions,
  fetchOrders,
  getCityFallbackSuggestions,
  mutateCartItem,
  streamChat,
  streamOrderStatus,
  updateProfile,
  type Cart,
  type CatalogSuggestions,
  type ChatSessionDetail,
  type ChatSessionSummary,
  type ContextSuggestions,
  type DietType,
  type Order,
  type SearchResultCard,
  type SecurityInterceptEvent,
  type SelectedContext,
  type StoredAuth,
  type ToolTraceEntry,
  type TrustReceiptPayload,
  type UIAction,
  type UIPhase,
} from "../lib/api";
import {
  translateDietLabel,
  type LanguageCode,
} from "../lib/i18n";
import { trCity, trMealSlot } from "../lib/i18nEnums";
import { useLanguage } from "../lib/LanguageContext";
import type { AgentPillState } from "../components/AgentStatusPill";
import AppHeader from "../components/AppHeader";
import CartDrawer from "../components/CartDrawer";
import ChatPanel, { type ChatBubble } from "../components/ChatPanel";
import McpWiretapHud from "../components/McpWiretapHud";
import OrderConfirmCelebration from "../components/OrderConfirmCelebration";
import ProfileModal from "../components/ProfileModal";

interface Props {
  auth: StoredAuth;
  onAuthChange: (next: StoredAuth) => void;
  onSignOut: () => void;
  onNavigate: (path: string) => void;
}

const EMPTY_CART: Cart = {
  restaurant_id: null,
  restaurant_name: null,
  items: [],
  subtotal: 0,
  delivery_fee: 0,
  total: 0,
  estimated_eta_minutes: 0,
  budget_warning: null,
};

export default function GenieWorkspace({ auth, onAuthChange, onSignOut, onNavigate }: Props) {
  const [messages, setMessages] = useState<ChatBubble[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [loadingStage, setLoadingStage] = useState("Thinking");
  const [agentState, setAgentState] = useState<AgentPillState>("thinking");
  const [activeResults, setActiveResults] = useState<SearchResultCard[]>([]);
  const [selectedContext, setSelectedContext] = useState<SelectedContext | null>(null);
  const [mobileSheet, setMobileSheet] = useState<"cart" | "wiretap" | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [cartBusy, setCartBusy] = useState(false);
  const [cart, setCart] = useState<Cart>(EMPTY_CART);
  const [orders, setOrders] = useState<Order[]>([]);
  const [reorderingOrderId, setReorderingOrderId] = useState<string | null>(null);
  const [activeOrder, setActiveOrder] = useState<Order | null>(null);
  const [traces, setTraces] = useState<ToolTraceEntry[]>([]);
  const [securityEvents, setSecurityEvents] = useState<SecurityInterceptEvent[]>([]);
  const [pendingConfirmationId, setPendingConfirmationId] = useState<string | null>(null);
  const [pendingHighValueStep, setPendingHighValueStep] = useState(0);
  const [uiPhase, setUiPhase] = useState<UIPhase>("IDLE");
  const [suggestedQuantity, setSuggestedQuantity] = useState(1);
  const [placedConfirmationIds, setPlacedConfirmationIds] = useState<string[]>([]);
  const [celebrationOrderId, setCelebrationOrderId] = useState<string | null>(null);
  const [activeChatOrderId, setActiveChatOrderId] = useState<string | null>(null);
  const [conflictDish, setConflictDish] = useState<{
    dish_id: string;
    dish_name: string;
    quantity: number;
  } | null>(null);
  const [showProfile, setShowProfile] = useState(false);
  const [contextInfo, setContextInfo] = useState<ContextSuggestions | null>(null);
  const [catalogSuggestions, setCatalogSuggestions] = useState<CatalogSuggestions>(() =>
    getCityFallbackSuggestions(auth.user.profile.city, auth.user.profile.diet),
  );
  const { language, setLanguage, t } = useLanguage();
  const [chatSessions, setChatSessions] = useState<ChatSessionSummary[]>([]);
  const orderStreamAbort = useRef<AbortController | null>(null);
  const chatStreamAbort = useRef<AbortController | null>(null);
  const consumedPendingActionRef = useRef(false);
  const sessionStorageKey = `twiggy_active_session_${auth.user.id}`;
  const dismissedTrackerKey = "dismissedLiveOrderIds";
  const dismissedTrackerIdsRef = useRef<Set<string>>(new Set());
  const inFlightLiveOrderIdsRef = useRef<Set<string>>(new Set());
  const isInFlightStatus = (status: string) =>
    ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY"].includes(status);

  // Hydrate dismissed live order IDs so completed/dismissed orders never resurrect in Cart & Live.
  useEffect(() => {
    const nextSet = new Set<string>();
    try {
      const raw = localStorage.getItem(dismissedTrackerKey);
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed)) {
          parsed.forEach((id) => {
            if (typeof id === "string" && id) nextSet.add(id);
          });
        }
      }
    } catch {
      // Ignore storage errors
    }
    dismissedTrackerIdsRef.current = nextSet;
  }, [dismissedTrackerKey]);

  const dismissOrderFromTracker = useCallback(
    (orderId: string) => {
      dismissedTrackerIdsRef.current.add(orderId);
      inFlightLiveOrderIdsRef.current.delete(orderId);
      try {
        const recent = Array.from(dismissedTrackerIdsRef.current).slice(-100);
        localStorage.setItem(dismissedTrackerKey, JSON.stringify(recent));
      } catch {
        // Ignore storage errors
      }
      setActiveOrder((cur) => (cur?.order_id === orderId ? null : cur));
    },
    [dismissedTrackerKey],
  );

  const dismissTerminalActiveOrder = useCallback(() => {
    setActiveOrder((cur) => {
      if (!cur || isInFlightStatus(cur.status)) return cur;
      dismissedTrackerIdsRef.current.add(cur.order_id);
      inFlightLiveOrderIdsRef.current.delete(cur.order_id);
      try {
        const recent = Array.from(dismissedTrackerIdsRef.current).slice(-100);
        localStorage.setItem(dismissedTrackerKey, JSON.stringify(recent));
      } catch {
        // Ignore storage errors
      }
      return null;
    });
  }, [dismissedTrackerKey]);

  const hydrateSessionDetail = useCallback((detail: ChatSessionDetail) => {
    setSessionId(detail.id);
    setPendingConfirmationId(detail.pending_confirmation_id);
    setPendingHighValueStep(detail.pending_high_value_step);

    const restoredBubbles: ChatBubble[] = detail.messages
      .filter((m) => m.role === "user" || m.role === "assistant")
      .map((m) => {
        const meta = m.metadata_json ?? {};
        return {
          id: m.id,
          role: m.role as "user" | "assistant",
          content: m.content,
          toolTrace: m.tool_trace?.length ? m.tool_trace : meta.tool_calls ?? [],
          trustReceipt: m.trust_receipt ?? meta.trust_receipt ?? null,
          searchResults: meta.dish_cards ?? [],
          quickReplies: meta.follow_ups ?? [],
        };
      });
    setMessages(restoredBubbles);

    // Restore last non-empty searchResults for multi-turn refinement & wiretap history.
    const lastCards = [...restoredBubbles]
      .reverse()
      .find((b) => b.searchResults && b.searchResults.length > 0)?.searchResults;
    setActiveResults(lastCards ?? []);

    const restoredTraces: ToolTraceEntry[] = [];
    const restoredSec: SecurityInterceptEvent[] = [];
    detail.messages.forEach((m) => {
      const meta = m.metadata_json ?? {};
      (m.tool_trace?.length ? m.tool_trace : meta.tool_calls ?? []).forEach((t) =>
        restoredTraces.push(t),
      );
      (m.security_events?.length ? m.security_events : meta.security_notices ?? []).forEach((s) =>
        restoredSec.push(s),
      );
    });
    setTraces(restoredTraces.reverse());
    setSecurityEvents(restoredSec.reverse());
  }, []);

  const refreshSessions = useCallback(async () => {
    try {
      const list = await fetchChatSessions(auth.token);
      setChatSessions(list);
      return list;
    } catch (err) {
      if (err instanceof AuthExpiredError) {
        onSignOut();
      }
      return [];
    }
  }, [auth.token, onSignOut]);

  // Persist active session pointer strictly scoped per user.id.
  useEffect(() => {
    try {
      if (sessionId) {
        localStorage.setItem(sessionStorageKey, sessionId);
      }
    } catch {
      // Ignore storage errors
    }
  }, [sessionId, sessionStorageKey]);

  // Hydrate last active chat session on mount (survives refresh & tab switching).
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const list = await refreshSessions();
      if (cancelled || list.length === 0) return;
      let storedId: string | null = null;
      try {
        storedId = localStorage.getItem(sessionStorageKey);
      } catch {
        storedId = null;
      }
      if (!storedId || !list.some((s) => s.id === storedId)) return;
      try {
        const detail = await fetchChatSession(auth.token, storedId);
        if (!cancelled) {
          hydrateSessionDetail(detail);
        }
      } catch (err) {
        if (err instanceof AuthExpiredError) {
          onSignOut();
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [auth.token, sessionStorageKey, refreshSessions, hydrateSessionDetail, onSignOut]);

  const handleSelectSession = useCallback(
    async (targetId: string) => {
      try {
        const detail = await fetchChatSession(auth.token, targetId);
        hydrateSessionDetail(detail);
        localStorage.setItem(sessionStorageKey, detail.id);
      } catch (err) {
        if (err instanceof AuthExpiredError) {
          onSignOut();
        }
      }
    },
    [auth.token, hydrateSessionDetail, sessionStorageKey, onSignOut],
  );

  const handleDeleteSession = useCallback(
    async (targetId: string) => {
      try {
        await deleteChatSession(auth.token, targetId);
        setChatSessions((prev) => prev.filter((s) => s.id !== targetId));
        if (sessionId === targetId) {
          setMessages([]);
          setSessionId(null);
          setActiveResults([]);
          setSelectedContext(null);
          setPendingConfirmationId(null);
          setPendingHighValueStep(0);
          localStorage.removeItem(sessionStorageKey);
        }
      } catch (err) {
        if (err instanceof AuthExpiredError) {
          onSignOut();
        }
      }
    },
    [auth.token, sessionId, sessionStorageKey, onSignOut],
  );

  const handleLanguageChange = useCallback(
    (next: LanguageCode) => {
      setLanguage(next);
    },
    [setLanguage],
  );

  const handleQuickProfileChange = useCallback(
    async (updates: Partial<{ city: string; diet: DietType }>) => {
      try {
        const updatedUser = await updateProfile(auth.token, updates);
        onAuthChange({ ...auth, user: updatedUser });
      } catch (err) {
        if (err instanceof AuthExpiredError) {
          onSignOut();
          return;
        }
        throw err;
      }
    },
    [auth, onAuthChange, onSignOut],
  );

  const refreshCartAndOrders = useCallback(async () => {
    try {
      const [nextCart, nextOrders] = await Promise.all([
        fetchCart(auth.token),
        fetchOrders(auth.token),
      ]);
      setCart(nextCart);
      setOrders(nextOrders);
      // Hard invariant: ONLY attach actively in-flight orders from /api/orders into Cart & Live.
      // Already-DELIVERED / CANCELLED orders belong strictly in the Orders history tab.
      const nextInFlight = nextOrders.find(
        (o) => isInFlightStatus(o.status) && !dismissedTrackerIdsRef.current.has(o.order_id),
      );
      if (nextInFlight) {
        inFlightLiveOrderIdsRef.current.add(nextInFlight.order_id);
        setActiveOrder(nextInFlight);
      } else {
        setActiveOrder((cur) => {
          if (
            cur &&
            nextCart.items.length === 0 &&
            cur.status === "DELIVERED" &&
            inFlightLiveOrderIdsRef.current.has(cur.order_id) &&
            !dismissedTrackerIdsRef.current.has(cur.order_id)
          ) {
            return cur;
          }
          return null;
        });
      }
    } catch (err) {
      if (err instanceof AuthExpiredError) {
        onSignOut();
      }
    }
  }, [auth.token, onSignOut]);

  useEffect(() => {
    void refreshCartAndOrders();
  }, [refreshCartAndOrders]);

  const allergensKey = [...auth.user.profile.allergens].sort().join(",");

  useEffect(() => {
    let cancelled = false;
    setCatalogSuggestions(
      getCityFallbackSuggestions(auth.user.profile.city, auth.user.profile.diet),
    );
    fetchCatalogSuggestions(auth.token)
      .then((data) => {
        if (!cancelled && data.row1.length > 0 && data.row2.length > 0) {
          setCatalogSuggestions(data);
        }
      })
      .catch((err) => {
        if (err instanceof AuthExpiredError) {
          onSignOut();
        }
      });
    return () => {
      cancelled = true;
    };
  }, [auth.token, auth.user.profile.city, auth.user.profile.diet, allergensKey, onSignOut]);

  useEffect(() => {
    fetchContextSuggestions(auth.user.profile.city)
      .then(setContextInfo)
      .catch(() => setContextInfo(null));
  }, [auth.user.profile.city]);

  useEffect(() => {
    if (!activeOrder || ["DELIVERED", "CANCELLED"].includes(activeOrder.status)) {
      return;
    }
    orderStreamAbort.current?.abort();
    const controller = new AbortController();
    orderStreamAbort.current = controller;
    void streamOrderStatus(
      auth.token,
      activeOrder.order_id,
      (updated) => {
        setOrders((prev) =>
          prev.map((o) => (o.order_id === updated.order_id ? updated : o)),
        );
        if (updated.status === "CANCELLED") {
          dismissOrderFromTracker(updated.order_id);
          return;
        }
        if (isInFlightStatus(updated.status) && !dismissedTrackerIdsRef.current.has(updated.order_id)) {
          inFlightLiveOrderIdsRef.current.add(updated.order_id);
          setActiveOrder(updated);
          return;
        }
        if (
          updated.status === "DELIVERED" &&
          inFlightLiveOrderIdsRef.current.has(updated.order_id) &&
          !dismissedTrackerIdsRef.current.has(updated.order_id)
        ) {
          setActiveOrder(updated);
        }
      },
      () => undefined,
      controller.signal,
    );
    return () => controller.abort();
  }, [auth.token, activeOrder?.order_id, dismissOrderFromTracker]);

  // Keep a live in-flight -> DELIVERED transition visible for ~8s, then persist dismissal.
  useEffect(() => {
    if (!activeOrder || activeOrder.status !== "DELIVERED") return;
    const targetOrderId = activeOrder.order_id;
    if (
      dismissedTrackerIdsRef.current.has(targetOrderId) ||
      !inFlightLiveOrderIdsRef.current.has(targetOrderId)
    ) {
      setActiveOrder(null);
      return;
    }
    const timer = window.setTimeout(() => {
      dismissOrderFromTracker(targetOrderId);
    }, 8000);
    return () => window.clearTimeout(timer);
  }, [activeOrder?.order_id, activeOrder?.status, dismissOrderFromTracker]);

  const handleStopStreaming = useCallback(() => {
    chatStreamAbort.current?.abort();
    chatStreamAbort.current = null;
    setStreaming(false);
    setAgentState("thinking");
    setLoadingStage("Stopped");
  }, []);

  const handleSend = useCallback(
    async (text: string, uiAction?: UIAction) => {
      if (streaming) return;
      const userBubble: ChatBubble = {
        id: `u-${Date.now()}`,
        role: "user",
        content: text,
      };
      const assistantId = `a-${Date.now() + 1}`;
      const assistantBubble: ChatBubble = {
        id: assistantId,
        role: "assistant",
        content: "",
        toolTrace: [],
        trustReceipt: null,
      };
      setMessages((prev) => [...prev, userBubble, assistantBubble]);
      const wantsPreview = /preview|trust receipt/i.test(text);
      setAgentState(wantsPreview ? "sealing_cart" : "thinking");
      setLoadingStage(wantsPreview ? "Sealing Trust Receipt" : "Thinking");
      setStreaming(true);

      chatStreamAbort.current?.abort();
      const abortCtrl = new AbortController();
      chatStreamAbort.current = abortCtrl;

      try {
        await streamChat(
          auth.token,
          text,
          sessionId,
          (event, data) => {
            if (event === "session" && typeof data.session_id === "string") {
              setSessionId(data.session_id);
            } else if (event === "loading_stage" && typeof data.label === "string") {
              setLoadingStage(data.label);
              const lower = data.label.toLowerCase();
              if (lower.includes("trust receipt") || lower.includes("sealing")) {
                setAgentState("sealing_cart");
              } else if (lower.includes("lining") || lower.includes("reading")) {
                setAgentState("searching");
              } else if (lower.includes("putting")) {
                setAgentState("checking_safety");
              } else if (!wantsPreview) {
                setAgentState("thinking");
              }
            } else if (event === "search_results" && Array.isArray(data.cards)) {
              const cards = data.cards as SearchResultCard[];
              setActiveResults(cards);
              setMessages((prev) =>
                prev.map((m) => (m.id === assistantId ? { ...m, searchResults: cards } : m)),
              );
            } else if (event === "quick_replies" && Array.isArray(data.chips)) {
              const chips = data.chips as string[];
              setMessages((prev) =>
                prev.map((m) => (m.id === assistantId ? { ...m, quickReplies: chips } : m)),
              );
            } else if (event === "token" && typeof data.text === "string") {
              setMessages((prev) =>
                prev.map((m) => (m.id === assistantId ? { ...m, content: m.content + data.text } : m)),
              );
            } else if (event === "tool_call") {
              const toolName = String(data.tool ?? "");
              if (toolName === "search_restaurants" || toolName === "get_menu") {
                setAgentState("searching");
                setLoadingStage(
                  toolName === "get_menu" ? "Reading menu details" : "Searching kitchens",
                );
              } else if (toolName === "add_to_cart") {
                setAgentState("checking_safety");
                setLoadingStage("Checking diet & allergens");
              } else if (toolName === "preview_order") {
                setAgentState("sealing_cart");
                setLoadingStage("Sealing Trust Receipt");
              } else if (toolName === "place_order") {
                setAgentState("placing_order");
                setLoadingStage("Placing order");
              }
              const entry: ToolTraceEntry = {
                tool: toolName,
                arguments: (data.arguments as Record<string, unknown>) ?? {},
                source: typeof data.source === "string" ? data.source : "llm",
              };
              setTraces((prev) => [entry, ...prev]);
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId
                    ? { ...m, toolTrace: [...(m.toolTrace ?? []), entry] }
                    : m,
                ),
              );
            } else if (event === "tool_result") {
              const toolName = String(data.tool ?? "");
              const latency = Number(data.latency_ms ?? 0);
              const resObj = (data.result as Record<string, unknown>) ?? {};
              if (resObj.status === "blocked" || resObj.error_code) {
                setAgentState("blocked");
                setLoadingStage(String(resObj.error_code ?? "Blocked by guardrail"));
              }
              setTraces((prev) =>
                prev.map((entry, idx) =>
                  idx === 0 && entry.tool === toolName
                    ? { ...entry, latency_ms: latency }
                    : entry,
                ),
              );
            } else if (event === "security_intercept") {
              setAgentState("blocked");
              setLoadingStage("Prompt injection blocked");
              setSecurityEvents((prev) => [data as unknown as SecurityInterceptEvent, ...prev]);
            } else if (event === "trust_receipt") {
              const payload = data as unknown as TrustReceiptPayload;
              setAgentState("sealing_cart");
              setPendingConfirmationId(payload.confirmation_id);
              setPendingHighValueStep(payload.requires_high_value_reconfirm ? 1 : 0);
              setActiveResults([]);
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId
                    ? { ...m, trustReceipt: payload, searchResults: [] }
                    : m,
                ),
              );
            } else if (event === "done") {
              setPendingConfirmationId(
                (data.pending_confirmation_id as string | null) ?? null,
              );
              setPendingHighValueStep(Number(data.pending_high_value_step ?? 0));
              if (typeof data.ui_phase === "string") {
                setUiPhase(data.ui_phase as UIPhase);
              }
              if (typeof data.suggested_quantity === "number" && data.suggested_quantity >= 1) {
                setSuggestedQuantity(data.suggested_quantity);
              }
              if (Array.isArray(data.search_results) && data.search_results.length > 0) {
                setActiveResults(data.search_results as SearchResultCard[]);
              }
            } else if (event === "order_placed" && typeof data.order_id === "string") {
              const placedOrderId = data.order_id;
              if (typeof data.confirmation_id === "string") {
                setPlacedConfirmationIds((prev) =>
                  prev.includes(data.confirmation_id as string)
                    ? prev
                    : [...prev, data.confirmation_id as string],
                );
              }
              setUiPhase("ORDER_ACTIVE");
              setSuggestedQuantity(1);
              inFlightLiveOrderIdsRef.current.add(placedOrderId);
              setCelebrationOrderId(placedOrderId);
              setActiveChatOrderId(placedOrderId);
              setMessages((prev) =>
                prev.map((m) => (m.id === assistantId ? { ...m, orderId: placedOrderId } : m)),
              );
            } else if (event === "error") {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId
                    ? {
                        ...m,
                        content: String(data.message ?? "Genie encountered an error."),
                        isError: true,
                        retryText: text,
                      }
                    : m,
                ),
              );
            }
          },
          abortCtrl.signal,
          { activeResults, selectedContext, uiAction: uiAction ?? null, language },
        );
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId && !m.content
                ? { ...m, content: "Stopped.", isError: true, retryText: text }
                : m,
            ),
          );
          return;
        }
        if (err instanceof AuthExpiredError) {
          onSignOut();
          return;
        }
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  content:
                    err instanceof Error ? err.message : "Could not reach Genie right now.",
                  isError: true,
                  retryText: text,
                }
              : m,
          ),
        );
      } finally {
        if (chatStreamAbort.current === abortCtrl) {
          chatStreamAbort.current = null;
        }
        setStreaming(false);
        void refreshCartAndOrders();
        void refreshSessions();
      }
    },
    [
      auth.token,
      sessionId,
      activeResults,
      selectedContext,
      language,
      streaming,
      refreshCartAndOrders,
      refreshSessions,
      onSignOut,
    ],
  );

  // Consume one-shot handoffs from /browse ("Preview Trust Receipt" / "Ask Genie about this kitchen").
  useEffect(() => {
    if (consumedPendingActionRef.current) return;
    let raw: string | null = null;
    try {
      raw = sessionStorage.getItem("twiggy_pending_genie_action");
    } catch {
      return;
    }
    if (!raw) return;
    consumedPendingActionRef.current = true;
    try {
      sessionStorage.removeItem("twiggy_pending_genie_action");
      const parsed = JSON.parse(raw) as { text?: string; uiAction?: UIAction };
      if (parsed?.text) {
        void handleSend(parsed.text, parsed.uiAction);
      }
    } catch {
      // Ignore malformed handoff payloads
    }
  }, [handleSend]);

  const handleResetChat = useCallback(() => {
    setMessages([]);
    setSessionId(null);
    setActiveResults([]);
    setSelectedContext(null);
    setPendingConfirmationId(null);
    setPendingHighValueStep(0);
    setUiPhase("IDLE");
    setSuggestedQuantity(1);
    setConflictDish(null);
    setActiveChatOrderId(null);
    dismissTerminalActiveOrder();
    setAgentState("thinking");
    setLoadingStage("Thinking");
    try {
      localStorage.removeItem(sessionStorageKey);
    } catch {
      // Ignore storage errors
    }
  }, [sessionStorageKey, dismissTerminalActiveOrder]);

  const handleAskMoreDish = useCallback(
    (card: SearchResultCard, question: string) => {
      void handleSend(
        `About ${card.dish_name} at ${card.restaurant_name}: ${question}`,
      );
    },
    [handleSend],
  );

  const handleAddCardToCart = useCallback(
    async (card: SearchResultCard, quantity: number) => {
      setCartBusy(true);
      setConflictDish(null);
      try {
        const qty = Math.max(1, Math.min(50, quantity || suggestedQuantity || 1));
        const updated = await mutateCartItem(auth.token, {
          dish_id: card.dish_id,
          quantity: qty,
          mode: "set",
        });
        dismissTerminalActiveOrder();
        setCart(updated);
        setPendingConfirmationId(null);
        setUiPhase("CART_READY");
      } catch (err) {
        if (err instanceof AuthExpiredError) {
          onSignOut();
          return;
        }
        const msg = err instanceof Error ? err.message : "Could not add dish to cart.";
        if (/different restaurant|already contains items/i.test(msg)) {
          setConflictDish({
            dish_id: card.dish_id,
            dish_name: card.dish_name,
            quantity: Math.max(1, Math.min(50, quantity || 1)),
          });
          setUiPhase("CONFLICT");
          setMessages((prev) => [
            ...prev,
            {
              id: `cf-${Date.now()}`,
              role: "assistant",
              content: `Your cart already has items from **${cart.restaurant_name ?? "another restaurant"}**. Replace your cart with **${card.dish_name}** (×${quantity}) or keep your current cart?`,
            },
          ]);
          return;
        }
        setMessages((prev) => [
          ...prev,
          {
            id: `e-${Date.now()}`,
            role: "assistant",
            content: msg,
            isError: true,
          },
        ]);
      } finally {
        setCartBusy(false);
      }
    },
    [auth.token, cart.restaurant_name, suggestedQuantity, onSignOut],
  );

  const handleResolveConflict = useCallback(
    (replace: boolean) => {
      if (!conflictDish) return;
      const target = conflictDish;
      setConflictDish(null);
      if (replace) {
        void handleSend(`Replace cart with ${target.dish_name}`, {
          type: "replace_cart",
          dish_id: target.dish_id,
          quantity: target.quantity,
        });
      } else {
        setUiPhase(cart.items.length > 0 ? "CART_READY" : "IDLE");
      }
    },
    [conflictDish, cart.items.length, handleSend],
  );

  const handleConfirmAction = async (
    action: "confirm_order" | "cancel_preview",
    confirmationId?: string,
  ) => {
    if (!sessionId || confirmBusy || streaming) return;
    setConfirmBusy(true);
    try {
      const resp = await confirmPendingOrder(
        auth.token,
        sessionId,
        action,
        confirmationId ?? pendingConfirmationId,
        language,
      );
      setPendingConfirmationId(resp.pending_confirmation_id);
      setPendingHighValueStep(resp.pending_high_value_step);
      const placedId =
        typeof resp.order_placed?.order_id === "string"
          ? resp.order_placed.order_id
          : undefined;
      if (placedId) {
        const confirmedId = confirmationId ?? pendingConfirmationId;
        if (confirmedId) {
          setPlacedConfirmationIds((prev) =>
            prev.includes(confirmedId) ? prev : [...prev, confirmedId],
          );
        }
        setUiPhase("ORDER_ACTIVE");
        setSuggestedQuantity(1);
        inFlightLiveOrderIdsRef.current.add(placedId);
        setCelebrationOrderId(placedId);
        setActiveChatOrderId(placedId);
      } else if (action === "cancel_preview") {
        setUiPhase(cart.items.length > 0 ? "CART_READY" : "IDLE");
      }
      setMessages((prev) => [
        ...prev,
        {
          id: `g-${Date.now()}`,
          role: "assistant",
          content: resp.assistant_text,
          toolTrace: resp.tool_trace,
          orderId: placedId,
        },
      ]);
      if (resp.tool_trace?.length) {
        setTraces((prev) => [...resp.tool_trace, ...prev]);
      }
      await refreshCartAndOrders();
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: "assistant",
          content: err instanceof Error ? err.message : "Confirmation failed.",
        },
      ]);
    } finally {
      setConfirmBusy(false);
    }
  };

  const handleUpdateQty = async (dishId: string, quantity: number) => {
    setCartBusy(true);
    try {
      const updated = await mutateCartItem(auth.token, {
        dish_id: dishId,
        quantity: Math.max(0, quantity),
        mode: "set",
      });
      if (updated.items.length > 0) {
        dismissTerminalActiveOrder();
      }
      setCart(updated);
    } finally {
      setCartBusy(false);
    }
  };

  const handleCancelOrder = async (orderId: string) => {
    setCartBusy(true);
    try {
      const cancelledOrder = await cancelOrderById(auth.token, orderId);
      dismissOrderFromTracker(orderId);
      setActiveChatOrderId((cur) => (cur === orderId ? null : cur));
      setOrders((prev) =>
        prev.some((o) => o.order_id === orderId)
          ? prev.map((o) => (o.order_id === orderId ? cancelledOrder : o))
          : [cancelledOrder, ...prev],
      );
      setUiPhase(
        pendingConfirmationId
          ? "AWAITING_CONFIRM"
          : cart.items.length > 0
            ? "CART_READY"
            : "IDLE",
      );
      setMessages((prev) => [
        ...prev,
        {
          id: `cancel-${Date.now()}`,
          role: "assistant",
          content: `Order **${cancelledOrder.order_id}** at **${cancelledOrder.restaurant_name}** (₹${cancelledOrder.total}) has been **cancelled**.`,
          orderId: cancelledOrder.order_id,
        },
      ]);
      await refreshCartAndOrders();
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `cancel-err-${Date.now()}`,
          role: "assistant",
          content:
            err instanceof Error
              ? `Could not cancel order: ${err.message}`
              : "Could not cancel this order right now.",
          isError: true,
        },
      ]);
    } finally {
      setCartBusy(false);
    }
  };

  const handleReorderOrder = async (order: Order) => {
    if (!order.items.length) return;
    setReorderingOrderId(order.order_id);
    setCartBusy(true);
    try {
      let updatedCart: Cart | null = null;
      for (let idx = 0; idx < order.items.length; idx += 1) {
        const item = order.items[idx];
        updatedCart = await mutateCartItem(auth.token, {
          dish_id: item.dish_id,
          quantity: item.quantity,
          mode: idx === 0 ? "set" : "add",
          replace_cart: idx === 0,
        });
      }
      if (updatedCart) {
        dismissTerminalActiveOrder();
        setCart(updatedCart);
      } else {
        await refreshCartAndOrders();
      }
      setMobileSheet(null);
      await handleSend("Preview my cart and show the Trust Receipt");
    } catch (err) {
      if (err instanceof AuthExpiredError) {
        onSignOut();
        return;
      }
      await refreshCartAndOrders();
      setMobileSheet(null);
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: "assistant",
          content:
            err instanceof Error
              ? `Could not reorder safely: ${err.message}`
              : "Could not reorder safely right now.",
        },
      ]);
    } finally {
      setReorderingOrderId(null);
      setCartBusy(false);
    }
  };

  const handleProfileSave = async (updates: {
    diet: DietType;
    allergens: string[];
    city: string;
    address: string;
    default_budget: number;
  }) => {
    try {
      const updatedUser = await updateProfile(auth.token, updates);
      onAuthChange({ ...auth, user: updatedUser });
    } catch (err) {
      if (err instanceof AuthExpiredError) {
        onSignOut();
        return;
      }
      throw err;
    }
  };

  const { profile } = auth.user;
  const cartItemCount = cart.items.reduce((sum, i) => sum + i.quantity, 0);

  // Deduplicated 4-card Bento prompts incorporating live weather/time context.
  const isVegOrJain = profile.diet === "veg" || profile.diet === "jain";
  const dishPrompt = isVegOrJain
    ? "Kadhai paneer under ₹400 nearby"
    : "Kadhai chicken under ₹400 nearby";
  const contextualPrompt =
    contextInfo?.suggestions?.[0] && contextInfo.suggestions[0] !== dishPrompt
      ? contextInfo.suggestions[0]
      : "Healthy lunch under ₹350";
  const bentoPrompts = [
    dishPrompt,
    contextualPrompt,
    "What to order at Royal Darbar 61",
    "Something nice",
  ];

  const miniCartBar =
    cartItemCount > 0 ? (
      <button
        type="button"
        onClick={() => setMobileSheet("cart")}
        className="mb-2 flex w-full cursor-pointer items-center justify-between rounded-full border border-[#FC8019]/40 bg-[#FC8019]/15 px-4 py-2 text-xs font-medium text-white shadow-lg backdrop-blur-xl lg:hidden"
      >
        <span className="inline-flex items-center gap-2">
          <ShoppingBag className="h-3.5 w-3.5 text-[#FC8019]" />
          <span className="font-mono tabular-nums">
            {cartItemCount} {cartItemCount === 1 ? "item" : "items"} · ₹{cart.total}
          </span>
        </span>
        <span className="font-semibold text-[#FFB088]">{t.viewCart}</span>
      </button>
    ) : null;

  return (
    <div className="fixed inset-0 z-10 flex h-dvh flex-col overflow-hidden overscroll-none bg-transparent">
      <OrderConfirmCelebration orderId={celebrationOrderId} />
      <AppHeader
        activeRoute="genie"
        onNavigate={onNavigate}
        profile={profile}
        contextInfo={contextInfo}
        onQuickProfileChange={handleQuickProfileChange}
        cartCount={cartItemCount}
        wiretapActive={traces.length > 0 || securityEvents.length > 0}
        onOpenProfile={() => setShowProfile(true)}
        onSignOut={onSignOut}
        onOpenMobileCart={() => setMobileSheet("cart")}
        onOpenMobileWiretap={() => setMobileSheet("wiretap")}
        onResetHome={handleResetChat}
      />

      {/* Mobile-only slim 1-line weather & diet context pill */}
      <div className="flex shrink-0 items-center justify-center px-3 pb-1.5 lg:hidden">
        <button
          type="button"
          onClick={() => setShowProfile(true)}
          className="inline-flex max-w-full cursor-pointer items-center gap-1.5 truncate rounded-full border border-white/[0.08] bg-white/[0.04] px-2.5 py-1 text-[10.5px] text-white/75 backdrop-blur-xl transition hover:border-[#FC8019]/40"
        >
          <CloudSun className="h-3 w-3 shrink-0 text-[#FC8019]" />
          <span className="truncate">
            {trCity(profile.city, language)} · {translateDietLabel(profile.diet, t)}
            {contextInfo?.weather?.temperature_c !== null &&
            contextInfo?.weather?.temperature_c !== undefined
              ? ` · ${contextInfo.weather.temperature_c.toFixed(0)}°C`
              : ""}
            {contextInfo?.meal.slot
              ? ` · ${trMealSlot(contextInfo.meal.slot, language, contextInfo.meal.label)}`
              : ""}
          </span>
        </button>
      </div>

      {/* Desktop Main Grid (flex-1 min-h-0 locked cleanly to viewport) */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-5 px-2.5 pb-0 lg:grid-cols-[minmax(0,1fr)_380px] lg:px-6 lg:pb-4 xl:grid-cols-[minmax(0,1fr)_400px]">
        <div className="flex min-h-0 min-w-0 flex-col">
          <ChatPanel
            authToken={auth.token}
            userName={auth.user.name}
            userCity={profile.city}
            language={language}
            onLanguageChange={handleLanguageChange}
            onResetChat={handleResetChat}
            sessions={chatSessions}
            activeSessionId={sessionId}
            onSelectSession={(id) => void handleSelectSession(id)}
            onDeleteSession={(id) => void handleDeleteSession(id)}
            messages={messages}
            streaming={streaming}
            loadingStage={loadingStage}
            agentState={agentState}
            pendingConfirmationId={pendingConfirmationId}
            pendingHighValueStep={pendingHighValueStep}
            confirmBusy={confirmBusy}
            selectedContext={selectedContext}
            onClearContext={() => setSelectedContext(null)}
            onAskMoreDish={handleAskMoreDish}
            onAddCardToCart={(card, qty) => void handleAddCardToCart(card, qty)}
            onSend={(text, uiAction) => void handleSend(text, uiAction)}
            onStop={handleStopStreaming}
            onRetry={(retryText) => void handleSend(retryText)}
            onConfirm={(cnfId) => void handleConfirmAction("confirm_order", cnfId)}
            onCancelPreview={() => void handleConfirmAction("cancel_preview")}
            activeOrder={activeOrder}
            activeChatOrderId={activeChatOrderId}
            orders={orders}
            onFocusOrderTracker={() => setMobileSheet("cart")}
            uiPhase={uiPhase}
            suggestedQuantity={suggestedQuantity}
            cartItemCount={cartItemCount}
            cartQtyByDish={Object.fromEntries(cart.items.map((i) => [i.dish_id, i.quantity]))}
            placedConfirmationIds={placedConfirmationIds}
            conflictDish={conflictDish}
            onResolveConflict={handleResolveConflict}
            contextChips={bentoPrompts}
            suggestionRow1={catalogSuggestions.row1}
            suggestionRow2={catalogSuggestions.row2}
            mobileMiniCartBar={miniCartBar}
          />
        </div>

        {/* Desktop Right Rail: Live Cart fills space, MCP Wiretap docks directly beneath */}
        <aside className="hidden h-full min-h-0 flex-col gap-3 lg:flex">
          <CartDrawer
            cart={cart}
            activeOrder={activeOrder}
            orders={orders}
            profile={profile}
            authToken={auth.token}
            busy={cartBusy}
            reorderingOrderId={reorderingOrderId}
            onUpdateQty={(dishId, qty) => void handleUpdateQty(dishId, qty)}
            onPreviewInChat={() =>
              void handleSend("Preview Trust Receipt", { type: "preview_order" })
            }
            onCancelOrder={(orderId) => void handleCancelOrder(orderId)}
            onReorderOrder={(order) => void handleReorderOrder(order)}
            onNavigate={onNavigate}
          />
          <McpWiretapHud
            traces={traces}
            securityEvents={securityEvents}
            mcpToken={auth.mcpToken}
          />
        </aside>
      </div>

      {/* Mobile slide-up bottom sheets (< lg) */}
      {mobileSheet ? (
        <div
          className="fixed inset-0 z-50 flex flex-col justify-end bg-black/65 backdrop-blur-sm lg:hidden"
          onClick={() => setMobileSheet(null)}
        >
          <div
            className="flex max-h-[82dvh] flex-col overflow-hidden rounded-t-3xl border-t border-white/[0.10] bg-[#0B0C10]/95 shadow-2xl backdrop-blur-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex shrink-0 items-center justify-between border-b border-white/[0.08] px-5 py-3">
              <span className="text-sm font-semibold text-white">
                {mobileSheet === "cart" ? "Live Cart & Order" : "MCP Wiretap"}
              </span>
              <button
                type="button"
                onClick={() => setMobileSheet(null)}
                aria-label="Close sheet"
                className="cursor-pointer rounded-full p-1.5 text-[var(--text-muted)] hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              {mobileSheet === "cart" ? (
                <CartDrawer
                  cart={cart}
                  activeOrder={activeOrder}
                  orders={orders}
                  profile={profile}
                  authToken={auth.token}
                  busy={cartBusy}
                  reorderingOrderId={reorderingOrderId}
                  onUpdateQty={(dishId, qty) => void handleUpdateQty(dishId, qty)}
                  onPreviewInChat={() => {
                    setMobileSheet(null);
                    void handleSend("Preview Trust Receipt", { type: "preview_order" });
                  }}
                  onCancelOrder={(orderId) => void handleCancelOrder(orderId)}
                  onReorderOrder={(order) => void handleReorderOrder(order)}
                  onNavigate={onNavigate}
                />
              ) : (
                <McpWiretapHud
                  traces={traces}
                  securityEvents={securityEvents}
                  mcpToken={auth.mcpToken}
                  defaultExpanded
                />
              )}
            </div>
          </div>
        </div>
      ) : null}

      {showProfile ? (
        <ProfileModal
          user={auth.user}
          onClose={() => setShowProfile(false)}
          onSave={handleProfileSave}
        />
      ) : null}
    </div>
  );
}
