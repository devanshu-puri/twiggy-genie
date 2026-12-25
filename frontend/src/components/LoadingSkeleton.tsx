import AgentStatusPill, { type AgentPillState } from "./AgentStatusPill";

interface Props {
  stageLabel: string;
  agentState?: AgentPillState;
}

export default function LoadingSkeleton({ stageLabel, agentState = "thinking" }: Props) {
  return (
    <div className="w-full max-w-md space-y-3 py-1" aria-live="polite" aria-busy="true">
      <AgentStatusPill state={agentState} label={stageLabel || undefined} />

      <div className="space-y-2 pt-0.5">
        <div className="shimmer-bar h-3 w-4/5 rounded-full" />
        <div className="shimmer-bar h-3 w-3/5 rounded-full" />
      </div>

      <div className="flex gap-3 overflow-hidden pt-1">
        <div className="shimmer-bar h-28 w-56 shrink-0 rounded-2xl border border-white/5" />
        <div className="shimmer-bar h-28 w-48 shrink-0 rounded-2xl border border-white/5" />
      </div>
    </div>
  );
}
