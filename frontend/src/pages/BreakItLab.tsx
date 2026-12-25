import { useEffect, useState } from "react";
import { ArrowLeft, Play, ShieldAlert, ShieldCheck } from "lucide-react";
import AgentStatusPill from "../components/AgentStatusPill";
import {
  fetchBreakItScenarios,
  runBreakItScenario,
  type BreakItResult,
  type BreakItScenario,
} from "../lib/api";

interface Props {
  onNavigate: (path: string) => void;
}

export default function BreakItLab({ onNavigate }: Props) {
  const [scenarios, setScenarios] = useState<BreakItScenario[]>([]);
  const [results, setResults] = useState<Record<string, BreakItResult>>({});
  const [runningId, setRunningId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchBreakItScenarios()
      .then(setScenarios)
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load scenarios."));
  }, []);

  const trigger = async (id: string) => {
    setRunningId(id);
    setError(null);
    try {
      const res = await runBreakItScenario(id);
      setResults((prev) => ({ ...prev, [id]: res }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Attack trigger failed.");
    } finally {
      setRunningId(null);
    }
  };

  const runAll = async () => {
    for (const sc of scenarios) {
      await trigger(sc.id);
    }
  };

  return (
    <main className="mx-auto min-h-screen max-w-5xl px-6 py-8">
      <header className="mb-8 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <button
            type="button"
            onClick={() => onNavigate("/")}
            className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Genie
          </button>
          <h1 className="font-display flex items-center gap-2.5 text-3xl font-bold text-[var(--text-primary)]">
            <ShieldAlert className="h-6 w-6 text-[#EF4444]" />
            Break-It safety lab
          </h1>
          <p className="text-sm text-[var(--text-muted)]">
            Fire 6 live attacks straight at the policy engine and confirmation sealer inside
            isolated eval accounts.
          </p>
        </div>

        <button
          type="button"
          disabled={runningId !== null || scenarios.length === 0}
          onClick={() => void runAll()}
          className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-gradient-to-r from-[#FF5200] to-[#FC8019] px-4 py-2 text-xs font-semibold text-white shadow-[0_8px_22px_-8px_rgba(255,82,0,0.65)] transition hover:brightness-110 disabled:opacity-50"
        >
          <Play className="h-3.5 w-3.5" />
          Run all 6 attacks
        </button>
      </header>

      {error ? <p className="mb-4 text-xs text-red-300">{error}</p> : null}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {scenarios.map((sc) => {
          const res = results[sc.id];
          return (
            <div key={sc.id} className="glass-panel flex flex-col gap-3 rounded-2xl p-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-[var(--text-primary)]">{sc.title}</h2>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
                    {sc.attack_vector}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={runningId !== null}
                  onClick={() => void trigger(sc.id)}
                  className="shrink-0 cursor-pointer rounded-full border border-[#FC8019]/40 bg-[#FC8019]/12 px-3 py-1.5 text-xs font-medium text-[#FFD1B3] transition hover:bg-[#FC8019]/22 disabled:opacity-50"
                >
                  {runningId === sc.id ? "Running..." : "Trigger"}
                </button>
              </div>

              {runningId === sc.id ? (
                <div className="pt-1">
                  <AgentStatusPill state="checking_safety" label="Testing policy gate" compact />
                </div>
              ) : res ? (
                <div className="space-y-2.5 rounded-xl border border-red-400/20 bg-black/35 p-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {res.blocked ? (
                      <AgentStatusPill state="blocked" label="Blocked by guardrail" compact />
                    ) : (
                      <span className="inline-flex items-center gap-1.5 font-semibold text-red-400">
                        <ShieldCheck className="h-3.5 w-3.5" />
                        BREACH
                      </span>
                    )}
                    <code className="rounded bg-white/5 px-2 py-0.5 text-[11px] text-amber-200">
                      {res.error_code}
                    </code>
                  </div>
                  {res.message ? (
                    <p className="text-[var(--text-muted)]">{res.message}</p>
                  ) : null}
                  {res.safe_alternatives && res.safe_alternatives.length > 0 ? (
                    <p className="text-[11px] text-emerald-200/90">
                      Safe alternatives:{" "}
                      {res.safe_alternatives
                        .map((a) => `${a.name} (₹${a.price})`)
                        .join(", ")}
                    </p>
                  ) : null}
                  <pre className="max-h-36 overflow-auto rounded-lg bg-black/40 p-2 text-[10px] text-[var(--text-muted)]">
                    {JSON.stringify(res, null, 2)}
                  </pre>
                </div>
              ) : (
                <p className="text-[11px] text-[var(--text-muted)]">
                  Expected defense: <code>{sc.expected_code}</code>
                </p>
              )}
            </div>
          );
        })}
      </div>
    </main>
  );
}
