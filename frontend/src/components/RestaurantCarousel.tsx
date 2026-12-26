import { useRef, useState } from "react";
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  CornerDownLeft,
  MapPin,
  Minus,
  Plus,
  Star,
  Tag,
} from "lucide-react";
import { useTranslatedTexts } from "../hooks/useTranslatedTexts";
import type { SearchResultCard } from "../lib/api";
import { translateBadgeLabel, translateDietLabel } from "../lib/i18n";
import { PAGE_STRINGS, trSpiceDetailed } from "../lib/i18nEnums";
import { useLanguage } from "../lib/LanguageContext";

interface Props {
  cards: SearchResultCard[];
  busy: boolean;
  authToken?: string | null;
  suggestedQuantity?: number;
  cartQtyByDish?: Record<string, number>;
  onAskMoreDish: (card: SearchResultCard, question: string) => void;
  onAddToCart: (card: SearchResultCard, quantity: number) => void;
  onPreviewOrder?: () => void;
}

export default function RestaurantCarousel({
  cards,
  busy,
  authToken,
  suggestedQuantity = 1,
  cartQtyByDish = {},
  onAskMoreDish,
  onAddToCart,
  onPreviewOrder,
}: Props) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [qtyOverrides, setQtyOverrides] = useState<Record<string, number>>({});
  const { language, t } = useLanguage();
  const ps = PAGE_STRINGS[language];
  const dynamicTexts = cards.flatMap((c) => [c.restaurant_name, c.dish_name, c.highlight]);
  const { tr, translating } = useTranslatedTexts(dynamicTexts, language, authToken);

  if (!cards.length) return null;

  const scrollByAmount = (direction: -1 | 1) => {
    scrollerRef.current?.scrollBy({ left: direction * 290, behavior: "smooth" });
  };

  return (
    <div className="mt-3 w-full">
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-[11px] font-medium text-[var(--text-muted)]">
          <span>{cards.length === 1 ? t.safeMatchesOne : t.safeMatchesMany(cards.length)}</span>
          {translating ? (
            <span className="rounded-full bg-[#FC8019]/15 px-2 py-0.5 text-[10px] text-[#FFD1B3]">
              {t.translating}
            </span>
          ) : null}
        </p>
        {cards.length > 1 ? (
          <div className="hidden items-center gap-1 sm:flex">
            <button
              type="button"
              onClick={() => scrollByAmount(-1)}
              className="cursor-pointer rounded-full border border-white/12 bg-black/35 p-1 text-[var(--text-muted)] transition hover:bg-white/10 hover:text-[var(--text-primary)]"
              aria-label="Scroll carousel left"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => scrollByAmount(1)}
              className="cursor-pointer rounded-full border border-white/12 bg-black/35 p-1 text-[var(--text-muted)] transition hover:bg-white/10 hover:text-[var(--text-primary)]"
              aria-label="Scroll carousel right"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : null}
      </div>

      <div
        ref={scrollerRef}
        className="no-scrollbar flex snap-x snap-mandatory gap-3 overflow-x-auto pb-2"
        role="region"
        aria-label="Matching restaurants and dishes"
      >
        {cards.map((card) => {
          const cardKey = `${card.restaurant_id}-${card.dish_id}`;
          const draft = drafts[cardKey] ?? "";
          const hasDraft = draft.trim().length > 0;
          const inCartQty = cartQtyByDish[card.dish_id] ?? 0;
          const stepperQty = qtyOverrides[cardKey] ?? Math.max(1, Math.min(50, suggestedQuantity));

          return (
            <div
              key={cardKey}
              className="flex w-[268px] shrink-0 snap-start flex-col sm:w-[280px]"
            >
              <article className="glass-card-hover flex flex-1 flex-col justify-between rounded-2xl border border-white/[0.08] bg-white/[0.04] p-4 shadow-xl shadow-black/40 backdrop-blur-xl">
                <div className="space-y-2.5">
                  {/* Dynamic comparison badges */}
                  {card.badges.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {card.badges.map((badge) => {
                        const isLowest = badge === "Lowest Price";
                        return (
                          <span
                            key={badge}
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                              isLowest
                                ? "bg-emerald-500/18 text-emerald-300 ring-1 ring-emerald-400/35"
                                : "bg-[#FC8019]/18 text-[#FFD1B3] ring-1 ring-[#FC8019]/40"
                            }`}
                          >
                            {isLowest ? (
                              <Tag className="h-2.5 w-2.5" />
                            ) : (
                              <Star className="h-2.5 w-2.5 fill-current" />
                            )}
                            {translateBadgeLabel(badge, t)}
                          </span>
                        );
                      })}
                    </div>
                  ) : null}

                  <div>
                    <h4 className="truncate text-sm font-bold text-[var(--text-primary)]">
                      {tr(card.restaurant_name)}
                    </h4>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
                      <span className="inline-flex items-center gap-1 font-semibold text-[#FFD1B3]">
                        <Star className="h-3 w-3 fill-[#FC8019] text-[#FC8019]" />
                        {card.rating.toFixed(1)}
                      </span>
                      <span>·</span>
                      <span className="inline-flex items-center gap-0.5">
                        <MapPin className="h-3 w-3" />
                        {card.distance_km.toFixed(1)} {ps.kmUnit}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-baseline justify-between gap-2 rounded-xl border border-white/8 bg-[#08090C]/90 px-3 py-2">
                    <span className="min-w-0 truncate text-xs font-medium text-[var(--text-primary)]">
                      {tr(card.dish_name)}
                    </span>
                    <span className="shrink-0 font-mono text-sm font-semibold tabular-nums text-[#FC8019]">
                      ₹{card.price}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                    <span className="rounded-full border border-emerald-400/25 bg-emerald-500/10 px-2 py-0.5 text-emerald-200">
                      {card.jain_friendly ? t.jain : translateDietLabel(card.veg_type, t)}
                    </span>
                    <span className="rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-white/75">
                      {trSpiceDetailed(card.spice_level, language)}
                    </span>
                    <span className="rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono tabular-nums text-white/75">
                      ~{card.eta_minutes} {t.minUnit}
                    </span>
                  </div>

                  <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
                    {tr(card.highlight)}
                  </p>
                </div>

                {inCartQty > 0 && onPreviewOrder ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={onPreviewOrder}
                    className="mt-3.5 inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-emerald-400/45 bg-emerald-500/18 px-4 py-2.5 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/28 disabled:opacity-50"
                  >
                    <span>
                      {ps.added} (×{inCartQty}) — {t.previewTrustReceipt}
                    </span>
                    <ArrowRight className="h-3.5 w-3.5 shrink-0" />
                  </button>
                ) : (
                  <div className="mt-3.5 flex items-center gap-2">
                    <div className="inline-flex shrink-0 items-center rounded-xl border border-white/12 bg-black/35">
                      <button
                        type="button"
                        disabled={busy || stepperQty <= 1}
                        onClick={() =>
                          setQtyOverrides((prev) => ({
                            ...prev,
                            [cardKey]: Math.max(1, stepperQty - 1),
                          }))
                        }
                        aria-label={`Decrease quantity for ${card.dish_name}`}
                        className="cursor-pointer px-2 py-2 text-white/75 hover:text-white disabled:opacity-35"
                      >
                        <Minus className="h-3 w-3" />
                      </button>
                      <span className="min-w-[1.5rem] text-center font-mono text-xs font-semibold tabular-nums text-white">
                        {stepperQty}
                      </span>
                      <button
                        type="button"
                        disabled={busy || stepperQty >= 50}
                        onClick={() =>
                          setQtyOverrides((prev) => ({
                            ...prev,
                            [cardKey]: Math.min(50, stepperQty + 1),
                          }))
                        }
                        aria-label={`Increase quantity for ${card.dish_name}`}
                        className="cursor-pointer px-2 py-2 text-white/75 hover:text-white disabled:opacity-35"
                      >
                        <Plus className="h-3 w-3" />
                      </button>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onAddToCart(card, stepperQty)}
                      className="inline-flex min-w-0 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#FF5200] to-[#FC8019] px-3 py-2.5 text-xs font-semibold text-white shadow-lg shadow-[#FC8019]/20 transition hover:brightness-110 disabled:opacity-50"
                    >
                      <Plus className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{t.addToCart}</span>
                    </button>
                  </div>
                )}
              </article>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const cleaned = draft.trim();
                  if (!cleaned || busy) return;
                  setDrafts((prev) => ({ ...prev, [cardKey]: "" }));
                  onAskMoreDish(card, cleaned);
                }}
                className="mt-2 flex items-center gap-2 rounded-xl border border-white/[0.08] bg-white/[0.04] px-3 py-2 focus-within:border-[#FC8019]/45"
              >
                <input
                  type="text"
                  value={draft}
                  onChange={(e) =>
                    setDrafts((prev) => ({ ...prev, [cardKey]: e.target.value }))
                  }
                  placeholder={t.askMorePlaceholder}
                  disabled={busy}
                  aria-label={`Ask more about ${card.dish_name} at ${card.restaurant_name}`}
                  className="min-w-0 flex-1 bg-transparent text-sm text-white/90 placeholder:text-white/35 outline-none"
                />
                <button
                  type="submit"
                  disabled={busy || !hasDraft}
                  aria-label={`Send question about ${card.dish_name}`}
                  className={`shrink-0 cursor-pointer transition disabled:cursor-not-allowed disabled:opacity-45 ${
                    hasDraft
                      ? "text-[#10B981] hover:text-emerald-300"
                      : "text-[#FC8019] hover:text-[#FFB088]"
                  }`}
                >
                  <CornerDownLeft className="h-4 w-4" />
                </button>
              </form>
            </div>
          );
        })}
      </div>
    </div>
  );
}
