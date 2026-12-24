import { useCallback, useEffect, useRef, useState } from "react";
import { BarChart3, CloudSun, LogOut, ShieldAlert, ShieldCheck, SlidersHorizontal, Users } from "lucide-react";
import {
  cancelOrderById,
  confirmPendingOrder,
  fetchCart,
  fetchContextSuggestions,
  fetchOrders,
  mutateCartItem,
  streamChat,
  streamOrderStatus,
  updateProfile,
  type Cart,
  type ContextSuggestions,
  type DietType,
  type Order,
  type SecurityInterceptEvent,
  type StoredAuth,
  type ToolTraceEntry,
  type TrustReceiptPayload,
} from "../lib/api";
import CartDrawer from "../components/CartDrawer";
import ChatPanel, { type ChatBubble } from "../components/ChatPanel";
import McpWiretapHud from "../components/McpWiretapHud";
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
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [cartBusy, setCartBusy] = useState(false);
  const [cart, setCart] = useState<Cart>(EMPTY_CART);
  const [activeOrder, setActiveOrder] = useState<Order | null>(null);
  const [traces, setTraces] = useState<ToolTraceEntry[]>([]);
  const [securityEvents, setSecurityEvents] = useState<SecurityInterceptEvent[]>([]);
  const [pendingConfirmationId, setPendingConfirmationId] = useState<string | null>(null);
  const [pendingHighValueStep, setPendingHighValueStep] = useState(0);
  const [showProfile, setShowProfile] = useState(false);
  const [contextInfo, setContextInfo] = useState<ContextSuggestions | null>(null);
  const orderStreamAbort = useRef<AbortController | null>(null);

  const refreshCartAndOrders = useCallback(async () => {
    try {
      const [nextCart, orders] = await Promise.all([
        fetchCart(auth.token),
        fetchOrders(auth.token),
      ]);
      setCart(nextCart);
      if (orders.length > 0) {
        setActiveOrder(orders[0]);
      }
    } catch {
      // Non-fatal on initial mount
    }
  }, [auth.token]);

  useEffect(() => {
    void refreshCartAndOrders();
  }, [refreshCartAndOrders]);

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
      (updated) => setActiveOrder(updated),
      () => undefined,
      controller.signal,
    );
    return () => controller.abort();
  }, [auth.token, activeOrder?.order_id]);

  const handleSend = useCallback(
    async (text: string) => {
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
      setStreaming(true);

      try {
        await streamChat(auth.token, text, sessionId, (event, data) => {
          if (event === "session" && typeof data.session_id === "string") {
            setSessionId(data.session_id);
          } else if (event === "token" && typeof data.text === "string") {
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, content: m.content + data.text } : m)),
            );
          } else if (event === "tool_call") {
            const entry: ToolTraceEntry = {
              tool: String(data.tool ?? ""),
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
            setTraces((prev) =>
              prev.map((entry, idx) =>
                idx === 0 && entry.tool === toolName
                  ? { ...entry, latency_ms: latency }
                  : entry,
              ),
            );
          } else if (event === "security_intercept") {
            setSecurityEvents((prev) => [data as unknown as SecurityInterceptEvent, ...prev]);
          } else if (event === "trust_receipt") {
            const payload = data as unknown as TrustReceiptPayload;
            setPendingConfirmationId(payload.confirmation_id);
            setPendingHighValueStep(payload.requires_high_value_reconfirm ? 1 : 0);
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, trustReceipt: payload } : m)),
            );
          } else if (event === "done") {
            setPendingConfirmationId(
              (data.pending_confirmation_id as string | null) ?? null,
            );
            setPendingHighValueStep(Number(data.pending_high_value_step ?? 0));
          } else if (event === "error") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? { ...m, content: String(data.message ?? "Genie encountered an error.") }
                  : m,
              ),
            );
          }
        });
      } catch (err) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? { ...m, content: err instanceof Error ? err.message : "Could not reach Genie." }
              : m,
          ),
        );
      } finally {
        setStreaming(false);
        void refreshCartAndOrders();
      }
    },
    [auth.token, sessionId, refreshCartAndOrders],
  );

  const handleConfirmAction = async (action: "confirm_order" | "cancel_preview") => {
    if (!sessionId) return;
    setConfirmBusy(true);
    try {
      const resp = await confirmPendingOrder(auth.token, sessionId, action);
      setPendingConfirmationId(resp.pending_confirmation_id);
      setPendingHighValueStep(resp.pending_high_value_step);
      setMessages((prev) => [
        ...prev,
        {
          id: `g-${Date.now()}`,
          role: "assistant",
          content: resp.assistant_text,
          toolTrace: resp.tool_trace,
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
      setCart(updated);
    } finally {
      setCartBusy(false);
    }
  };

  const handleCancelOrder = async (orderId: string) => {
    setCartBusy(true);
    try {
      const updated = await cancelOrderById(auth.token, orderId);
      setActiveOrder(updated);
    } finally {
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
    const updatedUser = await updateProfile(auth.token, updates);
    onAuthChange({ ...auth, user: updatedUser });
  };

  const { profile } = auth.user;

  return (
    <div className="mx-auto flex min-h-screen max-w-7xl flex-col px-4 py-4 sm:px-6">
      <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-400/15 text-amber-300 ring-1 ring-amber-300/30">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <p className="text-sm font-semibold text-[var(--text-primary)]">Twiggy Genie</p>
            <p className="text-xs text-[var(--text-muted)]">
              {profile.city} · {profile.diet}
              {profile.allergens.length > 0 ? ` · no ${profile.allergens.join(", ")}` : ""}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate("/break-it")}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-xs text-[var(--text-primary)] hover:bg-white/10"
          >
            <ShieldAlert className="h-3.5 w-3.5 text-amber-300" />
            Break-It
          </button>
          <button
            type="button"
            onClick={() => onNavigate("/group")}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-xs text-[var(--text-primary)] hover:bg-white/10"
          >
            <Users className="h-3.5 w-3.5 text-emerald-300" />
            Group
          </button>
          <button
            type="button"
            onClick={() => onNavigate("/evals")}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-xs text-[var(--text-primary)] hover:bg-white/10"
          >
            <BarChart3 className="h-3.5 w-3.5 text-amber-200" />
            Evals
          </button>
          <button
            type="button"
            onClick={() => setShowProfile(true)}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-white/10"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            Profile
          </button>
          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-xs text-[var(--text-muted)] hover:bg-white/10 hover:text-[var(--text-primary)]"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign out
          </button>
        </div>
      </header>

      {contextInfo ? (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/8 bg-white/4 px-3.5 py-2 text-xs">
          <span className="inline-flex items-center gap-1.5 text-[var(--text-muted)]">
            <CloudSun className="h-3.5 w-3.5 text-amber-300" />
            {contextInfo.banner} ({contextInfo.meal.ist_time})
          </span>
          <div className="flex flex-wrap gap-1.5">
            {contextInfo.suggestions.slice(0, 2).map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => void handleSend(chip)}
                className="cursor-pointer rounded-full border border-white/10 bg-black/25 px-2.5 py-0.5 text-[11px] text-[var(--text-primary)] hover:border-amber-400/40"
              >
                {chip}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <div className="grid flex-1 grid-cols-1 gap-4 lg:grid-cols-[1fr_320px]">
        <ChatPanel
          authToken={auth.token}
          messages={messages}
          streaming={streaming}
          pendingConfirmationId={pendingConfirmationId}
          pendingHighValueStep={pendingHighValueStep}
          confirmBusy={confirmBusy}
          onSend={(text) => void handleSend(text)}
          onConfirm={() => void handleConfirmAction("confirm_order")}
          onCancelPreview={() => void handleConfirmAction("cancel_preview")}
          contextChips={contextInfo ? [...contextInfo.suggestions.slice(0, 2), "Kuch teekha mangao 300 ke andar, peanut mat dalna", "Something nice"] : undefined}
        />

        <div className="flex flex-col gap-4">
          <CartDrawer
            cart={cart}
            activeOrder={activeOrder}
            busy={cartBusy}
            onUpdateQty={(dishId, qty) => void handleUpdateQty(dishId, qty)}
            onPreviewInChat={() => void handleSend("Preview my cart and show the Trust Receipt")}
            onCancelOrder={(orderId) => void handleCancelOrder(orderId)}
          />
          <McpWiretapHud
            traces={traces}
            securityEvents={securityEvents}
            mcpToken={auth.mcpToken}
          />
        </div>
      </div>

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
