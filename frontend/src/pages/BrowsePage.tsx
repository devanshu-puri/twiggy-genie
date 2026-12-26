import { useCallback, useEffect, useState } from "react";
import {
  ArrowRight,
  Clock,
  Flame,
  MapPin,
  Plus,
  Search,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Star,
  Store,
  X,
} from "lucide-react";
import AppHeader from "../components/AppHeader";
import { useTranslatedTexts } from "../hooks/useTranslatedTexts";
import {
  AuthExpiredError,
  fetchCart,
  fetchRestaurantMenu,
  fetchRestaurants,
  mutateCartItem,
  type BrowseDish,
  type BrowseRestaurant,
  type BrowseRestaurantDetail,
  type Cart,
  type StoredAuth,
} from "../lib/api";
import { translateDietLabel } from "../lib/i18n";
import { PAGE_STRINGS, trAllergen, trCity, trCuisine } from "../lib/i18nEnums";
import { useLanguage } from "../lib/LanguageContext";

interface Props {
  auth: StoredAuth | null;
  onGuestLogin: () => Promise<void>;
  onSignOut: () => void;
  onNavigate: (path: string) => void;
}

const CUISINE_FILTERS = [
  "All",
  "South Indian",
  "North Indian",
  "Chinese",
  "Street Food",
  "Healthy",
  "Seafood",
  "Biryani",
  "Desserts",
] as const;

const PRICE_OPTIONS: Array<{ label: string; value?: number }> = [
  { label: "Any ₹", value: undefined },
  { label: "≤ ₹200", value: 200 },
  { label: "≤ ₹300", value: 300 },
  { label: "≤ ₹400", value: 400 },
  { label: "≤ ₹500", value: 500 },
];

const ETA_OPTIONS: Array<{ label: string; value?: number }> = [
  { label: "Any ETA", value: undefined },
  { label: "≤ 25 min", value: 25 },
  { label: "≤ 35 min", value: 35 },
  { label: "≤ 45 min", value: 45 },
];

const SPICE_OPTIONS: Array<{ label: string; min?: number; max?: number }> = [
  { label: "Any spice" },
  { label: "Mild (0–2)", min: 0, max: 2 },
  { label: "Spicy (3–5)", min: 3, max: 5 },
];

function vegDotColor(vegType: BrowseDish["veg_type"]): string {
  if (vegType === "veg") return "bg-emerald-400";
  if (vegType === "egg") return "bg-amber-400";
  return "bg-red-400";
}

export default function BrowsePage({ auth, onGuestLogin, onSignOut, onNavigate }: Props) {
  const [query, setQuery] = useState("");
  const [cuisine, setCuisine] = useState<string>("All");
  const [maxPrice, setMaxPrice] = useState<number | undefined>(undefined);
  const [maxEta, setMaxEta] = useState<number | undefined>(undefined);
  const [spiceIdx, setSpiceIdx] = useState(0);

  const [restaurants, setRestaurants] = useState<BrowseRestaurant[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cart, setCart] = useState<Cart | null>(null);
  const [addingDishId, setAddingDishId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [menuDetail, setMenuDetail] = useState<BrowseRestaurantDetail | null>(null);
  const [menuLoading, setMenuLoading] = useState(false);
  const { language, t } = useLanguage();
  const ps = PAGE_STRINGS[language];
  const dynamicBrowseTexts = [
    ...restaurants.flatMap((r) => [r.name, ...r.matching_dishes.slice(0, 3).map((d) => d.name)]),
    ...(menuDetail ? [menuDetail.name, ...menuDetail.dishes.map((d) => d.name)] : []),
  ];
  const { tr } = useTranslatedTexts(dynamicBrowseTexts, language, auth?.token);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2400);
  };

  const loadRestaurants = useCallback(async () => {
    if (!auth) return;
    setLoading(true);
    setError(null);
    const spice = SPICE_OPTIONS[spiceIdx];
    try {
      const [rests, nextCart] = await Promise.all([
        fetchRestaurants(auth.token, {
          query: query || undefined,
          cuisine: cuisine === "All" ? undefined : cuisine,
          max_price: maxPrice,
          max_eta_minutes: maxEta,
          min_spice: spice.min,
          max_spice: spice.max,
          limit: 20,
        }),
        fetchCart(auth.token),
      ]);
      setRestaurants(rests);
      setCart(nextCart);
    } catch (err) {
      if (err instanceof AuthExpiredError) {
        onSignOut();
        return;
      }
      setError(err instanceof Error ? err.message : "Could not load restaurants.");
    } finally {
      setLoading(false);
    }
  }, [auth, query, cuisine, maxPrice, maxEta, spiceIdx, onSignOut]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadRestaurants(), 180);
    return () => window.clearTimeout(timer);
  }, [loadRestaurants]);

  const openMenu = async (restaurantId: string) => {
    if (!auth) return;
    setMenuLoading(true);
    try {
      const detail = await fetchRestaurantMenu(auth.token, restaurantId);
      setMenuDetail(detail);
    } catch (err) {
      if (err instanceof AuthExpiredError) {
        onSignOut();
        return;
      }
      showToast(err instanceof Error ? err.message : "Could not load menu.");
    } finally {
      setMenuLoading(false);
    }
  };

  const handleAddToCart = async (dish: BrowseDish) => {
    if (!auth) return;
    setAddingDishId(dish.dish_id);
    try {
      const updated = await mutateCartItem(auth.token, {
        dish_id: dish.dish_id,
        quantity: 1,
        mode: "add",
      });
      setCart(updated);
      showToast(`Added ${dish.name} (₹${dish.price}) to cart`);
    } catch (err) {
      if (err instanceof AuthExpiredError) {
        onSignOut();
        return;
      }
      const msg = err instanceof Error ? err.message : "Blocked by safety policy.";
      if (/different restaurant/i.test(msg)) {
        try {
          const replaced = await mutateCartItem(auth.token, {
            dish_id: dish.dish_id,
            quantity: 1,
            mode: "set",
            replace_cart: true,
          });
          setCart(replaced);
          showToast(`Started new cart with ${dish.name}`);
          return;
        } catch (retryErr) {
          showToast(retryErr instanceof Error ? retryErr.message : "Could not update cart.");
          return;
        }
      }
      showToast(msg);
    } finally {
      setAddingDishId(null);
    }
  };

  const itemCount = cart?.items.reduce((sum, i) => sum + i.quantity, 0) ?? 0;

  return (
    <div className="flex min-h-dvh flex-col">
      <AppHeader
        activeRoute="browse"
        onNavigate={onNavigate}
        profile={auth?.user.profile}
        cartCount={itemCount}
        onSignOut={auth ? onSignOut : undefined}
      />

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 pb-28 lg:px-6">
        <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-1">
            <h1 className="flex items-center gap-2.5 text-2xl font-bold tracking-tight text-white sm:text-3xl">
              <Store className="h-6 w-6 text-[#FC8019]" />
              {ps.browseTitle}
            </h1>
            <p className="text-sm text-[var(--text-muted)]">{ps.browseSubtitle}</p>
          </div>

          {auth ? (
            <div className="inline-flex items-center gap-2 rounded-full border border-emerald-400/25 bg-emerald-500/10 px-3 py-1.5 text-xs text-emerald-200">
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>
                {trCity(auth.user.profile.city, language)} ·{" "}
                <strong>{translateDietLabel(auth.user.profile.diet, t)}</strong>
                {auth.user.profile.allergens.length > 0
                  ? ` · ${ps.noPrefix} ${auth.user.profile.allergens
                      .map((a) => trAllergen(a, language))
                      .join(", ")}`
                  : ""}
              </span>
            </div>
          ) : null}
        </header>

        {!auth ? (
          <section className="glass-panel mx-auto mt-10 max-w-lg rounded-2xl p-8 text-center">
            <Store className="mx-auto mb-3 h-8 w-8 text-[#FC8019]" />
            <h2 className="text-lg font-semibold text-white">Start browsing in 1 click</h2>
            <p className="mt-2 text-sm text-[var(--text-muted)]">
              Launch a throwaway Bengaluru veg guest session (no peanut, ₹500 budget) to explore
              open restaurants and safe dishes.
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => void onGuestLogin()}
                className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-gradient-to-r from-[#FF5200] to-[#FC8019] px-5 py-2.5 text-xs font-semibold text-white shadow-lg shadow-[#FC8019]/25 hover:brightness-110"
              >
                <ShieldCheck className="h-4 w-4" />
                Try as Guest (No Sign-Up)
              </button>
              <button
                type="button"
                onClick={() => onNavigate("/")}
                className="cursor-pointer rounded-full border border-white/15 bg-white/5 px-4 py-2.5 text-xs font-medium text-white/85 hover:bg-white/10"
              >
                Sign in / Create account
              </button>
            </div>
          </section>
        ) : (
          <>
            {/* Quick Filters */}
            <section className="glass-panel mb-6 space-y-3 rounded-2xl p-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <div className="flex flex-1 items-center gap-2 rounded-xl border border-white/10 bg-black/30 px-3 py-2 focus-within:border-[#FC8019]/50">
                  <Search className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={ps.searchPlaceholder}
                    className="w-full bg-transparent text-sm text-white placeholder:text-white/35 outline-none"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={maxPrice ?? ""}
                    onChange={(e) =>
                      setMaxPrice(e.target.value ? Number(e.target.value) : undefined)
                    }
                    className="rounded-xl border border-white/12 bg-[#0f131a] px-3 py-2 text-xs text-white outline-none"
                  >
                    {PRICE_OPTIONS.map((opt) => (
                      <option key={opt.label} value={opt.value ?? ""}>
                        {opt.label}
                      </option>
                    ))}
                  </select>

                  <select
                    value={maxEta ?? ""}
                    onChange={(e) => setMaxEta(e.target.value ? Number(e.target.value) : undefined)}
                    className="rounded-xl border border-white/12 bg-[#0f131a] px-3 py-2 text-xs text-white outline-none"
                  >
                    {ETA_OPTIONS.map((opt) => (
                      <option key={opt.label} value={opt.value ?? ""}>
                        {opt.label}
                      </option>
                    ))}
                  </select>

                  <select
                    value={spiceIdx}
                    onChange={(e) => setSpiceIdx(Number(e.target.value))}
                    className="rounded-xl border border-white/12 bg-[#0f131a] px-3 py-2 text-xs text-white outline-none"
                  >
                    {SPICE_OPTIONS.map((opt, idx) => (
                      <option key={opt.label} value={idx}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="no-scrollbar flex gap-1.5 overflow-x-auto pb-0.5">
                {CUISINE_FILTERS.map((c) => {
                  const active = cuisine === c;
                  return (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setCuisine(c)}
                      className={`shrink-0 cursor-pointer rounded-full border px-3 py-1 text-xs font-medium transition ${
                        active
                          ? "border-[#FC8019]/60 bg-[#FC8019]/18 text-[#FFD1B3]"
                          : "border-white/10 bg-white/[0.04] text-[var(--text-muted)] hover:border-white/25 hover:text-white"
                      }`}
                    >
                      {trCuisine(c, language)}
                    </button>
                  );
                })}
              </div>
            </section>

            {error ? (
              <p className="mb-4 rounded-xl border border-red-400/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-200">
                {error}
              </p>
            ) : null}

            {loading ? (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                {[0, 1, 2, 3, 4, 5].map((n) => (
                  <div key={n} className="glass-panel h-56 animate-pulse rounded-2xl p-4" />
                ))}
              </div>
            ) : restaurants.length === 0 ? (
              <div className="glass-panel rounded-2xl p-10 text-center">
                <p className="text-sm font-semibold text-white">
                  No open safe matches for those filters
                </p>
                <p className="mt-1 text-xs text-[var(--text-muted)]">
                  Try widening your max price, ETA, or switching cuisine.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                {restaurants.map((rest) => (
                  <article
                    key={rest.restaurant_id}
                    className="glass-panel glass-card-hover flex flex-col justify-between rounded-2xl p-4"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <h2 className="truncate text-sm font-bold text-white">{tr(rest.name)}</h2>
                          <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                            {trCuisine(rest.cuisine, language)}
                          </p>
                        </div>
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#FC8019]/15 px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-[#FFD1B3]">
                          <Star className="h-3 w-3 fill-[#FC8019] text-[#FC8019]" />
                          {rest.rating.toFixed(1)}
                        </span>
                      </div>

                      <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-muted)]">
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="h-3 w-3" />
                          {rest.distance_km.toFixed(1)} {ps.kmUnit}
                        </span>
                        {rest.min_eta_minutes ? (
                          <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                            <Clock className="h-3 w-3 text-[#FC8019]" />~{rest.min_eta_minutes}m
                          </span>
                        ) : null}
                        <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                          Open
                        </span>
                      </div>

                      {/* Safe sample dishes */}
                      <ul className="mt-3 space-y-1.5 border-t border-white/[0.07] pt-3">
                        {rest.matching_dishes.slice(0, 3).map((dish) => (
                          <li
                            key={dish.dish_id}
                            className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-black/25 px-2.5 py-2"
                          >
                            <div className="min-w-0">
                              <p className="flex items-center gap-1.5 truncate text-xs font-medium text-white/90">
                                <span
                                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${vegDotColor(dish.veg_type)}`}
                                />
                                <span className="truncate">{tr(dish.name)}</span>
                              </p>
                              <p className="mt-0.5 flex items-center gap-1.5 font-mono text-[10.5px] tabular-nums text-[var(--text-muted)]">
                                <span className="font-semibold text-[#FC8019]">₹{dish.price}</span>
                                <span>·</span>
                                <span className="inline-flex items-center gap-0.5">
                                  <Flame className="h-2.5 w-2.5 text-[#FFB088]" />
                                  {dish.spice_level}/5
                                </span>
                                {dish.jain_friendly ? (
                                  <span className="rounded bg-lime-500/15 px-1 text-[9.5px] text-lime-300">
                                    {t.jain}
                                  </span>
                                ) : null}
                              </p>
                            </div>
                            <button
                              type="button"
                              disabled={addingDishId === dish.dish_id}
                              onClick={() => void handleAddToCart(dish)}
                              className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg bg-[#FC8019]/18 px-2 py-1 text-[11px] font-semibold text-[#FFD1B3] ring-1 ring-[#FC8019]/40 transition hover:bg-[#FC8019] hover:text-white disabled:opacity-50"
                            >
                              <Plus className="h-3 w-3" />
                              {t.addToCart}
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <button
                      type="button"
                      onClick={() => void openMenu(rest.restaurant_id)}
                      className="mt-3 w-full cursor-pointer rounded-xl border border-white/[0.08] bg-white/[0.04] py-2 text-xs font-medium text-white/80 transition hover:border-[#FC8019]/40 hover:bg-white/[0.08] hover:text-white"
                    >
                      {ps.viewMenu}
                    </button>
                  </article>
                ))}
              </div>
            )}
          </>
        )}
      </main>

      {/* Shared Cart Sticky Bar */}
      {auth && itemCount > 0 ? (
        <div className="fixed bottom-4 left-1/2 z-30 w-[calc(100%-2rem)] max-w-xl -translate-x-1/2">
          <button
            type="button"
            onClick={() => onNavigate("/")}
            className="flex w-full cursor-pointer items-center justify-between rounded-full border border-[#FC8019]/50 bg-[#0B0C10]/95 px-5 py-3 text-xs font-semibold text-white shadow-2xl shadow-black/80 backdrop-blur-2xl transition hover:border-[#FC8019]"
          >
            <span className="inline-flex items-center gap-2">
              <ShoppingBag className="h-4 w-4 text-[#FC8019]" />
              <span className="font-mono tabular-nums">
                {itemCount} {itemCount === 1 ? "item" : "items"} · ₹{cart?.total ?? 0}
              </span>
              <span className="hidden text-[var(--text-muted)] sm:inline">
                ({tr(cart?.restaurant_name ?? "")})
              </span>
            </span>
            <span className="inline-flex items-center gap-1 text-[#FFB088]">
              {t.previewTrustReceipt}
              <ArrowRight className="h-3.5 w-3.5" />
            </span>
          </button>
        </div>
      ) : null}

      {/* Full Safe Menu Modal */}
      {menuDetail || menuLoading ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => setMenuDetail(null)}
        >
          <div
            className="flex max-h-[82dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-white/[0.12] bg-[#0B0C10]/96 shadow-2xl backdrop-blur-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-4">
              <div>
                <h3 className="text-base font-bold text-white">
                  {menuDetail?.name ?? "Loading menu..."}
                </h3>
                {menuDetail ? (
                  <p className="text-xs text-[var(--text-muted)]">
                    {menuDetail.cuisine} · {menuDetail.dishes.length} safe of{" "}
                    {menuDetail.total_dishes} total dishes
                  </p>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => setMenuDetail(null)}
                className="cursor-pointer rounded-full p-1.5 text-[var(--text-muted)] hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-5">
              {menuLoading || !menuDetail ? (
                <p className="py-8 text-center text-xs text-[var(--text-muted)]">
                  Filtering dishes through policy gate...
                </p>
              ) : (
                <ul className="space-y-2">
                  {menuDetail.dishes.map((dish) => (
                    <li
                      key={dish.dish_id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-white/[0.03] px-3.5 py-2.5"
                    >
                      <div className="min-w-0">
                        <p className="flex items-center gap-2 text-sm font-medium text-white">
                          <span
                            className={`h-2 w-2 shrink-0 rounded-full ${vegDotColor(dish.veg_type)}`}
                          />
                          <span className="truncate">{dish.name}</span>
                        </p>
                        <p className="mt-0.5 font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                          ₹{dish.price} · ~{dish.eta_minutes ?? dish.prep_minutes}m · spice{" "}
                          {dish.spice_level}/5 · {dish.dish_id}
                          {dish.jain_friendly ? " · Jain" : ""}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={addingDishId === dish.dish_id}
                        onClick={() => void handleAddToCart(dish)}
                        className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full bg-gradient-to-r from-[#FF5200] to-[#FC8019] px-3.5 py-1.5 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-50"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Add
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="flex justify-end border-t border-white/[0.08] px-5 py-3">
              <button
                type="button"
                onClick={() => onNavigate("/")}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-white/[0.08] px-4 py-1.5 text-xs font-medium text-white hover:bg-white/[0.15]"
              >
                <Sparkles className="h-3.5 w-3.5 text-[#FC8019]" />
                Open in Genie Chat
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Transient toast */}
      {toast ? (
        <div className="fixed right-4 top-20 z-50 rounded-full border border-[#FC8019]/40 bg-[#0B0C10]/95 px-4 py-2 text-xs font-medium text-white shadow-xl backdrop-blur-xl">
          {toast}
        </div>
      ) : null}
    </div>
  );
}
