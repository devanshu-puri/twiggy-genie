import { useEffect } from "react";
import { createPortal } from "react-dom";
import { Download, Printer, X } from "lucide-react";
import {
  downloadEBillImage,
  padEBillQty,
  printEBill,
  type EBillData,
} from "../lib/ebill";
import { trOrderStatus } from "../lib/i18nEnums";
import { useLanguage } from "../lib/LanguageContext";

interface Props {
  bill: EBillData | null;
  onClose: () => void;
}

const SERRATED_TOP_STYLE = {
  backgroundImage:
    "linear-gradient(-45deg, #FAF7F0 6px, transparent 0), linear-gradient(45deg, #FAF7F0 6px, transparent 0)",
  backgroundSize: "12px 12px",
  backgroundRepeat: "repeat-x",
} as const;

const SERRATED_BOTTOM_STYLE = {
  backgroundImage:
    "linear-gradient(135deg, #FAF7F0 6px, transparent 0), linear-gradient(-135deg, #FAF7F0 6px, transparent 0)",
  backgroundSize: "12px 12px",
  backgroundRepeat: "repeat-x",
} as const;

/**
 * Clean thermal e-Bill modal (strictly excludes Safety Checks, diet/allergen lines, and TTL).
 */
export default function EBillModal({ bill, onClose }: Props) {
  const { language, t } = useLanguage();

  useEffect(() => {
    if (!bill) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [bill, onClose]);

  if (!bill || typeof document === "undefined") return null;

  const statusKey = bill.status.toUpperCase().replace(/\s+/g, "_");

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${t.orderInvoice}: ${bill.orderId}`}
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90dvh] w-full max-w-sm flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-2 flex items-center justify-end">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close e-Bill"
            className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-white/15 bg-black/60 text-white/80 transition hover:bg-white/15 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto pr-0.5">
          {/* Serrated cream thermal receipt preview */}
          <div className="h-2.5 w-full" style={SERRATED_TOP_STYLE} aria-hidden="true" />
          <div
            className="h-[3px] w-full bg-gradient-to-r from-[#10B981] via-[#FC8019] to-[#FF5200]"
            aria-hidden="true"
          />

          <div className="bg-[#FAF7F0] px-5 py-4 font-mono text-[#1a1b1e] shadow-2xl shadow-black/60">
            <div className="text-center">
              <p className="text-[11px] font-bold tracking-[0.22em] text-[#5c594f]">
                TWIGGY GENIE
              </p>
              <p className="mt-0.5 text-[10px] font-semibold tracking-[0.14em] text-[#7b766b]">
                E-BILL / {t.orderInvoice.toUpperCase()}
              </p>
              <h3 className="mt-2 text-base font-bold uppercase tracking-wide text-[#111214]">
                {bill.restaurantName}
              </h3>
            </div>

            <div className="mt-3 space-y-1 border-t border-dashed border-black/25 pt-2.5 text-[11px] leading-relaxed text-[#3c3a34]">
              <div className="flex justify-between gap-2">
                <span className="shrink-0 text-[#6d695f]">ORDER ID</span>
                <span className="truncate font-semibold text-[#1a1b1e]">{bill.orderId}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="shrink-0 text-[#6d695f]">DATE / TIME</span>
                <span className="text-right font-medium text-[#1a1b1e]">{bill.dateLabel}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="shrink-0 text-[#6d695f]">STATUS</span>
                <span className="font-semibold text-[#1a1b1e]">
                  {trOrderStatus(statusKey, language)}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="shrink-0 text-[#6d695f]">DELIVERY ADDRESS</span>
                <span className="min-w-0 break-words text-right font-medium text-[#1a1b1e]">
                  {bill.deliveryAddress}
                </span>
              </div>
            </div>

            <div className="mt-3 border-t border-dashed border-black/25 pt-2.5">
              <div className="grid grid-cols-[2.2rem_1fr_auto] gap-2 border-b border-dashed border-black/20 pb-1 text-[10px] font-semibold tracking-wider text-[#6d695f]">
                <span>QTY</span>
                <span>ITEM</span>
                <span className="text-right">AMT</span>
              </div>
              <ul className="mt-2 space-y-1.5 text-xs tabular-nums">
                {bill.items.map((item, idx) => (
                  <li
                    key={`${item.dishId}-${idx}`}
                    className="grid grid-cols-[2.2rem_1fr_auto] items-start gap-2"
                  >
                    <span className="font-semibold text-[#3c3a34]">
                      {padEBillQty(item.quantity)}
                    </span>
                    <span className="min-w-0 break-words leading-snug text-[#111214]">
                      {item.name}
                      {item.dishId ? (
                        <span className="text-[10px] text-[#6d695f]"> ({item.dishId})</span>
                      ) : null}
                    </span>
                    <span className="shrink-0 text-right font-semibold text-[#111214]">
                      ₹{item.lineTotal}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="mt-3 space-y-1 border-t border-dashed border-black/25 pt-2.5 text-xs tabular-nums">
              <div className="flex justify-between text-[#524f46]">
                <span>SUBTOTAL</span>
                <span>₹{bill.subtotal}</span>
              </div>
              <div className="flex justify-between text-[#524f46]">
                <span>DELIVERY</span>
                <span>{bill.deliveryFee === 0 ? "₹0 (FREE)" : `₹${bill.deliveryFee}`}</span>
              </div>
              <div className="flex justify-between border-t border-dashed border-black/30 pt-2 text-sm font-bold text-[#111214]">
                <span>TOTAL</span>
                <span>₹{bill.total}</span>
              </div>
            </div>

            <p className="mt-3 border-t border-dashed border-black/25 pt-3 text-center text-[10.5px] text-[#5c594f]">
              Thank you for ordering with Twiggy Genie
            </p>
          </div>

          <div className="h-2.5 w-full" style={SERRATED_BOTTOM_STYLE} aria-hidden="true" />
        </div>

        {/* Footer actions */}
        <div className="mt-3 flex shrink-0 items-center gap-2 font-sans">
          <button
            type="button"
            onClick={() => downloadEBillImage(bill)}
            className="inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full bg-gradient-to-r from-[#FF5200] to-[#FC8019] px-4 py-2.5 text-xs font-semibold text-white shadow-lg shadow-[#FC8019]/25 transition hover:brightness-110"
          >
            <Download className="h-3.5 w-3.5" />
            {t.downloadEBill}
          </button>
          <button
            type="button"
            onClick={() => printEBill(bill)}
            className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-full border border-white/15 bg-[#12141a] px-3.5 py-2.5 text-xs font-medium text-white/90 transition hover:bg-white/15"
          >
            <Printer className="h-3.5 w-3.5" />
            {t.printSavePdf}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
