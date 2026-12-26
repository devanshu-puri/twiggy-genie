import { useEffect, useState, type FormEvent } from "react";
import { ArrowLeft, MapPin, ShieldCheck } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ALLERGENS, CITIES, DIETS, type DietType, type HealthResponse } from "../lib/api";
import {
  getCityHotspots,
  getDefaultCityAddress,
  isPresetHotspotAddress,
} from "../lib/cityHotspots";
import { translateDietLabel } from "../lib/i18n";
import { trAllergen, trCity } from "../lib/i18nEnums";
import { useLanguage } from "../lib/LanguageContext";
import HeroFoodDotMatrix, { HERO_SCENES } from "./HeroFoodDotMatrix";

interface SignupPayload {
  name: string;
  email: string;
  password: string;
  diet: DietType;
  allergens: string[];
  city: string;
  address: string;
  default_budget: number;
}

interface Props {
  health: HealthResponse | null;
  submitting: boolean;
  error: string | null;
  onClearError: () => void;
  onNavigate: (path: string) => void;
  onGuestLogin: () => Promise<void>;
  onLogin: (email: string, password: string) => Promise<void>;
  onSignup: (payload: SignupPayload) => Promise<void>;
}

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export default function AuthLandingPage({
  health,
  submitting,
  error,
  onClearError,
  onNavigate,
  onGuestLogin,
  onLogin,
  onSignup,
}: Props) {
  const reducedMotion = Boolean(useReducedMotion());
  const { language, t } = useLanguage();

  // Hero scene carousel (auto-cycles every ~3.5s, paused only if reduced motion? Still tappable).
  const [sceneIndex, setSceneIndex] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => {
      setSceneIndex((i) => (i + 1) % HERO_SCENES.length);
    }, 3600);
    return () => window.clearInterval(id);
  }, []);

  // Mobile 2-stage flow: "hero" (100dvh, zero scroll) -> "auth" (slide-up sheet)
  const [mobileStage, setMobileStage] = useState<"hero" | "auth">("hero");

  // Auth mode & progressive 2-step signup state
  const [mode, setMode] = useState<"signin" | "signup">("signup");
  const [signupStep, setSignupStep] = useState<1 | 2>(1);
  const [localError, setLocalError] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [diet, setDiet] = useState<DietType>("veg");
  const [allergens, setAllergens] = useState<string[]>(["peanut"]);
  const [city, setCity] = useState<string>("Bengaluru");
  const [address, setAddress] = useState(() => getDefaultCityAddress("Bengaluru"));
  const [budget, setBudget] = useState("500");

  const activeError = localError ?? error;
  const kitchenCount = health?.restaurants ?? 120;

  const switchMode = (next: "signin" | "signup") => {
    setMode(next);
    setSignupStep(1);
    setLocalError(null);
    onClearError();
  };

  const toggleAllergen = (item: string) => {
    setAllergens((prev) =>
      prev.includes(item) ? prev.filter((a) => a !== item) : [...prev, item],
    );
  };

  const handleCityChange = (nextCity: string) => {
    setCity(nextCity);
    if (isPresetHotspotAddress(address)) {
      setAddress(getDefaultCityAddress(nextCity));
    }
  };

  const handleAdvanceSignup = () => {
    setLocalError(null);
    onClearError();
    if (!EMAIL_RE.test(email.trim())) {
      setLocalError("Enter a valid email address.");
      return;
    }
    if (password.length < 8) {
      setLocalError("Password must be at least 8 characters.");
      return;
    }
    setSignupStep(2);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    onClearError();
    if (mode === "signin") {
      await onLogin(email.trim(), password);
      return;
    }
    if (signupStep === 1) {
      handleAdvanceSignup();
      return;
    }
    const derivedName =
      name.trim() ||
      email
        .trim()
        .split("@")[0]
        .replace(/[._-]+/g, " ")
        .replace(/\b\w/g, (ch) => ch.toUpperCase()) ||
      "Guest";
    await onSignup({
      name: derivedName,
      email: email.trim(),
      password,
      diet,
      allergens,
      city,
      address: address.trim() || getDefaultCityAddress(city),
      default_budget: Math.max(0, Number.parseInt(budget || "500", 10) || 500),
    });
  };

  const paginationDots = (
    <div className="flex items-center justify-center gap-2" role="tablist" aria-label="Feature highlights">
      {HERO_SCENES.map((s, idx) => {
        const active = idx === sceneIndex;
        return (
          <button
            key={s.id}
            type="button"
            role="tab"
            aria-selected={active}
            aria-label={s.caption}
            onClick={() => setSceneIndex(idx)}
            className={`cursor-pointer rounded-full transition-all duration-300 ${
              active
                ? "h-1.5 w-6 bg-[#FF6B00]"
                : "h-1.5 w-1.5 bg-white/20 hover:bg-white/40"
            }`}
          />
        );
      })}
    </div>
  );

  const utilityLinks = (
    <nav
      aria-label="Developer tools"
      className="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-xs text-zinc-500 lg:justify-start"
    >
      <button
        type="button"
        onClick={() => onNavigate("/connect")}
        className="cursor-pointer transition hover:text-zinc-200"
      >
        Connect AI
      </button>
      <span aria-hidden="true" className="text-zinc-700">
        ·
      </span>
      <button
        type="button"
        onClick={() => onNavigate("/break-it")}
        className="cursor-pointer transition hover:text-zinc-200"
      >
        Break-It Lab
      </button>
      <span aria-hidden="true" className="text-zinc-700">
        ·
      </span>
      <button
        type="button"
        onClick={() => onNavigate("/evals")}
        className="cursor-pointer transition hover:text-zinc-200"
      >
        Evals
      </button>
    </nav>
  );

  const brandLockup = (
    <div className="flex items-center gap-2.5">
      <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-[#FF5200] to-[#FF6B00] text-white shadow-[0_0_20px_rgba(255,107,0,0.38)] ring-1 ring-white/20">
        <ShieldCheck className="h-4 w-4" />
      </div>
      <span className="text-sm font-semibold tracking-tight text-zinc-100">
        Twiggy Genie
      </span>
      <span className="ml-1 inline-flex items-center gap-1.5 text-[11px] text-zinc-500">
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
        {kitchenCount} kitchens live
      </span>
    </div>
  );

  const renderAuthCard = (variant: "mobile" | "desktop") => (
    <div className="w-full max-w-[420px] rounded-3xl border border-white/[0.08] bg-[#121215] p-6 shadow-2xl shadow-black/70 sm:p-7">
      {/* Top segmented switch with smooth Framer Motion layoutId */}
      <div className="relative mb-6 grid grid-cols-2 rounded-full border border-white/[0.07] bg-[#0a0a0c] p-1">
        {(["signin", "signup"] as const).map((tab) => {
          const active = mode === tab;
          return (
            <button
              key={tab}
              type="button"
              onClick={() => switchMode(tab)}
              className={`relative z-10 cursor-pointer rounded-full py-2 text-xs font-semibold transition-colors ${
                active ? "text-white" : "text-zinc-500 hover:text-zinc-300"
              }`}
            >
              {active ? (
                <motion.span
                  layoutId={`authModePill-${variant}`}
                  transition={
                    reducedMotion ? { duration: 0 } : { type: "spring", stiffness: 420, damping: 32 }
                  }
                  className="absolute inset-0 -z-10 rounded-full bg-[#202026] ring-1 ring-white/10"
                />
              ) : null}
              {tab === "signin" ? "Sign in" : "Create account"}
            </button>
          );
        })}
      </div>

      {/* Progressive 2-bar indicator (only on Create account) */}
      {mode === "signup" ? (
        <div className="mb-5">
          <div className="mb-2 flex items-center justify-between text-[11px]">
            <span className="font-medium text-zinc-200">
              {signupStep === 1 ? "Account" : "Your Plate"}
            </span>
            <span className="text-zinc-500">Step {signupStep} of 2</span>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <span className="h-1 rounded-full bg-[#FF6B00]" />
            <span
              className={`h-1 rounded-full transition-colors duration-300 ${
                signupStep === 2 ? "bg-[#FF6B00]" : "bg-white/10"
              }`}
            />
          </div>
        </div>
      ) : null}

      <form onSubmit={(e) => void handleSubmit(e)}>
        <AnimatePresence mode="wait">
          {mode === "signin" ? (
            <motion.div
              key="signin"
              initial={reducedMotion ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reducedMotion ? undefined : { opacity: 0, y: -8 }}
              transition={{ duration: 0.2 }}
              className="space-y-4"
            >
              <div className="space-y-1.5">
                <label
                  htmlFor={`${variant}-signin-email`}
                  className="block text-[11px] font-medium uppercase tracking-wider text-zinc-500"
                >
                  Email
                </label>
                <input
                  id={`${variant}-signin-email`}
                  type="email"
                  required
                  autoComplete="email"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-xl border border-white/[0.09] bg-[#0a0a0d] px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-[#FF6B00]/60 focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor={`${variant}-signin-password`}
                  className="block text-[11px] font-medium uppercase tracking-wider text-zinc-500"
                >
                  Password
                </label>
                <input
                  id={`${variant}-signin-password`}
                  type="password"
                  required
                  autoComplete="current-password"
                  placeholder="Enter your password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-xl border border-white/[0.09] bg-[#0a0a0d] px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-[#FF6B00]/60 focus:outline-none"
                />
              </div>

              {activeError ? <p className="text-xs text-red-300">{activeError}</p> : null}

              <button
                type="submit"
                disabled={submitting}
                className="w-full cursor-pointer rounded-full bg-gradient-to-r from-[#FF5200] to-[#FF6B00] py-3 text-sm font-semibold text-white shadow-[0_10px_28px_-10px_rgba(255,107,0,0.7)] transition hover:brightness-110 disabled:opacity-50"
              >
                {submitting ? "Signing in..." : "Sign in"}
              </button>

              <div className="flex items-center gap-3 pt-1 text-[11px] text-zinc-600">
                <span className="h-px flex-1 bg-white/[0.07]" />
                <span>or</span>
                <span className="h-px flex-1 bg-white/[0.07]" />
              </div>

              <button
                type="button"
                disabled={submitting}
                onClick={() => void onGuestLogin()}
                className="w-full cursor-pointer rounded-full border border-white/[0.10] bg-white/[0.03] py-2.5 text-xs font-medium text-zinc-300 transition hover:border-white/20 hover:bg-white/[0.06] hover:text-white disabled:opacity-50"
              >
                Continue as Guest
              </button>
            </motion.div>
          ) : signupStep === 1 ? (
            <motion.div
              key="signup-step1"
              initial={reducedMotion ? false : { opacity: 0, x: -10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={reducedMotion ? undefined : { opacity: 0, x: -10 }}
              transition={{ duration: 0.2 }}
              className="space-y-4"
            >
              <div className="space-y-1.5">
                <label
                  htmlFor={`${variant}-signup-name`}
                  className="block text-[11px] font-medium uppercase tracking-wider text-zinc-500"
                >
                  Name <span className="normal-case text-zinc-600">· Optional</span>
                </label>
                <input
                  id={`${variant}-signup-name`}
                  type="text"
                  autoComplete="name"
                  placeholder="How Genie should greet you"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full rounded-xl border border-white/[0.09] bg-[#0a0a0d] px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-[#FF6B00]/60 focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor={`${variant}-signup-email`}
                  className="block text-[11px] font-medium uppercase tracking-wider text-zinc-500"
                >
                  Email
                </label>
                <input
                  id={`${variant}-signup-email`}
                  type="email"
                  required
                  autoComplete="email"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-xl border border-white/[0.09] bg-[#0a0a0d] px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-[#FF6B00]/60 focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor={`${variant}-signup-password`}
                  className="block text-[11px] font-medium uppercase tracking-wider text-zinc-500"
                >
                  Password
                </label>
                <input
                  id={`${variant}-signup-password`}
                  type="password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  placeholder="At least 8 characters"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-xl border border-white/[0.09] bg-[#0a0a0d] px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-[#FF6B00]/60 focus:outline-none"
                />
              </div>

              {activeError ? <p className="text-xs text-red-300">{activeError}</p> : null}

              <button
                type="submit"
                disabled={submitting}
                className="w-full cursor-pointer rounded-full bg-gradient-to-r from-[#FF5200] to-[#FF6B00] py-3 text-sm font-semibold text-white shadow-[0_10px_28px_-10px_rgba(255,107,0,0.7)] transition hover:brightness-110 disabled:opacity-50"
              >
                Continue →
              </button>

              <button
                type="button"
                disabled={submitting}
                onClick={() => void onGuestLogin()}
                className="w-full cursor-pointer py-1.5 text-xs font-medium text-zinc-500 transition hover:text-zinc-200 disabled:opacity-50"
              >
                Continue as Guest
              </button>
            </motion.div>
          ) : (
            <motion.div
              key="signup-step2"
              initial={reducedMotion ? false : { opacity: 0, x: 10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={reducedMotion ? undefined : { opacity: 0, x: 10 }}
              transition={{ duration: 0.2 }}
              className="space-y-4"
            >
              {/* 1. Diet */}
              <div className="space-y-1.5">
                <span className="block text-[10.5px] font-semibold uppercase tracking-wider text-zinc-500">
                  Diet
                </span>
                <div className="grid grid-cols-4 gap-1 rounded-xl border border-white/[0.07] bg-[#0a0a0d] p-1">
                  {DIETS.map((d) => {
                    const active = diet === d;
                    return (
                      <button
                        key={d}
                        type="button"
                        onClick={() => setDiet(d)}
                        className={`cursor-pointer rounded-lg py-1.5 text-xs font-medium capitalize transition ${
                          active
                            ? "bg-[#FF6B00]/18 text-[#FFD1B3] ring-1 ring-[#FF6B00]/45"
                            : "text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        {translateDietLabel(d, t)}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 2. Avoid Allergens (4-column grid) */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10.5px] font-semibold uppercase tracking-wider text-zinc-500">
                    Avoid Allergens
                  </span>
                  <span className="text-[10.5px] text-zinc-600">Optional</span>
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {ALLERGENS.map((item) => {
                    const active = allergens.includes(item);
                    return (
                      <button
                        key={item}
                        type="button"
                        onClick={() => toggleAllergen(item)}
                        className={`cursor-pointer truncate rounded-lg border px-1.5 py-1.5 text-[11px] font-medium transition ${
                          active
                            ? "border-red-400/45 bg-red-500/12 text-red-200"
                            : "border-white/[0.08] bg-[#0a0a0d] text-zinc-400 hover:border-white/20 hover:text-zinc-200"
                        }`}
                      >
                        {trAllergen(item, language)}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 3. City & Budget Cap */}
              <div className="space-y-1.5">
                <span className="block text-[10.5px] font-semibold uppercase tracking-wider text-zinc-500">
                  City & Budget Cap
                </span>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <select
                      aria-label="City"
                      value={city}
                      onChange={(e) => handleCityChange(e.target.value)}
                      className="w-full rounded-xl border border-white/[0.09] bg-[#0a0a0d] px-3 py-2 text-sm text-zinc-100 focus:border-[#FF6B00]/60 focus:outline-none"
                    >
                      {CITIES.map((c) => (
                        <option key={c} value={c}>
                          {trCity(c, language)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="relative">
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-mono text-sm text-zinc-400"
                    >
                      ₹
                    </span>
                    <input
                      aria-label="Default budget"
                      type="number"
                      min={0}
                      value={budget}
                      onChange={(e) => setBudget(e.target.value)}
                      className="w-full rounded-xl border border-white/[0.09] bg-[#0a0a0d] py-2 pl-7 pr-3 font-mono text-sm tabular-nums text-zinc-100 focus:border-[#FF6B00]/60 focus:outline-none"
                    />
                  </div>
                </div>
                <p className="text-right text-[10px] text-zinc-600">Default budget per order</p>
              </div>

              {/* 4. Delivery Area (single-row horizontal pills + synced address input) */}
              <div className="space-y-1.5">
                <label
                  htmlFor={`${variant}-signup-address`}
                  className="block text-[10.5px] font-semibold uppercase tracking-wider text-zinc-500"
                >
                  Delivery Area
                </label>
                <div className="no-scrollbar flex flex-nowrap gap-1.5 overflow-x-auto pb-0.5">
                  {getCityHotspots(city).map((spot) => {
                    const selected =
                      address.trim().toLowerCase() === spot.address.toLowerCase();
                    return (
                      <button
                        key={spot.address}
                        type="button"
                        onClick={() => setAddress(spot.address)}
                        className={`inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                          selected
                            ? "border-[#FF6B00]/55 bg-[#FF6B00]/15 text-[#FFD1B3]"
                            : "border-white/[0.08] bg-[#0a0a0d] text-zinc-400 hover:border-white/20 hover:text-zinc-200"
                        }`}
                      >
                        <MapPin className="h-3 w-3 shrink-0 text-[#FF6B00]" />
                        {spot.label}
                      </button>
                    );
                  })}
                </div>
                <input
                  id={`${variant}-signup-address`}
                  type="text"
                  placeholder={`Street address in ${city}`}
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="w-full rounded-xl border border-white/[0.09] bg-[#0a0a0d] px-3.5 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-[#FF6B00]/60 focus:outline-none"
                />
              </div>

              {activeError ? <p className="text-xs text-red-300">{activeError}</p> : null}

              {/* 5. Footer Actions */}
              <div className="flex items-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setLocalError(null);
                    setSignupStep(1);
                  }}
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full border border-white/[0.10] px-4 py-2.5 text-xs font-medium text-zinc-300 transition hover:bg-white/[0.06] hover:text-white"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Back
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="flex-1 cursor-pointer rounded-full bg-gradient-to-r from-[#FF5200] to-[#FF6B00] py-2.5 text-sm font-semibold text-white shadow-[0_10px_28px_-10px_rgba(255,107,0,0.7)] transition hover:brightness-110 disabled:opacity-50"
                >
                  {submitting ? "Creating..." : "Start ordering"}
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </form>
    </div>
  );

  return (
    <main className="min-h-dvh bg-[#09090B]">
      {/* ================= MOBILE (< lg): 2-Stage Split-Sheet Landing ================= */}
      <div className="fixed inset-0 z-10 flex h-dvh flex-col overflow-hidden bg-[#09090B] lg:hidden">
        <AnimatePresence mode="wait">
          {mobileStage === "hero" ? (
            <motion.div
              key="mobile-hero"
              initial={reducedMotion ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={reducedMotion ? undefined : { opacity: 0, y: -12 }}
              transition={{ duration: 0.25 }}
              className="flex h-full flex-col"
            >
              {/* Top ~54%: Matte LED dot-matrix stage */}
              <div className="relative flex flex-[54] min-h-0 flex-col items-center justify-between px-5 pb-4 pt-5">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 top-0 h-full"
                  style={{
                    background:
                      "radial-gradient(75% 58% at 50% 42%, rgba(255,107,0,0.14), transparent 72%)",
                  }}
                />
                <div className="relative z-10 self-start">{brandLockup}</div>
                <div className="relative z-10 my-auto">
                  <HeroFoodDotMatrix activeIndex={sceneIndex} size="sm" />
                </div>
              </div>

              {/* Bottom ~46%: Elevated rounded onboarding sheet */}
              <div className="flex flex-[46] min-h-0 flex-col justify-between rounded-t-[32px] border-t border-white/10 bg-[#131316] px-6 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-5 shadow-[0_-18px_50px_rgba(0,0,0,0.6)]">
                <div className="space-y-4">
                  {paginationDots}
                  <div className="text-center">
                    <h1 className="text-[28px] font-bold leading-[1.08] tracking-[-0.03em] text-[#F6F4F0]">
                      Order what you crave.
                      <br />
                      Never what you can&apos;t.
                    </h1>
                    <p className="mx-auto mt-2.5 max-w-[300px] text-[13px] leading-relaxed text-zinc-400">
                      Every dish checked against your diet, allergens, and budget before you confirm.
                    </p>
                  </div>
                </div>

                <div className="space-y-2.5 pt-2">
                  <button
                    type="button"
                    onClick={() => setMobileStage("auth")}
                    className="w-full cursor-pointer rounded-full bg-gradient-to-r from-[#FF5200] to-[#FF6B00] py-3.5 text-sm font-semibold text-white shadow-[0_12px_30px_-10px_rgba(255,107,0,0.72)] transition active:scale-[0.99]"
                  >
                    Start exploring
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void onGuestLogin()}
                    className="w-full cursor-pointer py-1.5 text-xs font-medium text-zinc-400 transition hover:text-zinc-200 disabled:opacity-50"
                  >
                    {submitting ? "Starting guest session..." : "Continue as Guest"}
                  </button>
                  <div className="pt-1">{utilityLinks}</div>
                </div>
              </div>
            </motion.div>
          ) : (
            <motion.div
              key="mobile-auth"
              initial={reducedMotion ? false : { opacity: 0, y: 28 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reducedMotion ? undefined : { opacity: 0, y: 28 }}
              transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
              className="flex h-full flex-col bg-[#09090B]"
            >
              <div className="flex shrink-0 items-center justify-between px-4 pb-2 pt-4">
                <button
                  type="button"
                  onClick={() => {
                    setLocalError(null);
                    setMobileStage("hero");
                  }}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs font-medium text-zinc-300 transition hover:bg-white/[0.06] hover:text-white"
                >
                  <ArrowLeft className="h-4 w-4 text-[#FF6B00]" />
                  Back
                </button>
                <span className="text-xs font-semibold text-zinc-400">Twiggy Genie</span>
                <span className="w-14" aria-hidden="true" />
              </div>

              <div className="flex min-h-0 flex-1 items-start justify-center overflow-y-auto px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-2">
                {renderAuthCard("mobile")}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* ================= DESKTOP (>= lg): Balanced Editorial 2-Column Split ================= */}
      <div className="mx-auto hidden min-h-screen max-w-6xl items-center px-10 py-10 lg:flex lg:gap-14">
        {/* Left ~54%: Icon, Headline, Dots, Quiet Footer */}
        <section className="flex min-h-[82vh] w-[54%] flex-col justify-between">
          <div>{brandLockup}</div>

          <div className="flex flex-col items-start gap-7 py-8">
            <div className="self-center lg:self-start">
              <HeroFoodDotMatrix activeIndex={sceneIndex} size="lg" />
              <div className="mt-4">{paginationDots}</div>
            </div>

            <div className="max-w-lg">
              <h1 className="text-5xl font-bold leading-[1.05] tracking-[-0.03em] text-[#F6F4F0]">
                Order what you crave.
                <br />
                Never what you can&apos;t.
              </h1>
              <p className="mt-4 max-w-md text-[15px] leading-relaxed text-zinc-400">
                Every dish checked against your diet, allergens, and budget before you confirm.
              </p>
            </div>
          </div>

          <div>{utilityLinks}</div>
        </section>

        {/* Right ~46%: Calm Progressive Auth / Onboarding Card */}
        <section className="flex w-[46%] items-center justify-end">
          {renderAuthCard("desktop")}
        </section>
      </div>
    </main>
  );
}
