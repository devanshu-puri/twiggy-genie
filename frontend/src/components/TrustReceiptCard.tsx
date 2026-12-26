import { useState } from "react";
import { AlertTriangle, Check, CheckCircle2, Copy, ShieldAlert, ShieldCheck, X } from "lucide-react";
import type { TrustReceiptPayload } from "../lib/api";
import { useLanguage } from "../lib/LanguageContext";
import LiquidGlassButton from "./LiquidGlassButton";

interface Props {
  receipt: TrustReceiptPayload;
  highValueStep: number;
  isActive: boolean;
  busy: boolean;
  onConfirm: (confirmationId: string) => void;
  onCancel: () => void;
}

function padQty(qty: number): string {
  return String(qty).padStart(2, "0");
}

function buildPlainTextReceipt(receipt: TrustReceiptPayload): string {
  const width = 38;
  const rule = "-".repeat(width);
  const center = (s: string) => {
    const trimmed = s.slice(0, width);
    const pad = Math.max(0, Math.floor((width - trimmed.length) / 2));
    return `${" ".repeat(pad)}${trimmed}`;
  };
  const row = (left: string, right: string) => {
    const space = Math.max(1, width - left.length - right.length);
    return `${left.slice(0, width - right.length - 1)}${" ".repeat(space)}${right}`;
  };

  const lines = [
    center("TWIGGY GENIE"),
    center(receipt.restaurant_name.toUpperCase()),
    center("TRUST RECEIPT"),
    rule,
    `REF : ${receipt.confirmation_id}`,
    `ADDR: ${receipt.delivery_address.slice(0, width - 6)}`,
    `ETA : ~${receipt.estimated_eta_minutes} min`,
    rule,
    row("QTY ITEM", "AMT"),
    rule,
  ];
  for (const item of receipt.items) {
    const label = `${padQty(item.quantity)} ${item.name} (${item.dish_id})`;
    lines.push(row(label, `INR ${item.line_total}`));
  }
  lines.push(
    rule,
    row("SUBTOTAL", `INR ${receipt.subtotal}`),
    row("DELIVERY", `INR ${receipt.delivery_fee}`),
    row("TOTAL", `INR ${receipt.total}`),
    rule,
    center("SAFETY VERIFIED IN CODE"),
  );
  return lines.join("\n");
}

const SERRATED_TOP_STYLE = {
  backgroundImage:
    "linear-gradient(-45deg, #f7f4ec 6px, transparent 0), linear-gradient(45deg, #f7f4ec 6px, transparent 0)",
  backgroundSize: "12px 12px",
  backgroundRepeat: "repeat-x",
} as const;

const SERRATED_BOTTOM_STYLE = {
  backgroundImage:
    "linear-gradient(135deg, #f7f4ec 6px, transparent 0), linear-gradient(-135deg, #f7f4ec 6px, transparent 0)",
  backgroundSize: "12px 12px",
  backgroundRepeat: "repeat-x",
} as const;

export default function TrustReceiptCard({
  receipt,
  highValueStep,
  isActive,
  busy,
  onConfirm,
  onCancel,
}: Props) {
  const [copied, setCopied] = useState(false);
  const { t } = useLanguage();
  const needsSecondConfirm = receipt.requires_high_value_reconfirm && highValueStep >= 2;

  const handleCopyText = async () => {
    try {
      await navigator.clipboard.writeText(buildPlainTextReceipt(receipt));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard unavailable in restricted browser context
    }
  };

  return (
    <div className="mt-3 w-full max-w-sm">
      {/* Serrated thermal top edge */}
      <div className="h-2.5 w-full" style={SERRATED_TOP_STYLE} aria-hidden="true" />
      <div
        className="h-[3px] w-full bg-gradient-to-r from-[#10B981] via-[#FC8019] to-[#FF5200]"
        aria-hidden="true"
      />

      <div className="bg-[#f7f4ec] px-4 py-4 font-mono text-[#1a1b1e] shadow-2xl shadow-black/50 sm:px-5">
        {/* Centered store header */}
        <div className="text-center">
          <p className="text-[11px] font-semibold tracking-[0.22em] text-[#5c594f]">
            TWIGGY GENIE
          </p>
          <h3 className="mt-1 text-base font-bold uppercase tracking-wide text-[#111214]">
            {receipt.restaurant_name}
          </h3>
          <p className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
            <ShieldCheck className="h-3.5 w-3.5" />
            Verified Trust Receipt
          </p>
        </div>

        {/* Meta info */}
        <div className="mt-3 border-t border-dashed border-black/25 pt-2.5 text-[11px] leading-relaxed text-[#3c3a34]">
          <div className="flex justify-between gap-2">
            <span className="shrink-0 text-[#6d695f]">REF</span>
            <span className="truncate font-semibold text-[#1a1b1e]">{receipt.confirmation_id}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="shrink-0 text-[#6d695f]">ADDR</span>
            <span className="min-w-0 break-words text-right font-medium text-[#1a1b1e]">
              {receipt.delivery_address}
            </span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="shrink-0 text-[#6d695f]">ETA</span>
            <span className="font-semibold text-[#1a1b1e]">~{receipt.estimated_eta_minutes} min</span>
          </div>
        </div>

        {/* Itemized QTY / ITEM / AMT table */}
        <div className="mt-3 border-t border-dashed border-black/25 pt-2.5">
          <div className="grid grid-cols-[2.2rem_1fr_auto] gap-2 border-b border-dashed border-black/20 pb-1 text-[10px] font-semibold tracking-wider text-[#6d695f]">
            <span>QTY</span>
            <span>ITEM</span>
            <span className="text-right">AMT</span>
          </div>
          <ul className="mt-2 space-y-1.5 text-xs tabular-nums">
            {receipt.items.map((item) => (
              <li key={item.dish_id} className="grid grid-cols-[2.2rem_1fr_auto] items-start gap-2">
                <span className="font-semibold text-[#3c3a34]">{padQty(item.quantity)}</span>
                <span className="min-w-0 break-words leading-snug text-[#111214]">
                  {item.name}{" "}
                  <span className="text-[10px] text-[#6d695f]">({item.dish_id})</span>
                </span>
                <span className="shrink-0 text-right font-semibold text-[#111214]">
                  ₹{item.line_total}
                </span>
              </li>
            ))}
          </ul>
        </div>

        {/* Totals */}
        <div className="mt-3 space-y-1 border-t border-dashed border-black/25 pt-2.5 text-xs tabular-nums">
          <div className="flex justify-between text-[#524f46]">
            <span>SUBTOTAL</span>
            <span>₹{receipt.subtotal}</span>
          </div>
          <div className="flex justify-between text-[#524f46]">
            <span>DELIVERY</span>
            <span>{receipt.delivery_fee === 0 ? "₹0 (FREE)" : `₹${receipt.delivery_fee}`}</span>
          </div>
          <div className="flex justify-between border-t border-dashed border-black/30 pt-2 text-sm font-bold text-[#111214]">
            <span>TOTAL</span>
            <span>₹{receipt.total}</span>
          </div>
        </div>

        {/* Scannable policy checks footer */}
        {receipt.trust_receipt?.checks?.length ? (
          <div className="mt-3 border-t border-dashed border-black/25 pt-2.5">
            <p className="mb-1.5 text-[10px] font-semibold tracking-wider text-[#6d695f]">
              SAFETY CHECKS
            </p>
            <ul className="space-y-1 text-[10.5px] leading-snug">
              {receipt.trust_receipt.checks.map((check) => (
                <li key={check.name} className="flex items-start gap-1.5">
                  {check.passed ? (
                    <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0 text-emerald-700" />
                  ) : (
                    <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-amber-700" />
                  )}
                  <span className="min-w-0 break-words text-[#2d2b26]">
                    <span className="font-semibold">{check.name}:</span> {check.detail}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {receipt.requires_high_value_reconfirm ? (
          <div className="mt-3 flex items-start gap-1.5 rounded-md border border-amber-600/40 bg-amber-100 p-2 text-[10.5px] font-medium text-amber-950">
            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" />
            <span>
              {needsSecondConfirm
                ? "Final step: confirm a second time to place this order over ₹2,000."
                : "Order exceeds ₹2,000 — two explicit confirmations are required."}
            </span>
          </div>
        ) : null}

        {/* Actions */}
        <div className="mt-3.5 border-t border-dashed border-black/25 pt-3 font-sans">
          {isActive ? (
            <div className="flex flex-wrap items-center gap-2">
              <LiquidGlassButton
                shape="pill"
                variant="light-brand"
                disabled={busy || !isActive}
                onClick={() => onConfirm(receipt.confirmation_id)}
                className="flex-1"
              >
                <ShieldCheck className="h-3.5 w-3.5 text-[#0B0C10]" />
                {busy
                  ? t.placing
                  : needsSecondConfirm
                    ? t.confirmAgain(receipt.total)
                    : t.confirmOrder(receipt.total)}
              </LiquidGlassButton>
              <button
                type="button"
                disabled={busy}
                onClick={onCancel}
                className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-black/20 bg-[#FDFBF7] px-3 py-2 text-xs font-medium text-[#3c3a34] transition hover:bg-white disabled:opacity-50"
              >
                <X className="h-3.5 w-3.5" />
                {t.cancel}
              </button>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <LiquidGlassButton
                shape="pill"
                variant="emerald"
                onClick={() => void handleCopyText()}
                title="Copy plain-text receipt"
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <ShieldCheck className="h-3.5 w-3.5" />}
                {copied ? t.copied : t.sealedAndVerified}
              </LiquidGlassButton>
              <button
                type="button"
                onClick={() => void handleCopyText()}
                className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium text-[#3c3a34] hover:bg-black/5"
              >
                <Copy className="h-3 w-3" />
                {t.copyText}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Serrated thermal bottom edge */}
      <div className="h-2.5 w-full" style={SERRATED_BOTTOM_STYLE} aria-hidden="true" />
    </div>
  );
}
