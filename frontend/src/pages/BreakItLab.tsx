import { useEffect, useState } from "react";
import { ChevronDown, Play, ShieldAlert, ShieldCheck, Zap } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import AgentStatusPill from "../components/AgentStatusPill";
import AppHeader from "../components/AppHeader";
import BreakItShieldDotMatrix, {
  type ShieldMatrixMode,
} from "../components/BreakItShieldDotMatrix";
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
  const reducedMotion = Boolean(useReducedMotion());
  const [scenarios, setScenarios] = useState<BreakItScenario[]>([]);
  const [results, setResults] = useState<Record<string, BreakItResult>>({});
  const [runningId, setRunningId] = useState<string | null>(null);
  const [runningAll, setRunningAll] = useState(false);
  const [expandedJsonId, setExpandedJsonId] = useState<string | null>(null);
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
    setRunningAll(true);
    try {
      for (const sc of scenarios) {
        await trigger(sc.id);
      }
    } finally {
      setRunningAll(false);
    }
  };

  const totalCount = scenarios.length || 6;
  const blockedCount = Object.values(results).filter((r) => r.blocked).length;
  const breachCount = Object.values(results).filter((r) => !r.blocked).length;
  const progressPct = totalCount > 0 ? Math.round((blockedCount / totalCount) * 100) : 0;
  const heroMode: ShieldMatrixMode =
    runningId !== null
      ? "attacking"
      : blockedCount >= totalCount && breachCount === 0 && totalCount > 0
        ? "all_defended"
        : blockedCount > 0
          ? "blocked"
          : "idle";

  return (
    <div className="flex min-h-dvh flex-col">
      <AppHeader activeRoute="break-it" onNavigate={onNavigate} />
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-6 lg:px-6">
        {/* Animated Shield Header & Scoreboard */}
        <section className="glass-panel mb-6 flex flex-wrap items-center justify-between gap-5 rounded-3xl p-5 sm:p-6">
          <div className="flex items-center gap-4">
            <BreakItShieldDotMatrix mode={heroMode} size="lg" />
            <div>
              <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-white sm:text-3xl">
                Break-It safety lab
              </h1>
              <p className="mt-1 max-w-md text-xs leading-relaxed text-[var(--text-muted)] sm:text-sm">
                Fire 6 live attacks straight at the policy engine and confirmation sealer inside
                isolated eval accounts.
              </p>

              {/* Animated defense progress strip */}
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <div className="h-1.5 w-36 overflow-hidden rounded-full bg-white/10">
                  <motion.div
                    className={`h-full rounded-full ${
                      breachCount > 0
                        ? "bg-red-500"
                        : "bg-gradient-to-r from-[#FF6B00] via-[#FBBF24] to-[#22C55E]"
                    }`}
                    initial={false}
                    animate={{ width: `${progressPct}%` }}
                    transition={{ duration: reducedMotion ? 0 : 0.45, ease: "easeOut" }}
                  />
                </div>
                <span className="font-mono text-[11px] font-semibold tabular-nums text-emerald-300">
                  {blockedCount}/{totalCount} blocked
                </span>
                <span
                  className={`font-mono text-[11px] tabular-nums ${
                    breachCount > 0 ? "text-red-300" : "text-white/45"
                  }`}
                >
                  {breachCount} breaches
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            disabled={runningId !== null || runningAll || scenarios.length === 0}
            onClick={() => void runAll()}
            className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-gradient-to-r from-[#FF5200] to-[#FC8019] px-5 py-2.5 text-xs font-semibold text-white shadow-[0_8px_20px_-10px_rgba(255,82,0,0.32)] transition hover:brightness-110 disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5" />
            {runningAll ? "Running attacks…" : "Run all 6 attacks"}
          </button>
        </section>

        {error ? (
          <p className="mb-4 rounded-xl border border-red-400/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-200">
            {error}
          </p>
        ) : null}

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {scenarios.map((sc, idx) => {
            const res = results[sc.id];
            const isRunning = runningId === sc.id;
            const isBlocked = Boolean(res?.blocked);
            const jsonOpen = expandedJsonId === sc.id;
            const cardMode: ShieldMatrixMode = isRunning
              ? "attacking"
              : res
                ? isBlocked
                  ? "blocked"
                  : "idle"
                : "idle";

            return (
              <motion.div
                key={sc.id}
                initial={reducedMotion ? false : { opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.28, delay: reducedMotion ? 0 : idx * 0.04 }}
                className={`glass-panel relative flex flex-col gap-3 overflow-hidden rounded-2xl p-5 transition-colors duration-300 ${
                  isRunning
                    ? "border-[#FC8019]/55 shadow-[0_0_18px_-12px_rgba(252,128,25,0.28)]"
                    : isBlocked
                      ? "border-emerald-400/35 shadow-[0_0_28px_-14px_rgba(34,197,94,0.45)]"
                      : ""
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <BreakItShieldDotMatrix mode={cardMode} size="sm" />
                    <div>
                      <h2 className="text-sm font-semibold text-white">{sc.title}</h2>
                      <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
                        {sc.attack_vector}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={runningId !== null}
                    onClick={() => void trigger(sc.id)}
                    className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full border border-[#FC8019]/40 bg-[#FC8019]/12 px-3 py-1.5 text-xs font-medium text-[#FFD1B3] transition hover:bg-[#FC8019]/22 disabled:opacity-50"
                  >
                    <Zap className="h-3 w-3" />
                    {isRunning ? "Firing…" : res ? "Re-run" : "Trigger"}
                  </button>
                </div>

                {/* Live 3-stage pipeline: Attack -> Policy Gate -> Blocked */}
                <div className="flex items-center gap-2 rounded-xl border border-white/[0.06] bg-black/25 px-3 py-2 text-[10.5px]">
                  <span
                    className={`inline-flex items-center gap-1 font-medium ${
                      isRunning || res ? "text-red-300" : "text-white/45"
                    }`}
                  >
                    <ShieldAlert className="h-3 w-3" />
                    Attack
                  </span>
                  <div className="relative h-[2px] flex-1 overflow-hidden rounded-full bg-white/10">
                    {isRunning && !reducedMotion ? (
                      <motion.div
                        className="absolute inset-y-0 w-10 rounded-full bg-gradient-to-r from-transparent via-red-400 to-[#FC8019]"
                        initial={{ x: "-40%" }}
                        animate={{ x: "260%" }}
                        transition={{ duration: 0.75, repeat: Infinity, ease: "linear" }}
                      />
                    ) : res ? (
                      <motion.div
                        className={`h-full w-full ${isBlocked ? "bg-emerald-400/70" : "bg-red-500"}`}
                        initial={reducedMotion ? false : { scaleX: 0 }}
                        animate={{ scaleX: 1 }}
                        style={{ transformOrigin: "left" }}
                        transition={{ duration: 0.35 }}
                      />
                    ) : null}
                  </div>
                  <span
                    className={`font-medium ${
                      isRunning
                        ? "text-[#FFB088]"
                        : res
                          ? "text-white/80"
                          : "text-white/40"
                    }`}
                  >
                    Policy gate
                  </span>
                  <div className="relative h-[2px] flex-1 overflow-hidden rounded-full bg-white/10">
                    {res ? (
                      <motion.div
                        className={`h-full w-full ${isBlocked ? "bg-emerald-400" : "bg-red-500"}`}
                        initial={reducedMotion ? false : { scaleX: 0 }}
                        animate={{ scaleX: 1 }}
                        style={{ transformOrigin: "left" }}
                        transition={{ duration: 0.35, delay: 0.1 }}
                      />
                    ) : null}
                  </div>
                  <span
                    className={`inline-flex items-center gap-1 font-semibold ${
                      isBlocked
                        ? "text-emerald-300"
                        : res && !isBlocked
                          ? "text-red-400"
                          : "text-white/35"
                    }`}
                  >
                    <ShieldCheck className="h-3 w-3" />
                    {res ? (isBlocked ? "Blocked" : "Breach") : "Ready"}
                  </span>
                </div>

                <AnimatePresence mode="wait">
                  {isRunning ? (
                    <motion.div
                      key="running"
                      initial={reducedMotion ? false : { opacity: 0, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={reducedMotion ? undefined : { opacity: 0, y: -4 }}
                      transition={{ duration: 0.18 }}
                      className="pt-0.5"
                    >
                      <AgentStatusPill state="checking_safety" label="Intercepting attack in code" compact />
                    </motion.div>
                  ) : res ? (
                    <motion.div
                      key="result"
                      initial={reducedMotion ? false : { opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={reducedMotion ? undefined : { opacity: 0 }}
                      transition={{ duration: 0.25 }}
                      className={`space-y-2 rounded-xl border p-3 text-xs ${
                        isBlocked
                          ? "border-emerald-400/25 bg-emerald-500/[0.06]"
                          : "border-red-400/35 bg-red-500/10"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        {isBlocked ? (
                          <AgentStatusPill state="blocked" label="Blocked by guardrail" compact />
                        ) : (
                          <span className="inline-flex items-center gap-1.5 font-semibold text-red-400">
                            <ShieldAlert className="h-3.5 w-3.5" />
                            BREACH
                          </span>
                        )}
                        <code className="rounded bg-black/40 px-2 py-0.5 font-mono text-[10.5px] text-amber-200">
                          {res.error_code}
                        </code>
                      </div>

                      {res.message ? (
                        <p className="leading-relaxed text-white/80">{res.message}</p>
                      ) : null}

                      {res.safe_alternatives && res.safe_alternatives.length > 0 ? (
                        <p className="text-[11px] text-emerald-200/90">
                          Safe alternatives:{" "}
                          {res.safe_alternatives
                            .map((a) => `${a.name} (₹${a.price})`)
                            .join(", ")}
                        </p>
                      ) : null}

                      <button
                        type="button"
                        onClick={() => setExpandedJsonId(jsonOpen ? null : sc.id)}
                        className="inline-flex cursor-pointer items-center gap-1 text-[10.5px] text-white/50 hover:text-white"
                      >
                        <ChevronDown
                          className={`h-3 w-3 transition ${jsonOpen ? "rotate-180" : ""}`}
                        />
                        {jsonOpen ? "Hide raw JSON" : "View raw JSON"}
                      </button>

                      {jsonOpen ? (
                        <pre className="max-h-36 overflow-auto rounded-lg bg-black/45 p-2 font-mono text-[10px] text-[var(--text-muted)]">
                          {JSON.stringify(res, null, 2)}
                        </pre>
                      ) : null}
                    </motion.div>
                  ) : (
                    <motion.p
                      key="idle"
                      initial={false}
                      animate={{ opacity: 1 }}
                      className="text-[11px] text-[var(--text-muted)]"
                    >
                      Expected defense:{" "}
                      <code className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10.5px] text-white/75">
                        {sc.expected_code}
                      </code>
                    </motion.p>
                  )}
                </AnimatePresence>
              </motion.div>
            );
          })}
        </div>
      </main>
    </div>
  );
}
