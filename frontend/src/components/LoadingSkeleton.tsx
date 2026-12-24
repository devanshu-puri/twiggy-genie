interface Props {
  stageLabel: string;
}

export default function LoadingSkeleton({ stageLabel }: Props) {
  return (
    <div className="w-full max-w-md space-y-3 py-1" aria-live="polite" aria-busy="true">
      <div className="flex items-center gap-2.5 text-sm font-medium text-[var(--text-primary)]">
        <span className="genie-orb inline-flex h-4 w-4 shrink-0 animate-spin rounded-full p-[2px]">
          <span className="h-full w-full rounded-full bg-[#0d0f14]" />
        </span>
        <span>{stageLabel || "Lining up the best spots"}</span>
      </div>

      <div className="space-y-2">
        <div className="shimmer-bar h-3.5 w-4/5 rounded-full" />
        <div className="shimmer-bar h-3.5 w-3/5 rounded-full" />
      </div>

      <div className="flex gap-3 overflow-hidden pt-1">
        <div className="shimmer-bar h-32 w-60 shrink-0 rounded-2xl" />
        <div className="shimmer-bar h-32 w-52 shrink-0 rounded-2xl" />
      </div>
    </div>
  );
}
