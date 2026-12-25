import { useEffect, useRef, useState } from "react";
import {
  BarChart3,
  ChevronDown,
  CloudSun,
  Globe,
  LogOut,
  MapPin,
  Menu,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  SlidersHorizontal,
  Sparkles,
  Terminal,
  Users,
  X,
} from "lucide-react";
import {
  CITIES,
  DIETS,
  type ContextSuggestions,
  type DietType,
  type UserProfile,
} from "../lib/api";
import {
  LANGUAGE_OPTIONS,
  getLanguageOption,
  shortMealLabel,
  type LanguageCode,
} from "../lib/i18n";

export type AppRouteKey = "genie" | "break-it" | "group" | "evals";

interface Props {
  activeRoute: AppRouteKey;
  onNavigate: (path: string) => void;
  profile?: UserProfile;
  contextInfo?: ContextSuggestions | null;
  language?: LanguageCode;
  onLanguageChange?: (lang: LanguageCode) => void;
  onQuickProfileChange?: (updates: Partial<{ city: string; diet: DietType }>) => Promise<void>;
  cartCount?: number;
  wiretapActive?: boolean;
  onOpenProfile?: () => void;
  onSignOut?: () => void;
  onOpenMobileCart?: () => void;
  onOpenMobileWiretap?: () => void;
}

const NAV_ITEMS: Array<{ key: AppRouteKey; label: string; path: string; icon: typeof Sparkles }> = [
  { key: "genie", label: "Genie", path: "/", icon: Sparkles },
  { key: "break-it", label: "Break-It", path: "/break-it", icon: ShieldAlert },
  { key: "group", label: "Group", path: "/group", icon: Users },
  { key: "evals", label: "Evals", path: "/evals", icon: BarChart3 },
];

const DIET_DOT: Record<DietType, string> = {
  veg: "bg-emerald-400",
  jain: "bg-lime-400",
  eggetarian: "bg-amber-400",
  nonveg: "bg-red-400",
};

const DIET_LABEL: Record<DietType, string> = {
  veg: "Veg",
  jain: "Jain",
  eggetarian: "Egg",
  nonveg: "Non-veg",
};

export default function AppHeader({
  activeRoute,
  onNavigate,
  profile,
  contextInfo,
  language = "en",
  onLanguageChange,
  onQuickProfileChange,
  cartCount = 0,
  wiretapActive = false,
  onOpenProfile,
  onSignOut,
  onOpenMobileCart,
  onOpenMobileWiretap,
}: Props) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [prefsOpen, setPrefsOpen] = useState(false);
  const [updatingPref, setUpdatingPref] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);

  const langOpt = getLanguageOption(language);
  const hasQuickPrefs = Boolean(profile && (onQuickProfileChange || onLanguageChange));

  useEffect(() => {
    if (!prefsOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setPrefsOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [prefsOpen]);

  const applyQuickProfile = async (updates: Partial<{ city: string; diet: DietType }>) => {
    if (!onQuickProfileChange) return;
    setUpdatingPref(true);
    try {
      await onQuickProfileChange(updates);
    } finally {
      setUpdatingPref(false);
    }
  };

  const compactTemp =
    contextInfo?.weather?.temperature_c !== null &&
    contextInfo?.weather?.temperature_c !== undefined
      ? `${contextInfo.weather.temperature_c.toFixed(0)}°C`
      : null;
  const compactMeal = contextInfo
    ? shortMealLabel(contextInfo.meal.slot, contextInfo.meal.label)
    : null;
  const timingTitle = contextInfo
    ? `${contextInfo.city} · ${contextInfo.meal.label} (${contextInfo.meal.ist_time})`
    : undefined;

  return (
    <>
      <header className="relative z-30 flex h-14 shrink-0 items-center justify-between gap-3 px-4 lg:grid lg:grid-cols-[1fr_auto_1fr] lg:px-6">
        {/* Left: Brand + interactive Location / Diet / Language pill */}
        <div className="relative flex min-w-0 items-center gap-2.5" ref={popoverRef}>
          <button
            type="button"
            onClick={() => onNavigate("/")}
            className="flex shrink-0 cursor-pointer items-center gap-2.5 text-left"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-[#FF5200] to-[#FC8019] text-white shadow-[0_0_22px_rgba(255,82,0,0.45)] ring-1 ring-white/25">
              <ShieldCheck className="h-4 w-4" />
            </span>
            <span className="text-sm font-bold tracking-tight text-white">Twiggy Genie</span>
          </button>

          {hasQuickPrefs && profile ? (
            <button
              type="button"
              onClick={() => setPrefsOpen((open) => !open)}
              className="hidden cursor-pointer items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.04] px-2.5 py-1 text-[11px] font-medium text-white/80 backdrop-blur-xl transition hover:border-[#FC8019]/40 hover:bg-white/[0.08] hover:text-white xl:inline-flex"
              aria-expanded={prefsOpen}
              aria-label="Change location, diet, and language"
            >
              <MapPin className="h-3 w-3 text-[#FC8019]" />
              <span>{profile.city}</span>
              <span className="text-white/25">·</span>
              <span className={`h-1.5 w-1.5 rounded-full ${DIET_DOT[profile.diet]}`} />
              <span>{DIET_LABEL[profile.diet]}</span>
              <span className="text-white/25">·</span>
              <span className="text-white/65">{langOpt.shortLabel}</span>
              <ChevronDown
                className={`h-3 w-3 text-white/45 transition-transform duration-150 ${
                  prefsOpen ? "rotate-180" : ""
                }`}
              />
            </button>
          ) : null}

          {prefsOpen && profile ? (
            <div className="absolute left-0 top-12 z-50 w-80 space-y-3.5 rounded-2xl border border-white/[0.12] bg-[#0B0C10]/95 p-4 shadow-2xl shadow-black/90 backdrop-blur-2xl">
              {/* Location (City) */}
              <div>
                <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-muted)]">
                  <MapPin className="h-3 w-3 text-[#FC8019]" />
                  Location
                </p>
                <div className="grid grid-cols-3 gap-1.5">
                  {CITIES.map((city) => {
                    const active = profile.city === city;
                    return (
                      <button
                        key={city}
                        type="button"
                        disabled={updatingPref}
                        onClick={() => void applyQuickProfile({ city })}
                        className={`cursor-pointer rounded-lg border px-2 py-1 text-[11px] font-medium transition disabled:opacity-50 ${
                          active
                            ? "border-[#FC8019]/50 bg-[#FC8019]/15 text-[#FFD1B3]"
                            : "border-white/[0.08] bg-white/[0.03] text-white/70 hover:bg-white/[0.08] hover:text-white"
                        }`}
                      >
                        {city}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Diet type */}
              <div>
                <p className="mb-1.5 text-[11px] font-medium text-[var(--text-muted)]">Diet</p>
                <div className="flex flex-wrap gap-1.5">
                  {DIETS.map((d) => {
                    const active = profile.diet === d;
                    return (
                      <button
                        key={d}
                        type="button"
                        disabled={updatingPref}
                        onClick={() => void applyQuickProfile({ diet: d })}
                        className={`inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border px-2 py-1 text-[11px] font-medium transition disabled:opacity-50 ${
                          active
                            ? "border-[#FC8019]/50 bg-[#FC8019]/15 text-white"
                            : "border-white/[0.08] bg-white/[0.03] text-white/70 hover:bg-white/[0.08] hover:text-white"
                        }`}
                      >
                        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${DIET_DOT[d]}`} />
                        {DIET_LABEL[d]}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Language (Display + Voice) */}
              {onLanguageChange ? (
                <div>
                  <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-muted)]">
                    <Globe className="h-3 w-3 text-[#FC8019]" />
                    Language &amp; Voice
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {LANGUAGE_OPTIONS.map((opt) => {
                      const active = language === opt.code;
                      return (
                        <button
                          key={opt.code}
                          type="button"
                          onClick={() => onLanguageChange(opt.code)}
                          className={`cursor-pointer rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                            active
                              ? "border-[#FC8019]/50 bg-[#FC8019]/15 text-[#FFD1B3]"
                              : "border-white/[0.08] bg-white/[0.03] text-white/70 hover:bg-white/[0.08] hover:text-white"
                          }`}
                        >
                          {opt.nativeLabel}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              {onOpenProfile ? (
                <button
                  type="button"
                  onClick={() => {
                    setPrefsOpen(false);
                    onOpenProfile();
                  }}
                  className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-white/[0.08] bg-white/[0.04] py-1.5 text-[11px] font-medium text-white/80 transition hover:bg-white/[0.08] hover:text-white"
                >
                  <SlidersHorizontal className="h-3 w-3" />
                  Edit address, allergens &amp; budget
                </button>
              ) : null}
            </div>
          ) : null}
        </div>

        {/* Center: Segmented glass tab switcher (desktop) */}
        <nav
          aria-label="Primary navigation"
          className="hidden items-center gap-1 rounded-full border border-white/[0.08] bg-white/[0.04] p-1 backdrop-blur-2xl lg:flex"
        >
          {NAV_ITEMS.map(({ key, label, path, icon: Icon }) => {
            const active = activeRoute === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => onNavigate(path)}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition ${
                  active
                    ? "bg-[#FC8019]/18 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] ring-1 ring-[#FC8019]/40"
                    : "text-[var(--text-muted)] hover:bg-white/[0.06] hover:text-white"
                }`}
              >
                <Icon
                  className={`h-3.5 w-3.5 ${
                    active ? "text-[#FC8019]" : key === "break-it" ? "text-[#EF4444]/80" : ""
                  }`}
                />
                {label}
              </button>
            );
          })}
        </nav>

        {/* Right: Clean compact weather/timing pill + Profile + icon Sign Out */}
        <div className="hidden items-center justify-end gap-2 lg:flex">
          {compactMeal ? (
            <span
              title={timingTitle}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.04] px-3 py-1 text-[11px] text-white/75 backdrop-blur-xl"
            >
              <CloudSun className="h-3.5 w-3.5 text-[#FC8019]" />
              {compactTemp ? (
                <span className="font-mono font-semibold tabular-nums text-[#FFB088]">
                  {compactTemp}
                </span>
              ) : null}
              <span>{compactMeal}</span>
            </span>
          ) : null}

          {onOpenProfile ? (
            <button
              type="button"
              onClick={onOpenProfile}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-white/90 backdrop-blur-xl transition hover:border-white/20 hover:bg-white/[0.08]"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Profile
            </button>
          ) : null}

          {onSignOut ? (
            <button
              type="button"
              onClick={onSignOut}
              aria-label="Sign out"
              title="Sign out"
              className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-white/[0.08] bg-white/[0.04] text-[var(--text-muted)] backdrop-blur-xl transition hover:border-white/20 hover:bg-white/[0.08] hover:text-white"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>

        {/* Right: Mobile compact icon buttons */}
        <div className="flex items-center gap-1.5 lg:hidden">
          {onOpenMobileCart ? (
            <button
              type="button"
              onClick={onOpenMobileCart}
              aria-label="Open live cart"
              className="relative inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-full border border-white/[0.08] bg-white/[0.04] text-white/90 backdrop-blur-xl transition hover:bg-white/[0.08]"
            >
              <ShoppingBag className="h-4 w-4" />
              {cartCount > 0 ? (
                <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#FC8019] px-1 font-mono text-[10px] font-bold text-[#06070A]">
                  {cartCount}
                </span>
              ) : null}
            </button>
          ) : null}

          {onOpenMobileWiretap ? (
            <button
              type="button"
              onClick={onOpenMobileWiretap}
              aria-label="Open MCP wiretap"
              className="relative inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-full border border-white/[0.08] bg-white/[0.04] text-white/90 backdrop-blur-xl transition hover:bg-white/[0.08]"
            >
              <Terminal className="h-4 w-4 text-emerald-400" />
              {wiretapActive ? (
                <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-emerald-400 ring-2 ring-[#06070A]" />
              ) : null}
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            aria-label="Open navigation menu"
            className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-full border border-white/[0.08] bg-white/[0.04] text-white/90 backdrop-blur-xl transition hover:bg-white/[0.08]"
          >
            <Menu className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Mobile slide-over navigation drawer */}
      {drawerOpen ? (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/65 backdrop-blur-sm lg:hidden"
          onClick={() => setDrawerOpen(false)}
        >
          <div
            className="flex h-full w-72 flex-col justify-between border-l border-white/[0.10] bg-[#0B0C10]/95 p-5 shadow-2xl backdrop-blur-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-5 overflow-y-auto">
              <div className="flex items-center justify-between border-b border-white/[0.08] pb-3">
                <span className="text-sm font-bold tracking-tight text-white">Navigation</span>
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  aria-label="Close menu"
                  className="cursor-pointer rounded-full p-1 text-[var(--text-muted)] hover:bg-white/10 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <nav className="flex flex-col gap-1.5">
                {NAV_ITEMS.map(({ key, label, path, icon: Icon }) => {
                  const active = activeRoute === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => {
                        setDrawerOpen(false);
                        onNavigate(path);
                      }}
                      className={`inline-flex cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm font-medium transition ${
                        active
                          ? "bg-[#FC8019]/16 text-white ring-1 ring-[#FC8019]/40"
                          : "text-[var(--text-muted)] hover:bg-white/[0.06] hover:text-white"
                      }`}
                    >
                      <Icon className={`h-4 w-4 ${active ? "text-[#FC8019]" : ""}`} />
                      {label}
                    </button>
                  );
                })}
              </nav>

              {onLanguageChange ? (
                <div className="border-t border-white/[0.08] pt-4">
                  <p className="mb-2 flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-muted)]">
                    <Globe className="h-3 w-3 text-[#FC8019]" />
                    Language &amp; Voice
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {LANGUAGE_OPTIONS.map((opt) => (
                      <button
                        key={opt.code}
                        type="button"
                        onClick={() => onLanguageChange(opt.code)}
                        className={`cursor-pointer rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                          language === opt.code
                            ? "border-[#FC8019]/50 bg-[#FC8019]/15 text-[#FFD1B3]"
                            : "border-white/[0.08] bg-white/[0.03] text-white/70"
                        }`}
                      >
                        {opt.nativeLabel}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>

            <div className="space-y-2 border-t border-white/[0.08] pt-3">
              {onOpenProfile ? (
                <button
                  type="button"
                  onClick={() => {
                    setDrawerOpen(false);
                    onOpenProfile();
                  }}
                  className="inline-flex w-full cursor-pointer items-center gap-2.5 rounded-xl border border-white/[0.08] bg-white/[0.04] px-3 py-2 text-xs font-medium text-white hover:bg-white/[0.08]"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  Safety Profile
                </button>
              ) : null}
              {onSignOut ? (
                <button
                  type="button"
                  onClick={() => {
                    setDrawerOpen(false);
                    onSignOut();
                  }}
                  className="inline-flex w-full cursor-pointer items-center gap-2.5 rounded-xl border border-white/[0.08] bg-white/[0.04] px-3 py-2 text-xs text-[var(--text-muted)] hover:bg-white/[0.08] hover:text-white"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Sign out
                </button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
