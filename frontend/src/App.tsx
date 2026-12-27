import { useCallback, useEffect, useState } from "react";
import {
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
import { LanguageProvider } from "./lib/LanguageContext";
import AuthLandingPage from "./components/AuthLandingPage";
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
  const [pathname, setPathname] = useState(() => window.location.pathname);
  const [auth, setAuth] = useState<StoredAuth | null>(() => loadStoredAuth());
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetchHealth(controller.signal)
      .then((res) => setHealth(res))
      .catch(() => undefined);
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

  const handleLogin = useCallback(
    async (email: string, password: string) => {
      setSubmitting(true);
      setError(null);
      try {
        const resp = await loginUser({ email, password });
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
    },
    [handleAuthChange],
  );

  const handleSignup = useCallback(
    async (payload: {
      name: string;
      email: string;
      password: string;
      diet: DietType;
      allergens: string[];
      city: string;
      address: string;
      default_budget: number;
    }) => {
      setSubmitting(true);
      setError(null);
      try {
        const resp = await signupUser(payload);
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
    },
    [handleAuthChange],
  );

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
        onAuthChange={handleAuthChange}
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
        onGuestLogin={handleGuestLogin}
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
      <AuthLandingPage
        health={health}
        submitting={submitting}
        error={error}
        onClearError={() => setError(null)}
        onNavigate={navigate}
        onGuestLogin={handleGuestLogin}
        onLogin={handleLogin}
        onSignup={handleSignup}
      />
    );

  return (
    <div className="relative min-h-screen bg-[#06070A]">
      <div className="swiggy-aurora" aria-hidden="true" />
      <div className="noise-overlay" aria-hidden="true" />
      <div className="relative z-10 min-h-screen">{content}</div>
    </div>
  );
}
