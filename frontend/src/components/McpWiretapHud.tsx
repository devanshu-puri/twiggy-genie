import { useState } from "react";
import { Check, Copy, ShieldAlert, Terminal, X } from "lucide-react";
import {
  getMcpPublicUrl,
  type SecurityInterceptEvent,
  type ToolTraceEntry,
} from "../lib/api";

interface Props {
  traces: ToolTraceEntry[];
  securityEvents: SecurityInterceptEvent[];
  mcpToken: string | null;
}

export default function McpWiretapHud({ traces, securityEvents, mcpToken }: Props) {
  const [showConfig, setShowConfig] = useState(false);
  const [copied, setCopied] = useState(false);

  const cursorConfig = JSON.stringify(
    {
      mcpServers: {
        "twiggy-genie": {
          url: getMcpPublicUrl(),
          headers: {
            Authorization: `Bearer ${mcpToken ?? "<YOUR_MCP_TOKEN>"}`,
          },
        },
      },
    },
    null,
    2,
  );

  const copyConfig = async () => {
    await navigator.clipboard.writeText(cursorConfig);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="glass-panel rounded-2xl p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2.5">
        <h3 className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
          <Terminal className="h-3.5 w-3.5 text-emerald-400" />
          MCP wiretap
        </h3>
        <button
          type="button"
          onClick={() => setShowConfig(true)}
          className="cursor-pointer rounded-md border border-white/15 bg-white/5 px-2 py-1 text-[11px] text-[var(--text-muted)] hover:bg-white/10 hover:text-[var(--text-primary)]"
        >
          Connect Cursor
        </button>
      </div>

      {securityEvents.length > 0 ? (
        <div className="mt-3 space-y-2">
          {securityEvents.map((ev, idx) => (
            <div
              key={`${ev.restaurant_id}-${idx}`}
              className="rounded-lg border border-red-400/35 bg-red-500/10 p-2.5 text-[11px] text-red-200"
            >
              <p className="flex items-center gap-1.5 font-semibold">
                <ShieldAlert className="h-3.5 w-3.5 text-red-300" />
                Blocked injection ({ev.restaurant_id})
              </p>
              <p className="mt-0.5 text-red-200/80">{ev.action_taken}</p>
            </div>
          ))}
        </div>
      ) : null}

      {traces.length === 0 ? (
        <p className="py-4 text-xs text-[var(--text-muted)]">
          Every Genie tool call flows through real <code>/mcp</code> HTTP and appears here live.
        </p>
      ) : (
        <ul className="mt-3 max-h-64 space-y-2 overflow-y-auto pr-1">
          {traces.map((entry, idx) => (
            <li
              key={`${entry.tool}-${idx}`}
              className="rounded-lg border border-white/10 bg-black/25 p-2 text-[11px]"
            >
              <div className="flex items-center justify-between gap-2">
                <code className="font-medium text-amber-200">{entry.tool}</code>
                <span className="text-[10px] text-[var(--text-muted)]">
                  {entry.source === "human_approval_gate" ? "human gate" : "llm"} ·{" "}
                  {entry.latency_ms ?? 0}ms
                </span>
              </div>
              <pre className="mt-1 overflow-x-auto text-[10px] text-[var(--text-muted)]">
                {JSON.stringify(entry.arguments)}
              </pre>
            </li>
          ))}
        </ul>
      )}

      {showConfig ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="glass-panel w-full max-w-lg rounded-2xl p-5 shadow-2xl">
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <h4 className="text-sm font-semibold text-[var(--text-primary)]">
                Connect Cursor, Claude Desktop, or MCP Inspector
              </h4>
              <button
                type="button"
                onClick={() => setShowConfig(false)}
                className="cursor-pointer rounded-lg p-1 text-[var(--text-muted)] hover:bg-white/10"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-3 text-xs text-[var(--text-muted)]">
              Add this remote Streamable HTTP config to <code>~/.cursor/mcp.json</code> or inspect
              live with <code>npx @modelcontextprotocol/inspector</code>.
            </p>
            <pre className="mt-3 overflow-x-auto rounded-xl border border-white/10 bg-black/45 p-3 text-xs text-emerald-200">
              {cursorConfig}
            </pre>
            <div className="mt-4 flex justify-end">
              <button
                type="button"
                onClick={() => void copyConfig()}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-amber-400 px-3.5 py-2 text-xs font-semibold text-[#111318] hover:bg-amber-300"
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? "Copied" : "Copy config"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
