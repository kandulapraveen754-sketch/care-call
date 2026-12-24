import { useState } from "react";
import { ChevronDown, ShieldCheck } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import type { EmergencyCategory } from "@/shared/api/types";
import { EmergencyIcon } from "@/shared/components/EmergencyIcon";
import { EMERGENCY_DOMAINS } from "@/shared/constants/emergency";
import { SAFETY_TIPS } from "@/shared/constants/safetyTips";

type FilterValue = "all" | EmergencyCategory;

export function CitizenSafety() {
  const [searchParams] = useSearchParams();
  const initialParam = searchParams.get("category");
  const initialFilter: FilterValue =
    initialParam === "medical" ||
    initialParam === "fire" ||
    initialParam === "road_accident"
      ? initialParam
      : "all";

  const [filter, setFilter] = useState<FilterValue>(initialFilter);
  const [openId, setOpenId] = useState<string | null>(SAFETY_TIPS[0]?.id ?? null);

  const visibleTips =
    filter === "all"
      ? SAFETY_TIPS
      : SAFETY_TIPS.filter((tip) => tip.category === filter);

  return (
    <div className="space-y-5">
      <div>
        <div className="flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-wider text-emerald-400">
          <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Preparedness Reference</span>
        </div>
        <h1 className="mt-1 text-lg font-semibold text-ash-100">Safety Tips</h1>
        <p className="text-xs leading-relaxed text-ash-400">
          Practical first-response checklists while waiting for professional help.
          Not a substitute for medical or fire-service instruction.
        </p>
      </div>

      {/* Category filter chips */}
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Filter safety tips">
        <button
          type="button"
          role="tab"
          aria-selected={filter === "all"}
          onClick={() => setFilter("all")}
          className={`rounded-full border px-3 py-1.5 text-xs font-medium transition ${
            filter === "all"
              ? "border-emerald-500/45 bg-emerald-500/15 text-emerald-200"
              : "border-charcoal-700 bg-charcoal-900 text-ash-400 hover:text-ash-200"
          }`}
        >
          All
        </button>
        {EMERGENCY_DOMAINS.map((domain) => (
          <button
            key={domain.id}
            type="button"
            role="tab"
            aria-selected={filter === domain.id}
            onClick={() => setFilter(domain.id)}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition ${
              filter === domain.id
                ? `${domain.accentBorder} ${domain.accentBg} ${domain.accentText}`
                : "border-charcoal-700 bg-charcoal-900 text-ash-400 hover:text-ash-200"
            }`}
          >
            <EmergencyIcon category={domain.id} className="h-3.5 w-3.5" />
            <span>{domain.id === "road_accident" ? "Accident" : domain.shortLabel}</span>
          </button>
        ))}
      </div>

      {/* Accordion checklist cards */}
      <div className="space-y-2.5">
        {visibleTips.map((tip) => {
          const isOpen = openId === tip.id;
          const meta = EMERGENCY_DOMAINS.find((d) => d.id === tip.category);
          return (
            <article
              key={tip.id}
              className="overflow-hidden rounded-2xl border border-charcoal-750 bg-charcoal-900"
            >
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => setOpenId(isOpen ? null : tip.id)}
                className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-charcoal-850"
              >
                <div className="flex min-w-0 items-center gap-3">
                  {meta && (
                    <span
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${meta.accentBorder} ${meta.accentBg} ${meta.accentText}`}
                    >
                      <EmergencyIcon category={tip.category} className="h-4 w-4" />
                    </span>
                  )}
                  <div className="min-w-0">
                    <h2 className="truncate text-sm font-semibold text-ash-100">
                      {tip.title}
                    </h2>
                    <p className="truncate text-xs text-ash-400">{tip.summary}</p>
                  </div>
                </div>
                <ChevronDown
                  className={`h-4 w-4 shrink-0 text-ash-400 transition-transform ${
                    isOpen ? "rotate-180" : ""
                  }`}
                  aria-hidden="true"
                />
              </button>

              {isOpen && (
                <ol className="space-y-2 border-t border-charcoal-800 bg-charcoal-950/60 px-4 py-3.5 text-xs leading-relaxed text-ash-200">
                  {tip.steps.map((line, index) => (
                    <li key={line} className="flex items-start gap-2.5">
                      <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-emerald-500/35 bg-emerald-500/10 font-mono text-[10px] font-semibold text-emerald-300">
                        {index + 1}
                      </span>
                      <span>{line}</span>
                    </li>
                  ))}
                </ol>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
}
