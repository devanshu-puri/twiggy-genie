import { useState } from "react";
import {
  BarChart3,
  CloudSun,
  LogOut,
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
import type { ContextSuggestions, UserProfile } from "../lib/api";

export type AppRouteKey = "genie" | "break-it" | "group" | "evals";

interface Props {
  activeRoute: AppRouteKey;
  onNavigate: (path: string) => void;
  profile?: UserProfile;
  contextInfo?: ContextSuggestions | null;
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

export default function AppHeader({
  activeRoute,
  onNavigate,
  profile,
  contextInfo,
  cartCount = 0,
  wiretapActive = false,
  onOpenProfile,
  onSignOut,
  onOpenMobileCart,
  onOpenMobileWiretap,
}: Props) {
  const [drawerOpen, setDrawerOpen] = useState(false);

  const weatherLabel = contextInfo
    ? `${
        contextInfo.weather?.temperature_c !== null &&
        contextInfo.weather?.temperature_c !== undefined
          ? `${contextInfo.weather.temperature_c.toFixed(1)}°C`
          : contextInfo.city
      } · ${contextInfo.meal.label}`
    : null;

  return (
    <>
      <header className="relative z-30 flex h-14 shrink-0 items-center justify-between gap-3 px-4 lg:grid lg:grid-cols-[1fr_auto_1fr] lg:px-6">
        {/* Left: Shield + Wordmark + subtle profile pill (desktop) */}
        <div className="flex min-w-0 items-center gap-2.5">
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

          {profile ? (
            <span className="hidden truncate rounded-full border border-white/[0.08] bg-white/[0.04] px-2.5 py-0.5 text-[11px] font-medium text-white/70 xl:inline-flex">
              {profile.city} · {profile.diet}
            </span>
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

        {/* Right: Desktop controls */}
        <div className="hidden items-center justify-end gap-2 lg:flex">
          {weatherLabel ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.04] px-3 py-1 text-[11px] text-white/75 backdrop-blur-xl">
              <CloudSun className="h-3.5 w-3.5 text-[#FC8019]" />
              <span className="font-mono tabular-nums">{weatherLabel}</span>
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
            className="glass-panel flex h-full w-64 flex-col justify-between p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div>
              <div className="mb-5 flex items-center justify-between border-b border-white/[0.08] pb-3">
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
