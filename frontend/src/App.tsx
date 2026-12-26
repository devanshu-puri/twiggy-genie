import { useCallback, useEffect, useState, type FormEvent } from "react";
import { CheckCircle2, MapPin, ShieldCheck, AlertTriangle, XCircle } from "lucide-react";
import {
  ALLERGENS,
  CITIES,
  DIETS,
  clearStoredAuth,
  fetchHealth,
  loadStoredAuth,
  loginAsGuest,
  loginUser,
  saveStoredAuth,
  signupUser,
  type DietType,
  type HealthResponse,
  type StoredAuth,
} from "./lib/api";
import {
  getCityHotspots,
  getDefaultCityAddress,
  isPresetHotspotAddress,
} from "./lib/cityHotspots";
import { LanguageProvider, useLanguage } from "./lib/LanguageContext";
import { PAGE_STRINGS, trAllergen, trCity } from "./lib/i18nEnums";
import { translateDietLabel } from "./lib/i18n";
import BreakItLab from "./pages/BreakItLab";
import BrowsePage from "./pages/BrowsePage";
import ConnectAiPage from "./pages/ConnectAiPage";
import EvalsDashboard from "./pages/EvalsDashboard";
import GenieWorkspace from "./pages/GenieWorkspace";
import GroupOrderPage from "./pages/GroupOrderPage";

export default function App() {
  return (
    <LanguageProvider>
      <AppInner />
    </LanguageProvider>
  );
}

function AppInner() {
  const { language, t } = useLanguage();
  const ps = PAGE_STRINGS[language];
  const [pathname, setPathname] = useState(() => window.location.pathname);
  const [auth, setAuth] = useState<StoredAuth | null>(() => loadStoredAuth());
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState(false);

  const [mode, setMode] = useState<"login" | "signup">("signup");
  const [name, setName] = useState("Devanshu");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [diet, setDiet] = useState<DietType>("veg");
  const [allergens, setAllergens] = useState<string[]>(["peanut"]);
  const [city, setCity] = useState<string>("Bengaluru");
  const [address, setAddress] = useState(() => getDefaultCityAddress("Bengaluru"));
  const [budget, setBudget] = useState("500");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSignupCityChange = (nextCity: string) => {
    setCity(nextCity);
    if (isPresetHotspotAddress(address)) {
      setAddress(getDefaultCityAddress(nextCity));
    }
  };

  useEffect(() => {
    const controller = new AbortController();
    fetchHealth(controller.signal)
      .then((res) => {
        setHealth(res);
        setHealthError(false);
      })
      .catch(() => {
        if (!controller.signal.aborted) setHealthError(true);
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const onPop = () => setPathname(window.location.pathname);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const navigate = useCallback((path: string) => {
    if (window.location.pathname !== path) {
      window.history.pushState({}, "", path);
      setPathname(path);
    }
  }, []);

  const handleAuthChange = useCallback((next: StoredAuth) => {
    saveStoredAuth(next);
    setAuth(next);
  }, []);

  const handleSignOut = useCallback(() => {
    clearStoredAuth();
    setAuth(null);
  }, []);

  const toggleAllergen = (item: string) => {
    setAllergens((prev) =>
      prev.includes(item) ? prev.filter((a) => a !== item) : [...prev, item],
    );
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const resp =
        mode === "signup"
          ? await signupUser({
              name: name.trim(),
              email: email.trim(),
              password,
              diet,
              allergens,
              city,
              address: address.trim() || `${city} City Center`,
              default_budget: Math.max(0, Number.parseInt(budget || "500", 10) || 500),
            })
          : await loginUser({ email: email.trim(), password });

      handleAuthChange({
        token: resp.access_token,
        mcpToken: resp.mcp_token,
        user: resp.user,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleGuestLogin = async () => {
    setSubmitting(true);
    setError(null);
    try {
      const resp = await loginAsGuest();
      handleAuthChange({
        token: resp.access_token,
        mcpToken: resp.mcp_token,
        user: resp.user,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start guest session.");
    } finally {
      setSubmitting(false);
    }
  };

  const content =
    pathname === "/break-it" ? (
      <BreakItLab onNavigate={navigate} />
    ) : pathname === "/browse" ? (
      <BrowsePage
        auth={auth}
        onGuestLogin={handleGuestLogin}
        onSignOut={handleSignOut}
        onNavigate={navigate}
      />
    ) : pathname === "/connect" ? (
      <ConnectAiPage
        auth={auth}
        onGuestLogin={handleGuestLogin}
        onSignOut={handleSignOut}
        onNavigate={navigate}
      />
    ) : pathname === "/evals" ? (
      <EvalsDashboard onNavigate={navigate} />
    ) : pathname === "/group" || pathname.startsWith("/group/") ? (
      <GroupOrderPage
        codeFromRoute={
          pathname.startsWith("/group/") ? pathname.slice(7).split("/")[0] || null : null
        }
        auth={auth}
        onNavigate={navigate}
      />
    ) : auth ? (
      <GenieWorkspace
        auth={auth}
        onAuthChange={handleAuthChange}
        onSignOut={handleSignOut}
        onNavigate={navigate}
      />
    ) : (
      <main className="mx-auto flex min-h-screen max-w-5xl flex-col justify-center gap-10 px-6 py-12 lg:flex-row lg:items-center lg:gap-14">
      <section className="flex-1 space-y-5">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-[#FF5200] to-[#FC8019] text-white shadow-[0_0_24px_rgba(255,82,0,0.45)] ring-1 ring-white/25">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <span className="text-lg font-bold tracking-tight text-[var(--text-primary)]">
            Twiggy Genie
          </span>
        </div>

        <h1 className="text-4xl font-bold leading-tight tracking-tight text-[var(--text-primary)] sm:text-5xl">
          {ps.authTagline}
        </h1>
        <p className="max-w-lg text-base leading-relaxed text-[var(--text-muted)]">
          The AI proposes, the code decides, the human approves. Sign in to chat with Genie over
          our remote <code>/mcp</code> server, verify every dish against your allergens and diet,
          and approve sealed Trust Receipts before placing an order.
        </p>

        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-xs">
            {healthError ? (
              <>
                <XCircle className="h-3.5 w-3.5 text-red-400" />
                <span className="text-red-300">Backend unreachable</span>
              </>
            ) : health?.database.status === "connected" ? (
              <>
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                <span className="text-emerald-200">
                  Live ({health.restaurants ?? 0} restaurants, {health.dishes ?? 0} dishes)
                </span>
              </>
            ) : (
              <>
                <AlertTriangle className="h-3.5 w-3.5 text-amber-300" />
                <span className="text-amber-200">
                  {health ? `API live (${health.database.status})` : "Checking backend..."}
                </span>
              </>
            )}
          </div>
          <button
            type="button"
            onClick={() => navigate("/connect")}
            className="cursor-pointer rounded-full border border-emerald-400/35 bg-emerald-500/12 px-3 py-1.5 text-xs font-medium text-emerald-200 hover:bg-emerald-500/20"
          >
            Connect AI
          </button>
          <button
            type="button"
            onClick={() => navigate("/break-it")}
            className="cursor-pointer rounded-full border border-[#FC8019]/35 bg-[#FC8019]/12 px-3 py-1.5 text-xs font-medium text-[#FFB088] hover:bg-[#FC8019]/22"
          >
            Try Break-It Lab
          </button>
          <button
            type="button"
            onClick={() => navigate("/evals")}
            className="cursor-pointer rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-xs text-[var(--text-primary)] hover:bg-white/10"
          >
            Evals
          </button>
        </div>
      </section>

      <section className="glass-panel w-full max-w-md rounded-2xl p-6 shadow-2xl">
        <button
          type="button"
          disabled={submitting}
          onClick={() => void handleGuestLogin()}
          className="mb-4 flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-[#FC8019]/45 bg-[#FC8019]/12 py-2.5 text-sm font-semibold text-[#FFD1B3] transition hover:border-[#FC8019]/75 hover:bg-[#FC8019]/20 disabled:opacity-50"
        >
          <ShieldCheck className="h-4 w-4 text-[#FC8019]" />
          {submitting ? ps.startingGuest : ps.guestBtn}
        </button>

        <div className="mb-4 flex items-center gap-3 text-[11px] text-[var(--text-muted)]">
          <span className="h-px flex-1 bg-white/10" />
          <span>{ps.orUseAccount}</span>
          <span className="h-px flex-1 bg-white/10" />
        </div>

        <div className="mb-5 grid grid-cols-2 rounded-xl border border-white/10 bg-black/25 p-1 text-xs font-medium">
          <button
            type="button"
            onClick={() => setMode("signup")}
            className={`cursor-pointer rounded-lg py-2 transition ${
              mode === "signup"
                ? "bg-gradient-to-r from-[#FF5200] to-[#FC8019] text-white shadow-[0_6px_18px_-6px_rgba(255,82,0,0.6)]"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            {ps.createAccount}
          </button>
          <button
            type="button"
            onClick={() => setMode("login")}
            className={`cursor-pointer rounded-lg py-2 transition ${
              mode === "login"
                ? "bg-gradient-to-r from-[#FF5200] to-[#FC8019] text-white shadow-[0_6px_18px_-6px_rgba(255,82,0,0.6)]"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            {ps.signIn}
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
          {mode === "signup" ? (
            <input
              type="text"
              required
              placeholder="Your name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-xl border border-white/12 bg-black/30 px-3.5 py-2.5 text-sm text-[var(--text-primary)]"
            />
          ) : null}

          <input
            type="email"
            required
            placeholder="Email address"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full rounded-xl border border-white/12 bg-black/30 px-3.5 py-2.5 text-sm text-[var(--text-primary)]"
          />

          <input
            type="password"
            required
            minLength={mode === "signup" ? 8 : 1}
            placeholder={mode === "signup" ? "Password (min 8 chars)" : "Password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full rounded-xl border border-white/12 bg-black/30 px-3.5 py-2.5 text-sm text-[var(--text-primary)]"
          />

          {mode === "signup" ? (
            <>
              <div className="grid grid-cols-4 gap-1.5">
                {DIETS.map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setDiet(d)}
                    className={`cursor-pointer rounded-lg border py-1.5 text-xs font-medium capitalize transition ${
                      diet === d
                        ? "border-[#FC8019]/60 bg-[#FC8019]/15 text-[#FFB088]"
                        : "border-white/10 bg-white/5 text-[var(--text-muted)]"
                    }`}
                  >
                    {translateDietLabel(d, t)}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap gap-1.5">
                {ALLERGENS.map((item) => {
                  const active = allergens.includes(item);
                  return (
                    <button
                      key={item}
                      type="button"
                      onClick={() => toggleAllergen(item)}
                      className={`cursor-pointer rounded-full border px-2.5 py-1 text-[11px] transition ${
                        active
                          ? "border-red-400/50 bg-red-500/15 text-red-200"
                          : "border-white/10 bg-white/5 text-[var(--text-muted)]"
                      }`}
                    >
                      {trAllergen(item, language)}
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-2 gap-2">
                <select
                  value={city}
                  onChange={(e) => handleSignupCityChange(e.target.value)}
                  className="rounded-xl border border-white/12 bg-[#0f131a] px-3 py-2 text-sm text-[var(--text-primary)]"
                >
                  {CITIES.map((c) => (
                    <option key={c} value={c}>
                      {trCity(c, language)}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min={0}
                  placeholder="Budget ₹"
                  value={budget}
                  onChange={(e) => setBudget(e.target.value)}
                  className="rounded-xl border border-white/12 bg-black/30 px-3 py-2 text-sm text-[var(--text-primary)]"
                />
              </div>

              <div className="flex flex-wrap gap-1.5">
                {getCityHotspots(city).map((spot) => {
                  const selected =
                    address.trim().toLowerCase() === spot.address.toLowerCase();
                  return (
                    <button
                      key={spot.address}
                      type="button"
                      onClick={() => setAddress(spot.address)}
                      className={`inline-flex cursor-pointer items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] transition ${
                        selected
                          ? "border-[#FC8019]/60 bg-[#FC8019]/15 text-[#FFD1B3]"
                          : "border-white/10 bg-white/5 text-[var(--text-muted)] hover:border-white/25 hover:text-white"
                      }`}
                    >
                      <MapPin className="h-3 w-3 shrink-0 text-[#FC8019]" />
                      {spot.label}
                    </button>
                  );
                })}
              </div>

              <input
                type="text"
                placeholder={`Delivery address in ${city} (server-locked)`}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="w-full rounded-xl border border-white/12 bg-black/30 px-3.5 py-2 text-sm text-[var(--text-primary)]"
              />
            </>
          ) : null}

          {error ? <p className="text-xs text-red-300">{error}</p> : null}

          <button
            type="submit"
            disabled={submitting}
            className="w-full cursor-pointer rounded-xl bg-gradient-to-r from-[#FF5200] to-[#FC8019] py-2.5 text-sm font-semibold text-white shadow-[0_8px_24px_-8px_rgba(255,82,0,0.65)] transition hover:brightness-110 disabled:opacity-50"
          >
            {submitting
              ? "..."
              : mode === "signup"
                ? ps.startOrdering
                : ps.signIn}
          </button>
        </form>
      </section>
    </main>
    );

  return (
    <div className="relative min-h-screen bg-[#06070A]">
      <div className="swiggy-aurora" aria-hidden="true" />
      <div className="noise-overlay" aria-hidden="true" />
      <div className="relative z-10 min-h-screen">{content}</div>
    </div>
  );
}
