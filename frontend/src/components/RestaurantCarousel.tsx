import { useRef } from "react";
import { ChevronLeft, ChevronRight, MapPin, Plus, Star, Tag } from "lucide-react";
import type { SearchResultCard } from "../lib/api";

interface Props {
  cards: SearchResultCard[];
  busy: boolean;
  onSelectAskMore: (card: SearchResultCard) => void;
  onAddToCart: (card: SearchResultCard) => void;
}

export default function RestaurantCarousel({
  cards,
  busy,
  onSelectAskMore,
  onAddToCart,
}: Props) {
  const scrollerRef = useRef<HTMLDivElement>(null);

  if (!cards.length) return null;

  const scrollByAmount = (direction: -1 | 1) => {
    scrollerRef.current?.scrollBy({ left: direction * 290, behavior: "smooth" });
  };

  return (
    <div className="mt-3 w-full">
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="text-[11px] font-medium text-[var(--text-muted)]">
          {cards.length} safe match{cards.length === 1 ? "" : "es"} — swipe to compare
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
        {cards.map((card) => (
          <article
            key={`${card.restaurant_id}-${card.dish_id}`}
            className="glass-card-hover flex w-[268px] shrink-0 snap-start flex-col justify-between rounded-2xl border border-white/[0.08] bg-white/[0.04] p-4 shadow-xl shadow-black/40 backdrop-blur-xl sm:w-[280px]"
          >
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
                        {badge}
                      </span>
                    );
                  })}
                </div>
              ) : null}

              <div>
                <h4 className="truncate text-sm font-bold text-[var(--text-primary)]">
                  {card.restaurant_name}
                </h4>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
                  <span className="inline-flex items-center gap-1 font-semibold text-[#FFD1B3]">
                    <Star className="h-3 w-3 fill-[#FC8019] text-[#FC8019]" />
                    {card.rating.toFixed(1)}
                  </span>
                  <span>·</span>
                  <span className="inline-flex items-center gap-0.5">
                    <MapPin className="h-3 w-3" />
                    {card.distance_km.toFixed(1)} km
                  </span>
                </div>
              </div>

              <div className="flex items-baseline justify-between gap-2 rounded-xl border border-white/8 bg-[#08090C]/90 px-3 py-2">
                <span className="min-w-0 truncate text-xs font-medium text-[var(--text-primary)]">
                  {card.dish_name}
                </span>
                <span className="shrink-0 font-mono text-sm font-semibold tabular-nums text-[#FC8019]">
                  ₹{card.price}
                </span>
              </div>

              <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
                {card.highlight}
              </p>
            </div>

            <div className="mt-3.5 flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => onSelectAskMore(card)}
                className="flex-1 cursor-pointer rounded-xl border border-white/15 bg-white/5 px-2.5 py-2 text-[11px] font-medium text-[var(--text-primary)] transition hover:bg-white/10 disabled:opacity-50"
              >
                Select / Ask More
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => onAddToCart(card)}
                className="inline-flex cursor-pointer items-center justify-center gap-1 rounded-xl bg-gradient-to-r from-[#FF5200] to-[#FC8019] px-3 py-2 text-[11px] font-semibold text-white shadow-[0_6px_18px_-8px_rgba(255,82,0,0.7)] transition hover:brightness-110 disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                Add to Cart
              </button>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
