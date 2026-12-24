import { AlertTriangle, CheckCircle2, ShieldAlert, ShieldCheck, X } from "lucide-react";
import type { TrustReceiptPayload } from "../lib/api";

interface Props {
  receipt: TrustReceiptPayload;
  highValueStep: number;
  isActive: boolean;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export default function TrustReceiptCard({
  receipt,
  highValueStep,
  isActive,
  busy,
  onConfirm,
  onCancel,
}: Props) {
  const needsSecondConfirm = receipt.requires_high_value_reconfirm && highValueStep >= 2;

  return (
    <div className="mt-3 overflow-hidden rounded-2xl border border-emerald-400/25 bg-[#121821]/95 shadow-xl shadow-black/35">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-emerald-500/10 px-4 py-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-emerald-200">
          <ShieldCheck className="h-4 w-4 text-emerald-400" />
          Trust Receipt
        </div>
        <span className="rounded-md border border-white/10 bg-black/30 px-2 py-0.5 text-[11px] text-[var(--text-muted)]">
          <code>{receipt.confirmation_id}</code>
        </span>
      </div>

      <div className="space-y-3 px-4 py-3.5 text-sm">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="font-semibold text-[var(--text-primary)]">{receipt.restaurant_name}</p>
            <p className="text-xs text-[var(--text-muted)]">
              Delivering to {receipt.delivery_address} · ETA ~{receipt.estimated_eta_minutes} min
            </p>
          </div>
          <p className="text-base font-bold text-amber-300">₹{receipt.total}</p>
        </div>

        <ul className="space-y-1 border-y border-white/10 py-2.5 text-xs">
          {receipt.items.map((item) => (
            <li key={item.dish_id} className="flex items-center justify-between gap-2">
              <span className="text-[var(--text-primary)]">
                {item.quantity}× {item.name}{" "}
                <code className="text-[11px] text-[var(--text-muted)]">({item.dish_id})</code>
              </span>
              <span className="text-[var(--text-muted)]">₹{item.line_total}</span>
            </li>
          ))}
        </ul>

        {receipt.trust_receipt?.checks?.length ? (
          <ul className="space-y-1.5 text-xs">
            {receipt.trust_receipt.checks.map((check) => (
              <li key={check.name} className="flex items-start gap-2">
                {check.passed ? (
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                ) : (
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                )}
                <span>
                  <span className="font-medium text-[var(--text-primary)]">{check.name}:</span>{" "}
                  <span className="text-[var(--text-muted)]">{check.detail}</span>
                </span>
              </li>
            ))}
          </ul>
        ) : null}

        {receipt.requires_high_value_reconfirm ? (
          <div className="flex items-start gap-2 rounded-lg border border-amber-400/35 bg-amber-500/10 p-2.5 text-xs text-amber-200">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
            <span>
              {needsSecondConfirm
                ? "Final confirmation required: this order exceeds ₹2,000."
                : "Order exceeds ₹2,000. You will be asked to confirm twice before it is placed."}
            </span>
          </div>
        ) : null}

        {isActive ? (
          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={onConfirm}
              className={`inline-flex cursor-pointer items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition disabled:opacity-50 ${
                needsSecondConfirm
                  ? "bg-amber-400 text-[#111318] hover:bg-amber-300"
                  : "bg-emerald-500 text-[#071510] hover:bg-emerald-400"
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              {busy
                ? "Placing..."
                : needsSecondConfirm
                  ? `Confirm again (₹${receipt.total})`
                  : `Confirm order (₹${receipt.total})`}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={onCancel}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs font-medium text-[var(--text-muted)] transition hover:bg-white/10 hover:text-[var(--text-primary)]"
            >
              <X className="h-3.5 w-3.5" />
              Cancel preview
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
