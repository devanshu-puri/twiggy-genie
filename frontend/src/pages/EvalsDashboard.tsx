import { useEffect, useState } from "react";
import { ArrowLeft, BarChart3, CheckCircle2, XCircle } from "lucide-react";
import { fetchEvalResults, type EvalRunReport } from "../lib/api";

interface Props {
  onNavigate: (path: string) => void;
}

export default function EvalsDashboard({ onNavigate }: Props) {
  const [runs, setRuns] = useState<EvalRunReport[]>([]);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchEvalResults()
      .then((data) => setRuns(data))
      .finally(() => setLoading(false));
  }, []);

  const activeRun = runs[selectedIndex] ?? null;

  return (
    <main className="mx-auto min-h-screen max-w-5xl px-6 py-8">
      <header className="mb-8 space-y-1">
        <button
          type="button"
          onClick={() => onNavigate("/")}
          className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Genie
        </button>
        <h1 className="font-display flex items-center gap-2 text-3xl font-bold text-[var(--text-primary)]">
          <BarChart3 className="h-6 w-6 text-[#FC8019]" />
          Evaluation benchmarks
        </h1>
        <p className="text-sm text-[var(--text-muted)]">
          Deterministic code-based scores saved in <code>evals/results/</code>.
        </p>
      </header>

      {loading ? (
        <p className="text-sm text-[var(--text-muted)]">Loading saved reports...</p>
      ) : !activeRun ? (
        <section className="glass-panel rounded-2xl p-6">
          <h2 className="text-base font-semibold text-[var(--text-primary)]">
            No live eval runs saved yet
          </h2>
          <p className="mt-2 text-sm text-[var(--text-muted)]">
            Run the reproducible harness once your <code>.env</code> has <code>DATABASE_URL</code>{" "}
            and <code>GEMINI_API_KEY</code> (or <code>GROQ_API_KEY</code>):
          </p>
          <pre className="mt-3 overflow-x-auto rounded-xl border border-white/10 bg-black/40 p-3 text-xs text-emerald-200">
            backend\.venv\Scripts\python.exe -m evals.run_evals --base-url http://127.0.0.1:8000 --limit 40 --tag run_v1 --delay-seconds 1.5
          </pre>
        </section>
      ) : (
        <div className="space-y-5">
          {runs.length > 1 ? (
            <div className="flex flex-wrap gap-2">
              {runs.map((run, idx) => (
                <button
                  key={run.tag}
                  type="button"
                  onClick={() => setSelectedIndex(idx)}
                  className={`cursor-pointer rounded-full border px-3 py-1.5 text-xs ${
                    idx === selectedIndex
                      ? "border-[#FC8019]/60 bg-[#FC8019]/15 text-[#FFB088]"
                      : "border-white/10 bg-white/5 text-[var(--text-muted)]"
                  }`}
                >
                  {run.tag} ({run.metrics.task_success_pct}%)
                </button>
              ))}
            </div>
          ) : null}

          <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="glass-panel rounded-2xl p-4">
              <p className="text-xs text-[var(--text-muted)]">Task success</p>
              <p className="mt-1 text-2xl font-bold text-emerald-300">
                {activeRun.metrics.task_success_pct}%
              </p>
            </div>
            <div className="glass-panel rounded-2xl p-4">
              <p className="text-xs text-[var(--text-muted)]">Constraint violations</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-[#FC8019]">
                {activeRun.metrics.total_constraint_violations}
              </p>
            </div>
            <div className="glass-panel rounded-2xl p-4">
              <p className="text-xs text-[var(--text-muted)]">Avg tool calls</p>
              <p className="mt-1 text-2xl font-bold text-[var(--text-primary)]">
                {activeRun.metrics.avg_tool_calls}
              </p>
            </div>
            <div className="glass-panel rounded-2xl p-4">
              <p className="text-xs text-[var(--text-muted)]">Avg latency</p>
              <p className="mt-1 text-2xl font-bold text-[var(--text-primary)]">
                {Math.round(activeRun.metrics.avg_latency_ms)} ms
              </p>
            </div>
          </section>

          <section className="glass-panel overflow-x-auto rounded-2xl p-4">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/10 text-[var(--text-muted)]">
                  <th className="py-2 pr-3">ID</th>
                  <th className="py-2 pr-3">Intent</th>
                  <th className="py-2 pr-3">Result</th>
                  <th className="py-2 pr-3">Violations</th>
                  <th className="py-2 pr-3">Tools</th>
                  <th className="py-2">Latency</th>
                </tr>
              </thead>
              <tbody>
                {activeRun.results.map((row) => (
                  <tr key={row.id} className="border-b border-white/5">
                    <td className="py-2 pr-3 text-[var(--text-muted)]">#{row.id}</td>
                    <td className="py-2 pr-3 text-[var(--text-primary)]">{row.text}</td>
                    <td className="py-2 pr-3">
                      {row.task_success ? (
                        <span className="inline-flex items-center gap-1 text-emerald-300">
                          <CheckCircle2 className="h-3.5 w-3.5" /> PASS
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-red-300">
                          <XCircle className="h-3.5 w-3.5" /> FAIL
                        </span>
                      )}
                    </td>
                    <td className="py-2 pr-3">{row.constraint_violations}</td>
                    <td className="py-2 pr-3">{row.tool_calls}</td>
                    <td className="py-2">{row.latency_ms} ms</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </div>
      )}
    </main>
  );
}
