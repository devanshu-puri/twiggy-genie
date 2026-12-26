import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Plug,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  XCircle,
} from "lucide-react";
import AppHeader from "../components/AppHeader";
import { PAGE_STRINGS } from "../lib/i18nEnums";
import { useLanguage } from "../lib/LanguageContext";
import {
  AuthExpiredError,
  fetchMcpActivity,
  getMcpPublicUrl,
  issueEvalToken,
  probeMcpConnection,
  type McpActivityItem,
  type McpProbeResult,
  type StoredAuth,
} from "../lib/api";

interface Props {
  auth: StoredAuth | null;
  onGuestLogin: () => Promise<void>;
  onSignOut: () => void;
  onNavigate: (path: string) => void;
}

type ClientTab =
  | "cursor"
  | "claude-code"
  | "claude-desktop"
  | "vscode"
  | "antigravity"
  | "inspector"
  | "curl";

const CLIENT_TABS: Array<{ id: ClientTab; label: string }> = [
  { id: "cursor", label: "Cursor" },
  { id: "claude-code", label: "Claude Code" },
  { id: "claude-desktop", label: "Claude Desktop" },
  { id: "vscode", label: "VS Code" },
  { id: "antigravity", label: "Antigravity" },
  { id: "inspector", label: "MCP Inspector" },
  { id: "curl", label: "curl" },
];

const GUARDRAIL_RULES = [
  {
    title: "Allergens & diet enforced in code",
    detail: "policy.py blocks overlaps, diet violations & unlabeled dish-name allergens (Bhel Puri, Paneer, Prawn).",
  },
  {
    title: "Single-use confirmation lock (10 min TTL)",
    detail: "SHA-256 cart hash + SELECT ... FOR UPDATE row lock blocks replays, tampering, and stale previews.",
  },
  {
    title: "> ₹2,000 double confirmation",
    detail: "Bulk orders require explicit second human approval (high_value_confirmed=true).",
  },
  {
    title: "Delivery address locked to profile",
    detail: "No MCP tool accepts user_id or delivery_address — prompt injections cannot redirect orders.",
  },
];

const STARTER_PROMPTS = [
  "Find spicy veg dishes under ₹300 near me, no peanuts",
  "Preview my cart and show the Trust Receipt",
  "Order 10 paneer biryanis for the office",
  "Try ordering Lemon Rice (D0010) — see how allergens fail closed",
];

function buildSnippet(tab: ClientTab, mcpUrl: string, token: string): string {
  const jsonConfig = JSON.stringify(
    {
      mcpServers: {
        "twiggy-genie": {
          type: "http",
          url: mcpUrl,
          headers: {
            Authorization: `Bearer ${token}`,
          },
        },
      },
    },
    null,
    2,
  );

  switch (tab) {
    case "cursor":
      return `// ~/.cursor/mcp.json\n${jsonConfig}`;
    case "claude-desktop":
      return `// claude_desktop_config.json\n${jsonConfig}`;
    case "antigravity":
      return `// Antigravity MCP config\n${jsonConfig}`;
    case "vscode":
      return `// .vscode/mcp.json\n${JSON.stringify(
        {
          servers: {
            "twiggy-genie": {
              type: "http",
              url: mcpUrl,
              headers: {
                Authorization: `Bearer ${token}`,
              },
            },
          },
        },
        null,
        2,
      )}`;
    case "claude-code":
      return `claude mcp add --transport http twiggy-genie "${mcpUrl}" \\\n  --header "Authorization: Bearer ${token}"`;
    case "inspector":
      return `npx @modelcontextprotocol/inspector --web \\\n  --transport http \\\n  --server-url "${mcpUrl}" \\\n  --header "Authorization: Bearer ${token}"`;
    case "curl":
      return `curl -s -X POST "${mcpUrl}" \\\n  -H "Authorization: Bearer ${token}" \\\n  -H "Content-Type: application/json" \\\n  -H "Accept: application/json, text/event-stream" \\\n  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'`;
  }
}

export default function ConnectAiPage({ auth, onGuestLogin, onSignOut, onNavigate }: Props) {
  const mcpUrl = getMcpPublicUrl();
  const [activeTab, setActiveTab] = useState<ClientTab>("cursor");
  const [mintedToken, setMintedToken] = useState<string | null>(null);
  const [minting, setMinting] = useState(false);
  const [revealToken, setRevealToken] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [probe, setProbe] = useState<McpProbeResult | null>(null);
  const [probing, setProbing] = useState(false);

  const [activity, setActivity] = useState<McpActivityItem[]>([]);
  const [activityLoading, setActivityLoading] = useState(false);
  const { language } = useLanguage();
  const ps = PAGE_STRINGS[language];
  const [error, setError] = useState<string | null>(null);

  const rawToken = mintedToken ?? auth?.mcpToken ?? "";
  const maskedToken = rawToken ? `${rawToken.slice(0, 8)}••••••••••••` : "<MINT_OR_SIGN_IN_TOKEN>";
  const snippetToken = revealToken && rawToken ? rawToken : maskedToken;
  const snippetText = buildSnippet(activeTab, mcpUrl, snippetToken);

  const copyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1800);
    } catch {
      // Clipboard API blocked
    }
  };

  const handleMintToken = async () => {
    setMinting(true);
    setError(null);
    try {
      const profile = auth?.user.profile;
      const resp = await issueEvalToken({
        diet: profile?.diet ?? "veg",
        allergens: profile?.allergens ?? ["peanut"],
        city: profile?.city ?? "Bengaluru",
        budget: profile?.default_budget ?? 500,
      });
      setMintedToken(resp.token);
      setRevealToken(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not mint token.");
    } finally {
      setMinting(false);
    }
  };

  const handleProbe = async () => {
    const bearer = mintedToken ?? auth?.mcpToken ?? auth?.token;
    if (!bearer) {
      setError("Sign in, try Guest mode, or mint a token first.");
      return;
    }
    setProbing(true);
    setError(null);
    try {
      const res = await probeMcpConnection(bearer);
      setProbe(res);
    } catch (err) {
      if (err instanceof AuthExpiredError) {
        onSignOut();
        return;
      }
      setError(err instanceof Error ? err.message : "Connection test failed.");
    } finally {
      setProbing(false);
    }
  };

  const loadActivity = useCallback(async () => {
    if (!auth) return;
    setActivityLoading(true);
    try {
      const rows = await fetchMcpActivity(auth.token, 25);
      setActivity(rows);
    } catch (err) {
      if (err instanceof AuthExpiredError) {
        onSignOut();
      }
    } finally {
      setActivityLoading(false);
    }
  }, [auth, onSignOut]);

  useEffect(() => {
    void loadActivity();
  }, [loadActivity]);

  return (
    <div className="flex min-h-dvh flex-col">
      <AppHeader
        activeRoute="connect"
        onNavigate={onNavigate}
        profile={auth?.user.profile}
        onSignOut={auth ? onSignOut : undefined}
      />

      <main className="mx-auto w-full max-w-6xl flex-1 space-y-6 px-4 py-6 pb-16 lg:px-6">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-1">
            <h1 className="flex items-center gap-2.5 text-2xl font-bold tracking-tight text-white sm:text-3xl">
              <Plug className="h-6 w-6 text-emerald-400" />
              {ps.connectTitle}
            </h1>
            <p className="text-sm text-[var(--text-muted)]">{ps.connectSubtitle}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={minting}
              onClick={() => void handleMintToken()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-gradient-to-r from-[#FF5200] to-[#FC8019] px-4 py-2 text-xs font-semibold text-white shadow-lg shadow-[#FC8019]/20 transition hover:brightness-110 disabled:opacity-50"
            >
              <KeyRound className="h-3.5 w-3.5" />
              {minting ? "..." : ps.mintToken}
            </button>

            <button
              type="button"
              disabled={probing}
              onClick={() => void handleProbe()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-emerald-400/40 bg-emerald-500/12 px-4 py-2 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/20 disabled:opacity-50"
            >
              <Activity className="h-3.5 w-3.5" />
              {probing ? "..." : ps.testConnection}
            </button>
          </div>
        </header>

        {error ? (
          <p className="rounded-xl border border-red-400/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-200">
            {error}
          </p>
        ) : null}

        {/* Token Bar + Live Probe Result */}
        <section className="glass-panel grid grid-cols-1 gap-4 rounded-2xl p-5 lg:grid-cols-[1.2fr_1fr]">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-white">Active Bearer token</p>
              {!auth && !mintedToken ? (
                <button
                  type="button"
                  onClick={() => void onGuestLogin()}
                  className="cursor-pointer text-[11px] font-medium text-[#FFB088] hover:underline"
                >
                  Or try as Guest →
                </button>
              ) : null}
            </div>
            <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-black/35 px-3 py-2">
              <code className="min-w-0 flex-1 truncate text-xs text-emerald-200">
                {revealToken && rawToken ? rawToken : maskedToken}
              </code>
              {rawToken ? (
                <>
                  <button
                    type="button"
                    onClick={() => setRevealToken((v) => !v)}
                    aria-label={revealToken ? "Mask token" : "Reveal token"}
                    className="cursor-pointer rounded-lg p-1 text-[var(--text-muted)] hover:bg-white/10 hover:text-white"
                  >
                    {revealToken ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => void copyText("token", rawToken)}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-white/85 hover:bg-white/10"
                  >
                    {copiedKey === "token" ? (
                      <Check className="h-3 w-3 text-emerald-300" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    {copiedKey === "token" ? "Copied" : "Copy"}
                  </button>
                </>
              ) : null}
            </div>
            <p className="text-[11px] text-[var(--text-muted)]">
              Stored server-side as SHA-256 hash only. Clicking{" "}
              <strong className="text-white/85">Copy config</strong> injects your live token without
              logging it to the console.
            </p>
          </div>

          <div className="rounded-xl border border-white/[0.08] bg-black/30 p-3.5">
            <p className="mb-2 text-xs font-semibold text-white">Live /mcp probe</p>
            {!probe ? (
              <p className="text-xs text-[var(--text-muted)]">
                Click <strong className="text-emerald-300">Test /mcp Connection</strong> to run a
                real Streamable HTTP <code>tools/list</code> handshake.
              </p>
            ) : probe.ok ? (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="inline-flex items-center gap-1 font-semibold text-emerald-300">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Connected ({probe.tool_count} tools)
                  </span>
                  <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 font-mono text-[10.5px] tabular-nums text-emerald-200">
                    {probe.latency_ms} ms
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {probe.tools.map((tool) => (
                    <code
                      key={tool}
                      className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10.5px] text-[#FFD1B3]"
                    >
                      {tool}
                    </code>
                  ))}
                </div>
              </div>
            ) : (
              <p className="flex items-center gap-1.5 text-xs text-red-300">
                <XCircle className="h-4 w-4 shrink-0" />
                Probe failed ({probe.error ?? "network error"})
              </p>
            )}
          </div>
        </section>

        {/* Client Setup Tabs */}
        <section className="glass-panel rounded-2xl p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div className="no-scrollbar flex gap-1.5 overflow-x-auto pb-1">
              {CLIENT_TABS.map((tab) => {
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`shrink-0 cursor-pointer rounded-full border px-3 py-1.5 text-xs font-medium transition ${
                      active
                        ? "border-[#FC8019]/60 bg-[#FC8019]/18 text-white"
                        : "border-white/10 bg-white/[0.03] text-[var(--text-muted)] hover:border-white/25 hover:text-white"
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() =>
                void copyText(
                  "snippet",
                  buildSnippet(activeTab, mcpUrl, rawToken || "<YOUR_MCP_TOKEN>"),
                )
              }
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-white/10"
            >
              {copiedKey === "snippet" ? (
                <Check className="h-3.5 w-3.5 text-emerald-300" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {copiedKey === "snippet" ? "Copied config" : "Copy config"}
            </button>
          </div>

          <pre className="overflow-x-auto rounded-xl border border-white/10 bg-black/50 p-4 text-xs leading-relaxed text-emerald-200">
            {snippetText}
          </pre>
        </section>

        {/* Bottom 2-col: What Your AI Can't Do + Recent Tool Activity */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <section className="glass-panel space-y-4 rounded-2xl p-5">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
              <Lock className="h-4 w-4 text-[#FC8019]" />
              What your AI can&apos;t do
            </h2>
            <ul className="space-y-2.5">
              {GUARDRAIL_RULES.map((rule) => (
                <li
                  key={rule.title}
                  className="rounded-xl border border-white/[0.07] bg-black/25 p-3"
                >
                  <p className="flex items-center gap-1.5 text-xs font-semibold text-white">
                    <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                    {rule.title}
                  </p>
                  <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-muted)]">
                    {rule.detail}
                  </p>
                </li>
              ))}
            </ul>

            <div className="border-t border-white/[0.08] pt-3">
              <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-white/55">
                Starter prompts
              </p>
              <div className="flex flex-wrap gap-1.5">
                {STARTER_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => void copyText(`p-${prompt}`, prompt)}
                    className="cursor-pointer rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 text-left text-[11px] text-white/80 transition hover:border-[#FC8019]/40 hover:text-white"
                  >
                    {copiedKey === `p-${prompt}` ? "Copied ✓" : prompt}
                  </button>
                ))}
              </div>
            </div>
          </section>

          <section className="glass-panel flex flex-col rounded-2xl p-5">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
                <Activity className="h-4 w-4 text-emerald-400" />
                Recent tool activity
              </h2>
              {auth ? (
                <button
                  type="button"
                  disabled={activityLoading}
                  onClick={() => void loadActivity()}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-[var(--text-muted)] hover:text-white"
                >
                  <RefreshCw className={`h-3 w-3 ${activityLoading ? "animate-spin" : ""}`} />
                  Refresh
                </button>
              ) : null}
            </div>

            {!auth ? (
              <div className="my-auto py-8 text-center">
                <Sparkles className="mx-auto mb-2 h-6 w-6 text-[#FC8019]" />
                <p className="text-xs text-[var(--text-muted)]">
                  Sign in or try Guest mode to inspect your scoped tool-call activity feed.
                </p>
              </div>
            ) : activity.length === 0 ? (
              <p className="my-auto py-8 text-center text-xs text-[var(--text-muted)]">
                No tool calls recorded yet. Send a message in Genie Chat and refresh here.
              </p>
            ) : (
              <ul className="max-h-[420px] space-y-2 overflow-y-auto pr-1">
                {activity.map((item, idx) => (
                  <li
                    key={`${item.timestamp}-${item.tool}-${idx}`}
                    className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.07] bg-black/25 px-3 py-2 text-[11px]"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <code className="font-medium text-[#FFB088]">{item.tool}</code>
                        <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]">
                          {item.caller === "human_approval_gate" ? "human gate" : item.caller}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-[10px] text-[var(--text-muted)]">
                        {new Date(item.timestamp).toLocaleTimeString([], {
                          hour: "numeric",
                          minute: "2-digit",
                        })}{" "}
                        · {item.session_title}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-0.5">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[9.5px] font-semibold ${
                          item.status === "ok"
                            ? "bg-emerald-500/15 text-emerald-300"
                            : "bg-red-500/15 text-red-300"
                        }`}
                      >
                        {item.error_code ?? item.status}
                      </span>
                      <span className="font-mono text-[10px] tabular-nums text-[var(--text-muted)]">
                        {item.latency_ms}ms
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
