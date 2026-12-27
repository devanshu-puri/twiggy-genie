import { useState } from "react";
import {
  ChevronDown,
  Clock,
  Download,
  FileText,
  Minus,
  Plus,
  ReceiptText,
  RotateCcw,
  ShieldCheck,
  ShoppingBag,
  Trash2,
  Users,
  XCircle,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useTranslatedTexts } from "../hooks/useTranslatedTexts";
import type { Cart, Order, UserProfile } from "../lib/api";
import { downloadEBillImage, ebillFromOrder, type EBillData } from "../lib/ebill";
import { translateDietLabel } from "../lib/i18n";
import { PAGE_STRINGS, trAllergen, trCity, trOrderStatus } from "../lib/i18nEnums";
import { useLanguage } from "../lib/LanguageContext";
import EBillModal from "./EBillModal";
import OrderStageDotMatrix from "./OrderStageDotMatrix";

interface Props {
  cart: Cart;
  activeOrder: Order | null;
  orders?: Order[];
  profile?: UserProfile;
  authToken?: string | null;
  busy: boolean;
  reorderingOrderId?: string | null;
  onUpdateQty: (dishId: string, quantity: number) => void;
  onPreviewInChat: () => void;
  onCancelOrder: (orderId: string) => void;
  onReorderOrder?: (order: Order) => void;
  onNavigate?: (path: string) => void;
}

function formatOrderTimestamp(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "";
  const now = new Date();
  const timeStr = dt.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const sameDay =
    dt.getFullYear() === now.getFullYear() &&
    dt.getMonth() === now.getMonth() &&
    dt.getDate() === now.getDate();
  if (sameDay) return `Today, ${timeStr}`;
  const dateStr = dt.toLocaleDateString([], { month: "short", day: "numeric" });
  return `${dateStr}, ${timeStr}`;
}

function statusPillClasses(status: string): string {
  if (status === "DELIVERED") {
    return "border-emerald-400/30 bg-emerald-500/15 text-emerald-300";
  }
  if (status === "CANCELLED") {
    return "border-red-400/25 bg-red-500/12 text-red-300/90";
  }
  return "border-[#FC8019]/35 bg-[#FC8019]/15 text-[#FFD1B3]";
}

export default function CartDrawer({
  cart,
  activeOrder,
  orders = [],
  profile,
  authToken,
  busy,
  reorderingOrderId = null,
  onUpdateQty,
  onPreviewInChat,
  onCancelOrder,
  onReorderOrder,
  onNavigate,
}: Props) {
  const [tab, setTab] = useState<"cart" | "orders">("cart");
  const [previewBill, setPreviewBill] = useState<EBillData | null>(null);
  const [expandedGroupOrderId, setExpandedGroupOrderId] = useState<string | null>(null);
  const reducedMotion = Boolean(useReducedMotion());
  const { language, t } = useLanguage();
  const ps = PAGE_STRINGS[language];
  const dynamicTexts = [
    cart.restaurant_name,
    ...cart.items.map((i) => i.name),
    activeOrder?.restaurant_name,
    ...orders.flatMap((o) => [o.restaurant_name, ...o.items.map((it) => it.dish_name ?? it.name)]),
  ];
  const { tr } = useTranslatedTexts(dynamicTexts, language, authToken);
  const itemCount = cart.items.reduce((sum, i) => sum + i.quantity, 0);
  const showLiveTracker = Boolean(
    activeOrder &&
      activeOrder.status !== "CANCELLED" &&
      !(activeOrder.status === "DELIVERED" && cart.items.length > 0),
  );

  const guardrailsCard = profile ? (
    <div className="rounded-xl border border-emerald-400/20 bg-emerald-500/[0.06] p-3">
      <p className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-emerald-300">
        <ShieldCheck className="h-3.5 w-3.5" />
        {t.guardrailsActive}
      </p>
      <div className="flex flex-wrap gap-1.5">
        <span className="rounded-full border border-white/[0.08] bg-black/30 px-2.5 py-0.5 text-[11px] text-white/80">
          {trCity(profile.city, language)}
        </span>
        <span className="rounded-full border border-emerald-400/25 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] capitalize text-emerald-200">
          {translateDietLabel(profile.diet, t)}
        </span>
        {profile.allergens.map((allergen) => (
          <span
            key={allergen}
            className="rounded-full border border-red-400/25 bg-red-500/10 px-2.5 py-0.5 text-[11px] text-red-200"
          >
            {ps.noPrefix} {trAllergen(allergen, language)}
          </span>
        ))}
        <span className="rounded-full border border-white/[0.08] bg-black/30 px-2.5 py-0.5 font-mono text-[11px] tabular-nums text-white/80">
          ≤ ₹{profile.default_budget}
        </span>
      </div>
    </div>
  ) : null;

  const liveTrackerSection =
    showLiveTracker && activeOrder ? (
      <div
        className={cart.items.length > 0 ? "mt-4 border-t border-white/[0.08] pt-4" : ""}
      >
        <div className="flex items-center justify-between pb-2">
          <h3 className="text-xs font-semibold tracking-tight text-white">
            {t.liveOrderTracker}
          </h3>
          <AnimatePresence mode="wait">
            <motion.span
              key={activeOrder.status}
              initial={reducedMotion ? false : { opacity: 0, y: -3 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reducedMotion ? undefined : { opacity: 0, y: 3 }}
              transition={{ duration: 0.2 }}
              className={`rounded-full border px-2.5 py-0.5 text-[10.5px] font-medium ${statusPillClasses(activeOrder.status)}`}
            >
              {trOrderStatus(activeOrder.status, language)}
            </motion.span>
          </AnimatePresence>
        </div>

        <p className="font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
          {activeOrder.order_id} · {tr(activeOrder.restaurant_name)} · ₹{activeOrder.total}
        </p>

        <ol className="mt-2.5 space-y-0">
          {activeOrder.timeline.map((step, idx) => {
            const visualState =
              step.state === "completed"
                ? "completed"
                : step.state === "current"
                  ? "active"
                  : "upcoming";
            const isLast = idx === activeOrder.timeline.length - 1;
            const connectorFilled = step.state === "completed";
            return (
              <li key={step.status} className="relative flex items-start gap-2.5 text-[11px]">
                <div className="flex shrink-0 flex-col items-center">
                  <OrderStageDotMatrix
                    status={step.status}
                    state={visualState}
                    size="sm"
                    orderId={activeOrder.order_id}
                  />
                  {!isLast ? (
                    <span
                      className="relative my-0.5 block h-2.5 w-[2px] overflow-hidden rounded-full bg-white/12"
                      aria-hidden="true"
                    >
                      <motion.span
                        className="absolute inset-0 origin-top rounded-full bg-gradient-to-b from-emerald-400 to-[#FF6B00]"
                        initial={false}
                        animate={{ scaleY: connectorFilled ? 1 : 0 }}
                        transition={
                          reducedMotion
                            ? { duration: 0 }
                            : { duration: 0.45, ease: [0.22, 1, 0.36, 1] }
                        }
                      />
                    </span>
                  ) : null}
                </div>
                <span
                  className={`leading-4 ${
                    step.state === "upcoming"
                      ? "text-[var(--text-muted)]"
                      : step.state === "current"
                        ? "font-semibold text-white"
                        : "font-medium text-emerald-200/90"
                  }`}
                >
                  {trOrderStatus(step.status, language)}
                </span>
              </li>
            );
          })}
        </ol>

        {activeOrder.can_cancel ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => onCancelOrder(activeOrder.order_id)}
            className="mt-3 inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-full border border-red-400/30 bg-red-500/10 px-3 py-1.5 text-xs font-medium text-red-200 transition hover:bg-red-500/20 disabled:opacity-50"
          >
            <XCircle className="h-3.5 w-3.5" />
            {t.cancelOrder}
          </button>
        ) : null}
      </div>
    ) : null;

  return (
    <div className="glass-panel flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl p-4">
      <div className="shrink-0 border-b border-white/[0.08] pb-3">
        <div
          className="grid grid-cols-2 gap-1 rounded-xl border border-white/[0.07] bg-black/30 p-1"
          role="tablist"
          aria-label="Cart and order history"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === "cart"}
            onClick={() => setTab("cart")}
            className={`inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
              tab === "cart"
                ? "bg-white/[0.10] text-white shadow-sm"
                : "text-[var(--text-muted)] hover:text-white"
            }`}
          >
            <ShoppingBag className="h-3.5 w-3.5 text-[#FC8019]" />
            <span>{t.cartAndLive}</span>
            {itemCount > 0 ? (
              <span className="rounded-full bg-[#FC8019]/25 px-1.5 font-mono text-[10px] tabular-nums text-[#FFD1B3]">
                {itemCount}
              </span>
            ) : null}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={tab === "orders"}
            onClick={() => setTab("orders")}
            className={`inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
              tab === "orders"
                ? "bg-white/[0.10] text-white shadow-sm"
                : "text-[var(--text-muted)] hover:text-white"
            }`}
          >
            <ReceiptText className="h-3.5 w-3.5 text-[#FFB088]" />
            <span>
              {t.orders} ({orders.length})
            </span>
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto pt-3">
        {tab === "cart" ? (
          <>
            {cart.items.length === 0 ? (
              showLiveTracker ? (
                <div className="flex flex-col gap-3">
                  {liveTrackerSection}
                  {guardrailsCard}
                </div>
              ) : (
                <div className="flex h-full flex-col justify-between gap-3">
                  <div className="my-auto py-2 text-center">
                    <div className="mx-auto mb-2.5 flex h-10 w-10 items-center justify-center rounded-full border border-white/[0.08] bg-white/[0.04] text-[#FC8019]">
                      <ShoppingBag className="h-4 w-4" />
                    </div>
                    <p className="text-sm font-medium text-white">{t.cartEmptyTitle}</p>
                    <p className="mx-auto mt-1 max-w-[230px] text-xs leading-relaxed text-[var(--text-muted)]">
                      {t.cartEmptyDesc}
                    </p>
                  </div>
                  {guardrailsCard}
                </div>
              )
            ) : (
              <>
                <div className="space-y-3">
                <div>
                  <p className="text-xs font-semibold text-white">{tr(cart.restaurant_name ?? "")}</p>
                  <p className="mt-0.5 flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
                    <Clock className="h-3 w-3 text-[#FC8019]" />
                    <span className="font-mono tabular-nums">
                      ETA ~{cart.estimated_eta_minutes} {t.minUnit}
                    </span>{" "}
                    · {t.freeDelivery}
                  </p>
                </div>

                <ul className="space-y-2">
                  {cart.items.map((item) => (
                    <li
                      key={item.dish_id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-black/25 p-2.5"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-xs font-medium text-white">{tr(item.name)}</p>
                        <p className="font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                          ₹{item.unit_price} · {item.dish_id}
                        </p>
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => onUpdateQty(item.dish_id, item.quantity - 1)}
                          className="cursor-pointer rounded-md border border-white/10 p-1 text-[var(--text-muted)] hover:bg-white/10 hover:text-white"
                          aria-label={`Decrease quantity of ${item.name}`}
                        >
                          {item.quantity === 1 ? (
                            <Trash2 className="h-3 w-3 text-red-400" />
                          ) : (
                            <Minus className="h-3 w-3" />
                          )}
                        </button>
                        <span className="w-5 text-center font-mono text-xs font-semibold tabular-nums text-white">
                          {item.quantity}
                        </span>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => onUpdateQty(item.dish_id, item.quantity + 1)}
                          className="cursor-pointer rounded-md border border-white/10 p-1 text-[var(--text-muted)] hover:bg-white/10 hover:text-white"
                          aria-label={`Increase quantity of ${item.name}`}
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>

                {cart.budget_warning ? (
                  <p className="rounded-lg border border-[#FC8019]/35 bg-[#FC8019]/10 px-2.5 py-1.5 text-[11px] text-[#FFD1B3]">
                    {cart.budget_warning}
                  </p>
                ) : null}

                <div className="flex items-center justify-between border-t border-white/[0.08] pt-3 text-sm font-semibold">
                  <span className="text-[var(--text-muted)]">{t.total}</span>
                  <span className="font-mono text-base tabular-nums text-[#FC8019]">
                    ₹{cart.total}
                  </span>
                </div>

                <button
                  type="button"
                  disabled={busy}
                  onClick={onPreviewInChat}
                  className="w-full cursor-pointer rounded-full bg-gradient-to-r from-[#FF5200] to-[#FC8019] px-3 py-2.5 text-xs font-semibold text-white shadow-[0_8px_22px_-10px_rgba(255,82,0,0.7)] transition hover:brightness-110 disabled:opacity-50"
                >
                  {t.previewTrustReceipt}
                </button>
                </div>
                {liveTrackerSection}
              </>
            )}
          </>
        ) : orders.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center py-8 text-center">
            <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-full border border-white/[0.08] bg-white/[0.04] text-[#FFB088]">
              <ReceiptText className="h-4 w-4" />
            </div>
            <p className="text-sm font-medium text-white">{t.noOrdersTitle}</p>
            <p className="mx-auto mt-1 max-w-[220px] text-xs leading-relaxed text-[var(--text-muted)]">
              {t.noOrdersDesc}
            </p>
          </div>
        ) : (
          <ul className="space-y-2.5">
            {orders.map((order) => {
              const isReordering = reorderingOrderId === order.order_id;
              const groupInfo = order.group_info?.is_group ? order.group_info : null;
              const isGroupExpanded = expandedGroupOrderId === order.order_id;
              return (
                <li
                  key={order.order_id}
                  className="rounded-xl border border-white/[0.08] bg-black/25 p-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="truncate text-xs font-semibold text-white">
                          {tr(order.restaurant_name)}
                        </p>
                        {groupInfo ? (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#FC8019]/40 bg-[#FC8019]/15 px-2 py-0.5 text-[9.5px] font-semibold text-[#FFD1B3]">
                            <Users className="h-2.5 w-2.5" />
                            Group
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-0.5 text-[10.5px] text-[var(--text-muted)]">
                        {formatOrderTimestamp(order.placed_at)}
                        {groupInfo ? ` · Table ${groupInfo.code}` : ""}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[9.5px] font-semibold tracking-wide ${statusPillClasses(order.status)}`}
                      >
                        {trOrderStatus(order.status, language)}
                      </span>
                      <span className="font-mono text-xs font-semibold tabular-nums text-[#FC8019]">
                        ₹{order.total}
                      </span>
                      {groupInfo?.is_participant_view && groupInfo.your_share !== undefined ? (
                        <span className="font-mono text-[9.5px] font-medium tabular-nums text-[#FFD1B3]">
                          Your share ₹{groupInfo.your_share}
                        </span>
                      ) : null}
                    </div>
                  </div>

                  {order.items.length > 0 ? (
                    <ul className="mt-2.5 space-y-1 border-t border-white/[0.06] pt-2">
                      {order.items.map((item) => (
                        <li
                          key={`${order.order_id}-${item.dish_id}`}
                          className="flex items-start justify-between gap-2 text-[11px]"
                        >
                          <span className="min-w-0 break-words text-white/85">
                            {item.quantity}× {tr(item.dish_name ?? item.name)}
                          </span>
                          <span className="shrink-0 font-mono tabular-nums text-[var(--text-muted)]">
                            ₹{item.line_total}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : null}

                  {groupInfo ? (
                    <div className="mt-2 border-t border-white/[0.06] pt-2">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedGroupOrderId(isGroupExpanded ? null : order.order_id)
                        }
                        className="flex w-full cursor-pointer items-center justify-between rounded-lg bg-white/[0.03] px-2.5 py-1.5 text-[10.5px] font-medium text-[#FFD1B3] transition hover:bg-white/[0.07]"
                      >
                        <span>
                          Group split details ({groupInfo.members.length} people)
                        </span>
                        <ChevronDown
                          className={`h-3.5 w-3.5 transition ${isGroupExpanded ? "rotate-180" : ""}`}
                        />
                      </button>

                      {isGroupExpanded ? (
                        <div className="mt-2 space-y-2 rounded-lg border border-white/[0.07] bg-black/30 p-2.5 text-[11px]">
                          <div className="space-y-1">
                            {groupInfo.members.map((m) => (
                              <div
                                key={m.display_name}
                                className="flex items-center justify-between gap-2"
                              >
                                <span className="text-white/85">
                                  {m.display_name}
                                  {m.is_host ? (
                                    <span className="ml-1 text-[9.5px] text-white/45">Host</span>
                                  ) : null}
                                </span>
                                <span className="font-mono font-semibold tabular-nums text-[#FFB088]">
                                  ₹{m.amount_due}
                                </span>
                              </div>
                            ))}
                          </div>
                          {groupInfo.item_splits?.length ? (
                            <div className="space-y-1 border-t border-dashed border-white/10 pt-2 text-[10px] text-[var(--text-muted)]">
                              {groupInfo.item_splits.map((sp, idx) => (
                                <p key={`${sp.dish_name}-${idx}`}>
                                  <span className="text-white/80">
                                    {sp.quantity}× {sp.dish_name}:
                                  </span>{" "}
                                  {sp.shared_with
                                    .map((w) => `${w.display_name} ₹${w.share_amount}`)
                                    .join(", ")}
                                </p>
                              ))}
                            </div>
                          ) : null}
                          {onNavigate ? (
                            <button
                              type="button"
                              onClick={() => onNavigate(`/group/${groupInfo.code}`)}
                              className="mt-1 inline-flex cursor-pointer items-center gap-1 text-[10.5px] font-medium text-[#FC8019] hover:underline"
                            >
                              Open group live tracker →
                            </button>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-white/[0.06] pt-2.5">
                    <button
                      type="button"
                      onClick={() => setPreviewBill(ebillFromOrder(order))}
                      className="inline-flex cursor-pointer items-center justify-center gap-1 rounded-full border border-white/15 bg-white/[0.05] px-2.5 py-1.5 text-[11px] font-medium text-white/90 transition hover:border-[#FC8019]/45 hover:bg-white/[0.10]"
                    >
                      <FileText className="h-3 w-3 text-[#FFB088]" />
                      {t.viewEBill}
                    </button>
                    <button
                      type="button"
                      onClick={() => downloadEBillImage(ebillFromOrder(order))}
                      aria-label={`${t.downloadEBill} ${order.order_id}`}
                      title={t.downloadEBill}
                      className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full border border-white/15 bg-white/[0.05] text-white/80 transition hover:border-[#FC8019]/45 hover:text-[#FFB088]"
                    >
                      <Download className="h-3 w-3" />
                    </button>
                    {onReorderOrder ? (
                      <button
                        type="button"
                        disabled={busy || isReordering}
                        onClick={() => onReorderOrder(order)}
                        className="inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full border border-[#FC8019]/35 bg-[#FC8019]/12 px-3 py-1.5 text-[11px] font-semibold text-[#FFD1B3] transition hover:border-[#FC8019]/60 hover:bg-[#FC8019]/20 disabled:opacity-50"
                      >
                        <RotateCcw className="h-3 w-3" />
                        {isReordering ? t.checking : t.reorder}
                      </button>
                    ) : null}
                    {order.can_cancel ? (
                      <button
                        type="button"
                        disabled={busy || isReordering}
                        onClick={() => onCancelOrder(order.order_id)}
                        className="inline-flex cursor-pointer items-center justify-center gap-1 rounded-full border border-red-400/30 bg-red-500/10 px-3 py-1.5 text-[11px] font-medium text-red-200 transition hover:bg-red-500/20 disabled:opacity-50"
                      >
                        <XCircle className="h-3 w-3" />
                        {t.cancel}
                      </button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <EBillModal bill={previewBill} onClose={() => setPreviewBill(null)} />
    </div>
  );
}
