import { Clock, Minus, Plus, ShieldCheck, ShoppingBag, Trash2, XCircle } from "lucide-react";
import type { Cart, Order, UserProfile } from "../lib/api";

interface Props {
  cart: Cart;
  activeOrder: Order | null;
  profile?: UserProfile;
  busy: boolean;
  onUpdateQty: (dishId: string, quantity: number) => void;
  onPreviewInChat: () => void;
  onCancelOrder: (orderId: string) => void;
}

export default function CartDrawer({
  cart,
  activeOrder,
  profile,
  busy,
  onUpdateQty,
  onPreviewInChat,
  onCancelOrder,
}: Props) {
  const itemCount = cart.items.reduce((sum, i) => sum + i.quantity, 0);

  return (
    <div className="glass-panel flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl p-4">
      <div className="flex shrink-0 items-center justify-between border-b border-white/[0.08] pb-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold tracking-tight text-white">
          <ShoppingBag className="h-4 w-4 text-[#FC8019]" />
          Live cart
        </h2>
        {itemCount > 0 ? (
          <span className="font-mono text-xs tabular-nums text-[var(--text-muted)]">
            {itemCount} {itemCount === 1 ? "item" : "items"}
          </span>
        ) : null}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto pt-3">
        {cart.items.length === 0 ? (
          <div className="flex h-full flex-col justify-between gap-4">
            <div className="my-auto py-4 text-center">
              <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full border border-white/[0.08] bg-white/[0.04] text-[#FC8019]">
                <ShoppingBag className="h-4 w-4" />
              </div>
              <p className="text-sm font-medium text-white">Your cart is empty</p>
              <p className="mx-auto mt-1 max-w-[230px] text-xs leading-relaxed text-[var(--text-muted)]">
                Ask Genie to compare dishes, then pick one to build a verified Trust Receipt.
              </p>
            </div>

            {profile ? (
              <div className="rounded-xl border border-emerald-400/20 bg-emerald-500/[0.06] p-3">
                <p className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-emerald-300">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Safety guardrails active
                </p>
                <div className="flex flex-wrap gap-1.5">
                  <span className="rounded-full border border-white/[0.08] bg-black/30 px-2.5 py-0.5 text-[11px] text-white/80">
                    {profile.city}
                  </span>
                  <span className="rounded-full border border-emerald-400/25 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] capitalize text-emerald-200">
                    {profile.diet}
                  </span>
                  {profile.allergens.map((allergen) => (
                    <span
                      key={allergen}
                      className="rounded-full border border-red-400/25 bg-red-500/10 px-2.5 py-0.5 text-[11px] text-red-200"
                    >
                      no {allergen.replace("_", " ")}
                    </span>
                  ))}
                  <span className="rounded-full border border-white/[0.08] bg-black/30 px-2.5 py-0.5 font-mono text-[11px] tabular-nums text-white/80">
                    ≤ ₹{profile.default_budget}
                  </span>
                </div>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="space-y-3">
            <div>
              <p className="text-xs font-semibold text-white">{cart.restaurant_name}</p>
              <p className="mt-0.5 flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
                <Clock className="h-3 w-3 text-[#FC8019]" />
                <span className="font-mono tabular-nums">ETA ~{cart.estimated_eta_minutes} min</span>{" "}
                · free delivery
              </p>
            </div>

            <ul className="space-y-2">
              {cart.items.map((item) => (
                <li
                  key={item.dish_id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-black/25 p-2.5"
                >
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium text-white">{item.name}</p>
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
              <span className="text-[var(--text-muted)]">Total</span>
              <span className="font-mono text-base tabular-nums text-[#FC8019]">₹{cart.total}</span>
            </div>

            <button
              type="button"
              disabled={busy}
              onClick={onPreviewInChat}
              className="w-full cursor-pointer rounded-full bg-gradient-to-r from-[#FF5200] to-[#FC8019] px-3 py-2.5 text-xs font-semibold text-white shadow-[0_8px_22px_-10px_rgba(255,82,0,0.7)] transition hover:brightness-110 disabled:opacity-50"
            >
              Preview Trust Receipt
            </button>
          </div>
        )}

        {activeOrder ? (
          <div className="mt-4 border-t border-white/[0.08] pt-4">
            <div className="flex items-center justify-between pb-2">
              <h3 className="text-xs font-semibold tracking-tight text-white">Live order tracker</h3>
              <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[10.5px] font-medium text-emerald-300">
                {activeOrder.status.replace(/_/g, " ")}
              </span>
            </div>

            <p className="font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
              {activeOrder.order_id} · {activeOrder.restaurant_name} · ₹{activeOrder.total}
            </p>

            <ol className="mt-2.5 space-y-1.5">
              {activeOrder.timeline.map((step) => (
                <li key={step.status} className="flex items-center gap-2.5 text-[11px]">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      step.state === "completed"
                        ? "bg-emerald-400"
                        : step.state === "current"
                          ? "bg-[#FC8019] ring-4 ring-[#FC8019]/20"
                          : "bg-white/20"
                    }`}
                  />
                  <span
                    className={
                      step.state === "upcoming"
                        ? "text-[var(--text-muted)]"
                        : "font-medium text-white"
                    }
                  >
                    {step.status.replace(/_/g, " ")}
                  </span>
                </li>
              ))}
            </ol>

            {activeOrder.can_cancel ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => onCancelOrder(activeOrder.order_id)}
                className="mt-3 inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-full border border-red-400/30 bg-red-500/10 px-3 py-1.5 text-xs font-medium text-red-200 transition hover:bg-red-500/20"
              >
                <XCircle className="h-3.5 w-3.5" />
                Cancel order
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
