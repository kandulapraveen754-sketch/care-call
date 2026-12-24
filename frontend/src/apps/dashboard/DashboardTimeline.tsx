import { Clock, Trash2 } from "lucide-react";
import { EmptyState } from "@/shared/components/EmptyState";
import { useDashboardContext } from "./DashboardContext";

const TONE_DOT = {
  emerald: "bg-emerald-400",
  violet: "bg-violet-400",
  ember: "bg-ember-400",
  coral: "bg-coral-500",
};

const TONE_BADGE = {
  emerald: "border-emerald-500/35 bg-emerald-500/10 text-emerald-300",
  violet: "border-violet-500/35 bg-violet-500/10 text-violet-300",
  ember: "border-ember-500/35 bg-ember-500/10 text-ember-300",
  coral: "border-coral-500/35 bg-coral-500/10 text-coral-300",
};

export function DashboardTimeline() {
  const { events, clearEvents } = useDashboardContext();

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ash-100">
            Timeline
          </h1>
          <p className="mt-1 text-sm text-ash-400">
            Chronological log of real operational events recorded in this browser session.
            Persisted incident history will populate here once a database is connected.
          </p>
        </div>

        <button
          type="button"
          onClick={clearEvents}
          disabled={events.length === 0}
          className="inline-flex items-center gap-2 rounded-xl border border-charcoal-700 bg-charcoal-900 px-3.5 py-2 text-xs font-medium text-ash-300 transition hover:border-coral-500/40 hover:text-coral-200 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Clear Session Log</span>
        </button>
      </div>

      {events.length === 0 ? (
        <EmptyState
          icon={<Clock className="h-6 w-6 text-ember-400" />}
          badge="0 Session Events"
          title="No timeline events recorded"
          description="Click Sync All in the header, probe the AI endpoint, or toggle GPS on the Live Map to capture real telemetry entries."
        />
      ) : (
        <ol className="relative space-y-3 border-l border-charcoal-800 pl-6">
          {events.map((event) => (
            <li
              key={event.id}
              className="relative rounded-2xl border border-charcoal-800 bg-charcoal-900 p-4"
            >
              <span
                className={`absolute -left-[31px] top-5 h-3 w-3 rounded-full ring-4 ring-charcoal-950 ${TONE_DOT[event.tone]}`}
                aria-hidden="true"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded-full border px-2 py-0.5 font-mono text-[10px] ${TONE_BADGE[event.tone]}`}
                  >
                    {event.source}
                  </span>
                  <h2 className="text-sm font-semibold text-ash-100">
                    {event.title}
                  </h2>
                </div>
                <time className="font-mono text-[11px] text-ash-500">
                  {event.timestamp.toLocaleTimeString()}
                </time>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-ash-400">
                {event.detail}
              </p>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
