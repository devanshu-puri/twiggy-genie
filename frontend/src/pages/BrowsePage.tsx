import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  Clock,
  MapPin,
  Minus,
  Plus,
  Search,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Star,
  X,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import AppHeader from "../components/AppHeader";
import CuisineDotIcon from "../components/CuisineDotIcon";
import ProfileModal from "../components/ProfileModal";
import { useTranslatedTexts } from "../hooks/useTranslatedTexts";
import {
  AuthExpiredError,
  fetchCart,
  fetchRestaurantMenu,
  fetchRestaurants,
  mutateCartItem,
  updateProfile,
  type BrowseDish,
  type BrowseRestaurant,
  type BrowseRestaurantDetail,
  type Cart,
  type DietType,
  type StoredAuth,
} from "../lib/api";
import { translateDietLabel } from "../lib/i18n";
import { PAGE_STRINGS, trAllergen, trCity, trCuisine } from "../lib/i18nEnums";
import { useLanguage } from "../lib/LanguageContext";

export const PENDING_GENIE_ACTION_KEY = "twiggy_pending_genie_action";

interface Props {
  auth: StoredAuth | null;
  onAuthChange?: (next: StoredAuth) => void;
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

type DrawerToggle = "all" | "jain" | "under200" | "mild";
type DrawerSort = "recommended" | "price_asc";

function vegIndicatorColor(vegType: BrowseDish["veg_type"]): string {
  if (vegType === "veg") return "border-emerald-400/70 bg-emerald-400";
  if (vegType === "egg") return "border-amber-400/70 bg-amber-400";
  return "border-red-400/70 bg-red-400";
}

function humanSpiceLabel(
  level: number,
  t: { mild: string; medium: string; spicy: string },
): string {
  if (level <= 0) return "No spice";
  if (level <= 2) return t.mild;
  if (level === 3) return t.medium;
  if (level === 4) return t.spicy;
  return "Very spicy";
}

export default function BrowsePage({
  auth,
  onAuthChange,
  onGuestLogin,
  onSignOut,
  onNavigate,
}: Props) {
  const reducedMotion = Boolean(useReducedMotion());
  const [query, setQuery] = useState("");
  const [cuisine, setCuisine] = useState<string>("All");
  const [maxPrice, setMaxPrice] = useState<number | undefined>(undefined);
  const [maxEta, setMaxEta] = useState<number | undefined>(undefined);
  const [spiceIdx, setSpiceIdx] = useState(0);

  const [restaurants, setRestaurants] = useState<BrowseRestaurant[]>([]);
  const [cuisineCounts, setCuisineCounts] = useState<Record<string, number>>({});
  const [menuDishCounts, setMenuDishCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cart, setCart] = useState<Cart | null>(null);
  const [busyDishId, setBusyDishId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [showProfile, setShowProfile] = useState(false);

  const [menuDetail, setMenuDetail] = useState<BrowseRestaurantDetail | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuLoading, setMenuLoading] = useState(false);
  const [drawerQuery, setDrawerQuery] = useState("");
  const [drawerToggle, setDrawerToggle] = useState<DrawerToggle>("all");
  const [drawerSort, setDrawerSort] = useState<DrawerSort>("recommended");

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

  const qtyByDish = useMemo(() => {
    const map: Record<string, number> = {};
    for (const item of cart?.items ?? []) {
      map[item.dish_id] = item.quantity;
    }
    return map;
  }, [cart]);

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
      if (cuisine === "All") {
        const nextCounts: Record<string, number> = { All: rests.length };
        for (const r of rests) {
          nextCounts[r.cuisine] = (nextCounts[r.cuisine] ?? 0) + 1;
        }
        setCuisineCounts(nextCounts);
      }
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
    setMenuOpen(true);
    setMenuLoading(true);
    setMenuDetail(null);
    setDrawerQuery("");
    setDrawerToggle("all");
    setDrawerSort("recommended");
    try {
      const detail = await fetchRestaurantMenu(auth.token, restaurantId);
      setMenuDetail(detail);
      setMenuDishCounts((prev) => ({ ...prev, [restaurantId]: detail.dishes.length }));
    } catch (err) {
      setMenuOpen(false);
      if (err instanceof AuthExpiredError) {
        onSignOut();
        return;
      }
      showToast(err instanceof Error ? err.message : "Could not load menu.");
    } finally {
      setMenuLoading(false);
    }
  };

  const closeMenu = () => {
    setMenuOpen(false);
  };

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeMenu();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  const handleSetDishQty = async (dish: BrowseDish, nextQty: number) => {
    if (!auth) return;
    const clamped = Math.max(0, Math.min(50, nextQty));
    setBusyDishId(dish.dish_id);
    try {
      const updated = await mutateCartItem(auth.token, {
        dish_id: dish.dish_id,
        quantity: clamped,
        mode: "set",
      });
      setCart(updated);
      if (clamped === 1 && !qtyByDish[dish.dish_id]) {
        showToast(`Added ${dish.name} (₹${dish.price})`);
      }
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
            quantity: Math.max(1, clamped),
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
      setBusyDishId(null);
    }
  };

  const handoffToGenie = (payload: { text: string; uiAction?: { type: "preview_order" } }) => {
    try {
      sessionStorage.setItem(PENDING_GENIE_ACTION_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage errors
    }
    setMenuOpen(false);
    onNavigate("/");
  };

  const handlePreviewTrustReceipt = () => {
    handoffToGenie({
      text: "Preview Trust Receipt",
      uiAction: { type: "preview_order" },
    });
  };

  const handleAskGenieAboutKitchen = (kitchenName: string) => {
    handoffToGenie({ text: `What to order at ${kitchenName}` });
  };

  const handleProfileSave = async (updates: {
    diet: DietType;
    allergens: string[];
    city: string;
    address: string;
    default_budget: number;
  }) => {
    if (!auth) return;
    try {
      const updatedUser = await updateProfile(auth.token, updates);
      onAuthChange?.({ ...auth, user: updatedUser });
    } catch (err) {
      if (err instanceof AuthExpiredError) {
        onSignOut();
        return;
      }
      throw err;
    }
  };

  const filteredDrawerDishes = useMemo(() => {
    if (!menuDetail) return [];
    const q = drawerQuery.trim().toLowerCase();
    const list = menuDetail.dishes.filter((d) => {
      if (q && !d.name.toLowerCase().includes(q)) return false;
      if (drawerToggle === "jain" && !d.jain_friendly) return false;
      if (drawerToggle === "under200" && d.price > 200) return false;
      if (drawerToggle === "mild" && d.spice_level > 2) return false;
      return true;
    });
    if (drawerSort === "price_asc") {
      return [...list].sort((a, b) => a.price - b.price || b.rating - a.rating);
    }
    return list;
  }, [menuDetail, drawerQuery, drawerToggle, drawerSort]);

  // Group drawer dishes cleanly by dietary category when multiple categories exist.
  const groupedDrawerSections = useMemo(() => {
    const groups: Array<{ key: string; label: string; dishes: BrowseDish[] }> = [];
    const vegDishes = filteredDrawerDishes.filter((d) => d.veg_type === "veg");
    const eggDishes = filteredDrawerDishes.filter((d) => d.veg_type === "egg");
    const nonVegDishes = filteredDrawerDishes.filter((d) => d.veg_type === "nonveg");
    const populatedCount = [vegDishes, eggDishes, nonVegDishes].filter((g) => g.length > 0).length;
    if (populatedCount <= 1) {
      return [{ key: "all", label: "", dishes: filteredDrawerDishes }];
    }
    if (vegDishes.length > 0) groups.push({ key: "veg", label: t.veg, dishes: vegDishes });
    if (eggDishes.length > 0) groups.push({ key: "egg", label: t.egg, dishes: eggDishes });
    if (nonVegDishes.length > 0) {
      groups.push({ key: "nonveg", label: t.nonveg, dishes: nonVegDishes });
    }
    return groups;
  }, [filteredDrawerDishes, t.veg, t.egg, t.nonveg]);

  const itemCount = cart?.items.reduce((sum, i) => sum + i.quantity, 0) ?? 0;

  const renderAddOrStepper = (dish: BrowseDish, compact: boolean) => {
    const qty = qtyByDish[dish.dish_id] ?? 0;
    const isBusy = busyDishId === dish.dish_id;
    if (qty > 0) {
      return (
        <div
          className={`inline-flex shrink-0 items-center rounded-full border border-[#FF6B00]/50 bg-[#FF6B00]/16 ${
            compact ? "gap-0.5 px-1 py-0.5" : "gap-1 px-1.5 py-0.5"
          }`}
        >
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void handleSetDishQty(dish, qty - 1)}
            aria-label={`Decrease ${dish.name}`}
            className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-[#FFD1B3] transition hover:bg-[#FF6B00]/25 disabled:opacity-50"
          >
            <Minus className="h-3 w-3" />
          </button>
          <span className="min-w-[18px] text-center font-mono text-[11px] font-semibold tabular-nums text-white">
            {qty}
          </span>
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void handleSetDishQty(dish, qty + 1)}
            aria-label={`Increase ${dish.name}`}
            className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-[#FFD1B3] transition hover:bg-[#FF6B00]/25 disabled:opacity-50"
          >
            <Plus className="h-3 w-3" />
          </button>
        </div>
      );
    }

    return (
      <button
        type="button"
        disabled={isBusy}
        onClick={() => void handleSetDishQty(dish, 1)}
        aria-label={`Add ${dish.name}`}
        className={`inline-flex shrink-0 cursor-pointer items-center justify-center gap-1 rounded-full border border-white/[0.12] bg-white/[0.04] font-medium text-zinc-200 transition hover:border-[#FF6B00]/50 hover:bg-[#FF6B00]/15 hover:text-white disabled:opacity-50 ${
          compact ? "h-7 w-7" : "h-8 px-3.5 text-xs"
        }`}
      >
        <Plus className={compact ? "h-3.5 w-3.5 text-[#FF6B00]" : "h-3 w-3 text-[#FF6B00]"} />
        {compact ? null : <span>Add</span>}
      </button>
    );
  };

  return (
    <div className="flex min-h-dvh flex-col">
      <AppHeader
        activeRoute="browse"
        onNavigate={onNavigate}
        profile={auth?.user.profile}
        cartCount={itemCount}
        onOpenProfile={auth ? () => setShowProfile(true) : undefined}
        onSignOut={auth ? onSignOut : undefined}
      />

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 pb-24 lg:px-6">
        {/* Clean Editorial Header */}
        <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-2xl font-bold tracking-[-0.025em] text-[#F6F4F0] sm:text-3xl">
              {ps.browseTitle}
            </h1>
            <p className="text-sm text-zinc-400">{ps.browseSubtitle}</p>
          </div>

          {auth ? (
            <button
              type="button"
              onClick={() => setShowProfile(true)}
              className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-white/[0.09] bg-[#121215] px-3.5 py-1.5 text-xs text-zinc-300 transition hover:border-emerald-400/40 hover:text-white"
              title={t.editPrefs}
            >
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
              <span>
                {trCity(auth.user.profile.city, language)} ·{" "}
                <strong className="font-semibold text-white">
                  {translateDietLabel(auth.user.profile.diet, t)}
                </strong>
                {auth.user.profile.allergens.length > 0
                  ? ` · ${ps.noPrefix} ${auth.user.profile.allergens
                      .map((a) => trAllergen(a, language))
                      .join(", ")}`
                  : ""}
              </span>
            </button>
          ) : null}
        </header>

        {!auth ? (
          <section className="mx-auto mt-10 max-w-lg rounded-3xl border border-white/[0.08] bg-[#121215] p-8 text-center">
            <div className="mx-auto mb-4 flex justify-center">
              <CuisineDotIcon cuisine="Healthy" />
            </div>
            <h2 className="text-lg font-semibold text-white">Start browsing in 1 click</h2>
            <p className="mt-2 text-sm text-zinc-400">
              Launch a Bengaluru veg guest session (no peanut, ₹500 budget) to explore open
              restaurants and safe dishes.
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => void onGuestLogin()}
                className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-gradient-to-r from-[#FF5200] to-[#FF6B00] px-5 py-2.5 text-xs font-semibold text-white shadow-lg shadow-[#FF6B00]/25 hover:brightness-110"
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
            {/* Unified Sleek Filter Bar */}
            <section className="mb-6 space-y-3">
              <div className="flex flex-col divide-y divide-white/[0.07] rounded-2xl border border-white/[0.08] bg-[#121215] md:flex-row md:items-center md:divide-x md:divide-y-0">
                <div className="flex flex-1 items-center gap-2.5 px-4 py-3">
                  <Search className="h-4 w-4 shrink-0 text-zinc-500" />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={ps.searchPlaceholder}
                    className="w-full bg-transparent text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
                  />
                  {query ? (
                    <button
                      type="button"
                      onClick={() => setQuery("")}
                      aria-label="Clear search"
                      className="cursor-pointer rounded-full p-0.5 text-zinc-500 hover:text-white"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center gap-1 px-2.5 py-2 md:flex-nowrap md:py-0">
                  <select
                    aria-label={ps.anyPrice}
                    value={maxPrice ?? ""}
                    onChange={(e) =>
                      setMaxPrice(e.target.value ? Number(e.target.value) : undefined)
                    }
                    className="cursor-pointer rounded-xl bg-transparent px-2.5 py-2 text-xs font-medium text-zinc-200 outline-none hover:bg-white/[0.04]"
                  >
                    {PRICE_OPTIONS.map((opt) => (
                      <option key={opt.label} value={opt.value ?? ""} className="bg-[#121215]">
                        {opt.value ? opt.label : ps.anyPrice}
                      </option>
                    ))}
                  </select>

                  <select
                    aria-label={ps.anyEta}
                    value={maxEta ?? ""}
                    onChange={(e) => setMaxEta(e.target.value ? Number(e.target.value) : undefined)}
                    className="cursor-pointer rounded-xl bg-transparent px-2.5 py-2 text-xs font-medium text-zinc-200 outline-none hover:bg-white/[0.04]"
                  >
                    {ETA_OPTIONS.map((opt) => (
                      <option key={opt.label} value={opt.value ?? ""} className="bg-[#121215]">
                        {opt.value ? opt.label : ps.anyEta}
                      </option>
                    ))}
                  </select>

                  <select
                    aria-label={ps.anySpice}
                    value={spiceIdx}
                    onChange={(e) => setSpiceIdx(Number(e.target.value))}
                    className="cursor-pointer rounded-xl bg-transparent px-2.5 py-2 text-xs font-medium text-zinc-200 outline-none hover:bg-white/[0.04]"
                  >
                    {SPICE_OPTIONS.map((opt, idx) => (
                      <option key={opt.label} value={idx} className="bg-[#121215]">
                        {idx === 0 ? ps.anySpice : opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Single-row scrollable cuisine pills with count badges */}
              <div className="no-scrollbar flex flex-nowrap gap-1.5 overflow-x-auto pb-0.5">
                {CUISINE_FILTERS.map((c) => {
                  const active = cuisine === c;
                  const count = cuisineCounts[c];
                  return (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setCuisine(c)}
                      className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1.5 text-xs font-medium transition ${
                        active
                          ? "border-[#FF6B00]/55 bg-[#FF6B00]/16 text-[#FFD1B3] shadow-[0_0_16px_-6px_rgba(255,107,0,0.65)]"
                          : "border-white/[0.07] bg-[#121215] text-zinc-400 hover:border-white/20 hover:text-zinc-200"
                      }`}
                    >
                      <span>{trCuisine(c, language)}</span>
                      {typeof count === "number" && count > 0 ? (
                        <span
                          className={`rounded-full px-1.5 font-mono text-[10px] tabular-nums ${
                            active ? "bg-[#FF6B00]/25 text-[#FFD1B3]" : "bg-white/[0.06] text-zinc-500"
                          }`}
                        >
                          {count}
                        </span>
                      ) : null}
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
                  <div
                    key={n}
                    className="h-64 animate-pulse rounded-2xl border border-white/[0.06] bg-[#121215] p-5"
                  />
                ))}
              </div>
            ) : restaurants.length === 0 ? (
              <div className="rounded-2xl border border-white/[0.07] bg-[#121215] p-10 text-center">
                <p className="text-sm font-semibold text-white">
                  No open safe matches for those filters
                </p>
                <p className="mt-1 text-xs text-zinc-400">
                  Try widening your max price, ETA, or switching cuisine.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                {restaurants.map((rest) => {
                  const knownSafeCount = menuDishCounts[rest.restaurant_id];
                  return (
                    <article
                      key={rest.restaurant_id}
                      className="flex flex-col justify-between rounded-2xl border border-white/[0.07] bg-[#121215] p-5 transition hover:border-orange-500/30"
                    >
                      <div>
                        {/* Top Header Strip */}
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex min-w-0 items-center gap-3">
                            <CuisineDotIcon cuisine={rest.cuisine} />
                            <div className="min-w-0">
                              <h2 className="truncate text-[15px] font-semibold tracking-tight text-white">
                                {tr(rest.name)}
                              </h2>
                              {/* Meta Row */}
                              <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-zinc-400">
                                <span>{trCuisine(rest.cuisine, language)}</span>
                                <span aria-hidden="true" className="text-zinc-600">
                                  ·
                                </span>
                                <span className="inline-flex items-center gap-0.5">
                                  <MapPin className="h-2.5 w-2.5 text-zinc-500" />
                                  {rest.distance_km.toFixed(1)} {ps.kmUnit}
                                </span>
                                {rest.min_eta_minutes ? (
                                  <>
                                    <span aria-hidden="true" className="text-zinc-600">
                                      ·
                                    </span>
                                    <span className="inline-flex items-center gap-0.5 font-mono tabular-nums">
                                      <Clock className="h-2.5 w-2.5 text-[#FF6B00]" />~
                                      {rest.min_eta_minutes} {t.minUnit}
                                    </span>
                                  </>
                                ) : null}
                                <span aria-hidden="true" className="text-zinc-600">
                                  ·
                                </span>
                                <span className="inline-flex items-center gap-1 text-emerald-300/90">
                                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                                  Open
                                </span>
                              </p>
                            </div>
                          </div>

                          <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#FF6B00]/25 bg-[#FF6B00]/10 px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-[#FFD1B3]">
                            <Star className="h-2.5 w-2.5 fill-[#FF6B00] text-[#FF6B00]" />
                            {rest.rating.toFixed(1)}
                          </span>
                        </div>

                        {/* Featured Picks (Top 3) — hairline divided rows, zero mini-boxes */}
                        <ul className="mt-4 divide-y divide-white/[0.06] border-t border-white/[0.06]">
                          {rest.matching_dishes.slice(0, 3).map((dish) => (
                            <li
                              key={dish.dish_id}
                              className="flex items-center justify-between gap-3 py-2.5"
                            >
                              <div className="min-w-0">
                                <p className="flex items-center gap-2 truncate text-[13px] font-medium text-zinc-100">
                                  <span
                                    className={`h-2 w-2 shrink-0 rounded-full ${vegIndicatorColor(dish.veg_type)}`}
                                  />
                                  <span className="truncate">{tr(dish.name)}</span>
                                </p>
                                <p className="mt-0.5 flex items-center gap-1.5 pl-4 text-[11px] text-zinc-500">
                                  <span className="font-mono font-semibold tabular-nums text-zinc-200">
                                    ₹{dish.price}
                                  </span>
                                  <span aria-hidden="true">·</span>
                                  <span>{humanSpiceLabel(dish.spice_level, t)}</span>
                                  {dish.jain_friendly ? (
                                    <span className="rounded-full bg-lime-500/12 px-1.5 py-px text-[10px] font-medium text-lime-300">
                                      {t.jain}
                                    </span>
                                  ) : null}
                                </p>
                              </div>
                              {renderAddOrStepper(dish, true)}
                            </li>
                          ))}
                        </ul>
                      </div>

                      {/* Subtle Full-Width Ghost Footer CTA */}
                      <button
                        type="button"
                        onClick={() => void openMenu(rest.restaurant_id)}
                        className="mt-3 inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-white/[0.06] bg-white/[0.025] py-2 text-xs font-medium text-zinc-300 transition hover:border-[#FF6B00]/35 hover:bg-white/[0.05] hover:text-white"
                      >
                        <span>
                          {knownSafeCount
                            ? `${ps.viewMenu} (${knownSafeCount} safe dishes)`
                            : ps.viewMenu}
                        </span>
                        <ArrowRight className="h-3 w-3 text-zinc-500" />
                      </button>
                    </article>
                  );
                })}
              </div>
            )}
          </>
        )}
      </main>

      {/* Frosted Floating Bottom Cart Bar (hidden while slide-over menu drawer is open) */}
      <AnimatePresence>
        {auth && itemCount > 0 && !menuOpen ? (
          <motion.div
            initial={reducedMotion ? false : { opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reducedMotion ? undefined : { opacity: 0, y: 18 }}
            transition={{ duration: 0.2 }}
            className="fixed bottom-5 left-1/2 z-30 w-[calc(100%-2rem)] max-w-xl -translate-x-1/2"
          >
            <button
              type="button"
              onClick={handlePreviewTrustReceipt}
              className="flex w-full cursor-pointer items-center justify-between rounded-2xl border border-orange-500/30 bg-[#141417]/95 px-5 py-3.5 text-xs font-semibold text-white shadow-2xl shadow-black/80 backdrop-blur-md transition hover:border-orange-500/55"
            >
              <span className="inline-flex min-w-0 items-center gap-2.5">
                <ShoppingBag className="h-4 w-4 shrink-0 text-[#FF6B00]" />
                <span className="font-mono tabular-nums">
                  {itemCount} {itemCount === 1 ? "item" : "items"} · ₹{cart?.total ?? 0}
                </span>
                {cart?.restaurant_name ? (
                  <span className="hidden truncate font-normal text-zinc-400 sm:inline">
                    · {tr(cart.restaurant_name)}
                  </span>
                ) : null}
              </span>
              <span className="inline-flex shrink-0 items-center gap-1.5 text-[#FFB088]">
                {t.previewTrustReceipt}
                <ArrowRight className="h-3.5 w-3.5" />
              </span>
            </button>
          </motion.div>
        ) : null}
      </AnimatePresence>

      {/* Slide-Over Restaurant Menu Drawer (right-aligned max-w-xl desktop / full sheet mobile) */}
      <AnimatePresence>
        {menuOpen ? (
          <div className="fixed inset-0 z-50 flex justify-end">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              onClick={closeMenu}
              className="absolute inset-0 bg-black/70 backdrop-blur-sm"
              aria-hidden="true"
            />
            <motion.aside
              role="dialog"
              aria-modal="true"
              aria-label={menuDetail?.name ?? "Restaurant menu"}
              initial={reducedMotion ? false : { x: "100%" }}
              animate={{ x: 0 }}
              exit={reducedMotion ? undefined : { x: "100%" }}
              transition={{ type: "spring", stiffness: 360, damping: 36 }}
              className="relative z-10 flex h-dvh w-full max-w-xl flex-col border-l border-white/[0.09] bg-[#0e0e11] shadow-2xl"
            >
              {/* Sticky Drawer Header */}
              <div className="shrink-0 border-b border-white/[0.08] px-5 pb-4 pt-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    {menuDetail ? <CuisineDotIcon cuisine={menuDetail.cuisine} /> : null}
                    <div className="min-w-0">
                      <h3 className="truncate text-lg font-bold tracking-tight text-white">
                        {menuDetail ? tr(menuDetail.name) : "Loading menu..."}
                      </h3>
                      {menuDetail ? (
                        <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-zinc-400">
                          <span className="inline-flex items-center gap-0.5 font-mono text-[#FFD1B3]">
                            <Star className="h-3 w-3 fill-[#FF6B00] text-[#FF6B00]" />
                            {menuDetail.rating.toFixed(1)}
                          </span>
                          <span>·</span>
                          <span>{trCuisine(menuDetail.cuisine, language)}</span>
                          <span>·</span>
                          <span>
                            {menuDetail.distance_km.toFixed(1)} {ps.kmUnit}
                          </span>
                          {menuDetail.dishes[0]?.eta_minutes ? (
                            <>
                              <span>·</span>
                              <span className="font-mono tabular-nums">
                                ~{menuDetail.dishes[0].eta_minutes} {t.minUnit}
                              </span>
                            </>
                          ) : null}
                        </p>
                      ) : null}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={closeMenu}
                    aria-label="Close menu"
                    className="cursor-pointer rounded-full border border-white/[0.08] p-2 text-zinc-400 transition hover:bg-white/10 hover:text-white"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                {menuDetail ? (
                  <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/25 bg-emerald-500/10 px-3 py-1 text-[11px] font-medium text-emerald-200">
                      <ShieldCheck className="h-3.5 w-3.5" />
                      {menuDetail.dishes.length} of {menuDetail.total_dishes} dishes safe for you
                    </span>
                    <button
                      type="button"
                      onClick={() => handleAskGenieAboutKitchen(menuDetail.name)}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-white/[0.10] bg-white/[0.04] px-3 py-1 text-[11px] font-medium text-zinc-200 transition hover:border-[#FF6B00]/45 hover:bg-[#FF6B00]/12 hover:text-white"
                    >
                      <Sparkles className="h-3 w-3 text-[#FF6B00]" />
                      Ask Genie about this kitchen
                    </button>
                  </div>
                ) : null}

                {/* Sticky Mini-Filter Row inside Drawer */}
                {menuDetail ? (
                  <div className="mt-4 space-y-2.5">
                    <div className="flex items-center gap-2">
                      <div className="flex flex-1 items-center gap-2 rounded-xl border border-white/[0.08] bg-[#16161b] px-3 py-2 focus-within:border-[#FF6B00]/50">
                        <Search className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                        <input
                          type="text"
                          value={drawerQuery}
                          onChange={(e) => setDrawerQuery(e.target.value)}
                          placeholder="Search dishes..."
                          className="w-full bg-transparent text-xs text-white placeholder:text-zinc-500 focus:outline-none"
                        />
                      </div>
                      <select
                        aria-label="Sort dishes"
                        value={drawerSort}
                        onChange={(e) => setDrawerSort(e.target.value as DrawerSort)}
                        className="cursor-pointer rounded-xl border border-white/[0.08] bg-[#16161b] px-2.5 py-2 text-[11px] font-medium text-zinc-200 outline-none"
                      >
                        <option value="recommended">Recommended</option>
                        <option value="price_asc">Price: Low–High</option>
                      </select>
                    </div>
                    <div className="no-scrollbar flex flex-nowrap gap-1.5 overflow-x-auto">
                      {(
                        [
                          { id: "all", label: "All" },
                          { id: "jain", label: t.jain },
                          { id: "under200", label: "Under ₹200" },
                          { id: "mild", label: t.mild },
                        ] as const
                      ).map((chip) => {
                        const active = drawerToggle === chip.id;
                        return (
                          <button
                            key={chip.id}
                            type="button"
                            onClick={() => setDrawerToggle(chip.id)}
                            className={`shrink-0 cursor-pointer whitespace-nowrap rounded-full border px-3 py-1 text-[11px] font-medium transition ${
                              active
                                ? "border-[#FF6B00]/55 bg-[#FF6B00]/16 text-[#FFD1B3]"
                                : "border-white/[0.08] bg-white/[0.03] text-zinc-400 hover:text-zinc-200"
                            }`}
                          >
                            {chip.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
              </div>

              {/* Scrollable Clean Dish List (ZERO raw D0xxx database IDs!) */}
              <div className="min-h-0 flex-1 overflow-y-auto px-5 py-3">
                {menuLoading || !menuDetail ? (
                  <div className="space-y-3 py-4">
                    {[0, 1, 2, 3, 4].map((n) => (
                      <div key={n} className="h-14 animate-pulse rounded-xl bg-white/[0.04]" />
                    ))}
                  </div>
                ) : filteredDrawerDishes.length === 0 ? (
                  <p className="py-12 text-center text-xs text-zinc-500">
                    No dishes match your filter inside this menu.
                  </p>
                ) : (
                  <div className="space-y-5 pb-4">
                    {groupedDrawerSections.map((group) => (
                      <section key={group.key}>
                        {group.label ? (
                          <h4 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                            {group.label} · {group.dishes.length}
                          </h4>
                        ) : null}
                        <ul className="divide-y divide-white/[0.06]">
                          {group.dishes.map((dish) => (
                            <li
                              key={dish.dish_id}
                              className="flex items-center justify-between gap-3 py-3"
                            >
                              <div className="min-w-0">
                                <p className="flex items-center gap-2 text-sm font-medium text-zinc-100">
                                  <span
                                    className={`h-2 w-2 shrink-0 rounded-full ${vegIndicatorColor(dish.veg_type)}`}
                                  />
                                  <span className="truncate">{tr(dish.name)}</span>
                                </p>
                                <p className="mt-0.5 flex flex-wrap items-center gap-1.5 pl-4 text-xs text-zinc-400">
                                  <span className="font-mono font-semibold tabular-nums text-white">
                                    ₹{dish.price}
                                  </span>
                                  <span aria-hidden="true" className="text-zinc-600">
                                    ·
                                  </span>
                                  <span className="font-mono text-[11px] tabular-nums">
                                    ~{dish.eta_minutes ?? dish.prep_minutes} {t.minUnit}
                                  </span>
                                  <span aria-hidden="true" className="text-zinc-600">
                                    ·
                                  </span>
                                  <span className="text-[11px]">
                                    {humanSpiceLabel(dish.spice_level, t)}
                                  </span>
                                  {dish.jain_friendly ? (
                                    <span className="rounded-full bg-lime-500/12 px-1.5 py-px text-[10px] font-medium text-lime-300">
                                      {t.jain}
                                    </span>
                                  ) : null}
                                </p>
                              </div>
                              {renderAddOrStepper(dish, false)}
                            </li>
                          ))}
                        </ul>
                      </section>
                    ))}
                  </div>
                )}
              </div>

              {/* Sticky Bottom Cart Footer Inside Drawer */}
              {itemCount > 0 ? (
                <div className="shrink-0 border-t border-white/[0.08] bg-[#121216] px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3.5">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="font-mono text-sm font-semibold tabular-nums text-white">
                        {itemCount} {itemCount === 1 ? "item" : "items"} · ₹{cart?.total ?? 0}
                      </p>
                      {cart?.restaurant_name ? (
                        <p className="text-[11px] text-zinc-400">{tr(cart.restaurant_name)}</p>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      onClick={handlePreviewTrustReceipt}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-gradient-to-r from-[#FF5200] to-[#FF6B00] px-4 py-2.5 text-xs font-semibold text-white shadow-[0_10px_24px_-10px_rgba(255,107,0,0.72)] transition hover:brightness-110"
                    >
                      {t.previewTrustReceipt}
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ) : null}
            </motion.aside>
          </div>
        ) : null}
      </AnimatePresence>

      {showProfile && auth ? (
        <ProfileModal
          user={auth.user}
          onClose={() => setShowProfile(false)}
          onSave={handleProfileSave}
        />
      ) : null}

      {/* Transient toast */}
      {toast ? (
        <div className="fixed right-4 top-20 z-[60] rounded-full border border-[#FF6B00]/40 bg-[#121216]/95 px-4 py-2 text-xs font-medium text-white shadow-xl backdrop-blur-xl">
          {toast}
        </div>
      ) : null}
    </div>
  );
}
