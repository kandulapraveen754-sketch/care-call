import { RefreshCw } from "lucide-react";
import type { ConnectionState } from "../hooks/useBackendStatus";

interface ConnectionBadgeProps {
  state: ConnectionState;
  latencyMs: number | null;
  onRefresh?: () => void;
  compact?: boolean;
}

const STATE_STYLES: Record<
  ConnectionState,
  { dot: string; text: string; border: string; bg: string; label: string }
> = {
  online: {
    dot: "bg-emerald-400",
    text: "text-emerald-300",
    border: "border-emerald-500/35",
    bg: "bg-emerald-500/10",
    label: "API Live",
  },
  offline: {
    dot: "bg-coral-500",
    text: "text-coral-300",
    border: "border-coral-500/35",
    bg: "bg-coral-500/10",
    label: "API Offline",
  },
  checking: {
    dot: "bg-violet-400 animate-pulse",
    text: "text-violet-300",
    border: "border-violet-500/35",
    bg: "bg-violet-500/10",
    label: "Checking",
  },
};

export function ConnectionBadge({
  state,
  latencyMs,
  onRefresh,
  compact = false,
}: ConnectionBadgeProps) {
  const style = STATE_STYLES[state];

  return (
    <div
      role="status"
      aria-live="polite"
      className={`inline-flex items-center gap-2 rounded-full border ${
        compact ? "px-2.5 py-1 text-[11px]" : "px-3 py-1.5 text-xs"
      } font-medium ${style.border} ${style.bg} ${style.text}`}
    >
      <span className={`h-2 w-2 rounded-full ${style.dot}`} aria-hidden="true" />
      <span>{style.label}</span>
      {!compact && state === "online" && latencyMs !== null && (
        <span className="font-mono text-[11px] text-ash-300">{latencyMs}ms</span>
      )}
      {onRefresh && (
        <button
          type="button"
          onClick={onRefresh}
          aria-label="Refresh API status"
          title="Refresh API status"
          className="ml-0.5 rounded-full p-0.5 text-ash-300 transition hover:bg-charcoal-750 hover:text-ash-100"
        >
          <RefreshCw
            className={`h-3 w-3 ${state === "checking" ? "animate-spin" : ""}`}
            aria-hidden="true"
          />
        </button>
      )}
    </div>
  );
}
