import { Clock, Minus, Plus, ShoppingBag, Trash2, XCircle } from "lucide-react";
import type { Cart, Order } from "../lib/api";

interface Props {
  cart: Cart;
  activeOrder: Order | null;
  busy: boolean;
  onUpdateQty: (dishId: string, quantity: number) => void;
  onPreviewInChat: () => void;
  onCancelOrder: (orderId: string) => void;
}

export default function CartDrawer({
  cart,
  activeOrder,
  busy,
  onUpdateQty,
  onPreviewInChat,
  onCancelOrder,
}: Props) {
  return (
    <aside className="flex flex-col gap-4">
      <div className="glass-panel rounded-2xl p-4">
        <div className="flex items-center justify-between border-b border-white/[0.08] pb-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
            <ShoppingBag className="h-4 w-4 text-[#FC8019]" />
            Live cart
          </h2>
          {cart.items.length > 0 ? (
            <span className="text-xs text-[var(--text-muted)]">
              {(() => {
                const count = cart.items.reduce((sum, i) => sum + i.quantity, 0);
                return `${count} ${count === 1 ? "item" : "items"}`;
              })()}
            </span>
          ) : null}
        </div>

        {cart.items.length === 0 ? (
          <p className="py-6 text-center text-xs text-[var(--text-muted)]">
            Your cart is empty. Ask Genie for something spicy, Jain, or under ₹300.
          </p>
        ) : (
          <div className="mt-3 space-y-3">
            <div>
              <p className="text-xs font-semibold text-[var(--text-primary)]">
                {cart.restaurant_name}
              </p>
              <p className="flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
                <Clock className="h-3 w-3" />
                ETA ~{cart.estimated_eta_minutes} min · free delivery
              </p>
            </div>

            <ul className="space-y-2">
              {cart.items.map((item) => (
                <li
                  key={item.dish_id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-white/8 bg-black/20 p-2.5"
                >
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium text-[var(--text-primary)]">
                      {item.name}
                    </p>
                    <p className="text-[11px] text-[var(--text-muted)]">
                      ₹{item.unit_price} · <code>{item.dish_id}</code>
                    </p>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onUpdateQty(item.dish_id, item.quantity - 1)}
                      className="cursor-pointer rounded-md border border-white/10 p-1 text-[var(--text-muted)] hover:bg-white/10 hover:text-[var(--text-primary)]"
                      aria-label={`Decrease quantity of ${item.name}`}
                    >
                      {item.quantity === 1 ? (
                        <Trash2 className="h-3 w-3 text-red-300" />
                      ) : (
                        <Minus className="h-3 w-3" />
                      )}
                    </button>
                    <span className="w-5 text-center text-xs font-semibold text-[var(--text-primary)]">
                      {item.quantity}
                    </span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onUpdateQty(item.dish_id, item.quantity + 1)}
                      className="cursor-pointer rounded-md border border-white/10 p-1 text-[var(--text-muted)] hover:bg-white/10 hover:text-[var(--text-primary)]"
                      aria-label={`Increase quantity of ${item.name}`}
                    >
                      <Plus className="h-3 w-3" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>

            {cart.budget_warning ? (
              <p className="rounded-lg border border-amber-400/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
                {cart.budget_warning}
              </p>
            ) : null}

            <div className="flex items-center justify-between border-t border-white/10 pt-3 text-sm font-semibold">
              <span className="text-[var(--text-muted)]">Total</span>
              <span className="font-mono text-base tabular-nums text-[#FC8019]">₹{cart.total}</span>
            </div>

            <button
              type="button"
              disabled={busy}
              onClick={onPreviewInChat}
              className="w-full cursor-pointer rounded-xl bg-gradient-to-r from-[#FF5200] to-[#FC8019] px-3 py-2.5 text-xs font-semibold text-white shadow-[0_8px_22px_-10px_rgba(255,82,0,0.7)] transition hover:brightness-110 disabled:opacity-50"
            >
              Preview Trust Receipt
            </button>
          </div>
        )}
      </div>

      {activeOrder ? (
        <div className="glass-panel rounded-2xl p-4">
          <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">Live order tracker</h3>
            <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
              {activeOrder.status.replace(/_/g, " ")}
            </span>
          </div>

          <p className="mt-2 text-xs text-[var(--text-muted)]">
            <code>{activeOrder.order_id}</code> · {activeOrder.restaurant_name} · ₹
            {activeOrder.total}
          </p>

          <ol className="mt-3 space-y-2">
            {activeOrder.timeline.map((step) => (
              <li key={step.status} className="flex items-center gap-2.5 text-xs">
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
                      : "font-medium text-[var(--text-primary)]"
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
              className="mt-3 inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-red-400/30 bg-red-500/10 px-3 py-1.5 text-xs font-medium text-red-200 transition hover:bg-red-500/20"
            >
              <XCircle className="h-3.5 w-3.5" />
              Cancel order
            </button>
          ) : null}
        </div>
      ) : null}
    </aside>
  );
}
