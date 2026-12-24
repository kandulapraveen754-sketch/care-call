import { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  HelpCircle,
  History,
  Loader2,
  Quote,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import type {
  AssessmentHistoryItem,
  ConflictAssessment,
} from "@/shared/api/types";

export interface IntelligenceStatusBanner {
  state: "processing" | "success" | "error";
  message: string;
}

interface IntelligencePanelProps {
  assessment: ConflictAssessment | null;
  history?: AssessmentHistoryItem[];
  assessmentCount?: number;
  analyzing: boolean;
  onRunAnalysis: () => void;
  disabled?: boolean;
  error?: string | null;
  statusBanner?: IntelligenceStatusBanner | null;
  compact?: boolean;
}

const CONFIDENCE_STYLES = {
  high: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
  medium: "border-ember-500/40 bg-ember-500/10 text-ember-300",
  low: "border-coral-500/40 bg-coral-500/10 text-coral-300",
};

function formatTrigger(trigger: string | undefined): string {
  if (trigger === "witness_report_auto") return "Auto: Witness Report";
  if (trigger === "manual") return "Manual Coordinator Run";
  return trigger ?? "Manual Run";
}

export function IntelligencePanel({
  assessment,
  history = [],
  assessmentCount,
  analyzing,
  onRunAnalysis,
  disabled = false,
  error = null,
  statusBanner = null,
  compact = false,
}: IntelligencePanelProps) {
  const [showHistory, setShowHistory] = useState(false);

  const hasRun =
    assessment !== null && assessment.status !== "not_analyzed";
  const contradictions = assessment?.contradictions ?? [];
  const duplicates = assessment?.duplicate_reports ?? [];
  const missingInfo = assessment?.missing_information ?? [];
  const consistentFacts = assessment?.consistent_facts ?? [];
  const sources = assessment?.source_references ?? [];

  const confLabel = assessment?.confidence_label ?? null;
  const totalRuns = assessmentCount ?? history.length;

  return (
    <div className="space-y-3.5">
      {/* Header & Action */}
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Sparkles className="h-4 w-4 text-violet-400" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-ash-100">
              AI Incident Intelligence
            </h3>
            <span className="rounded-full border border-ember-500/35 bg-ember-500/10 px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider text-ember-300">
              Advisory • Human Review Required
            </span>
          </div>
          <p className="mt-1 text-[11px] text-ash-400">
            Engine:{" "}
            <span className="font-mono text-ash-300">
              {assessment?.model_version ?? "carecall-evidence-rules-v1"}
            </span>{" "}
            • Deterministic rules (no external LLM configured)
          </p>
        </div>

        <button
          type="button"
          disabled={disabled || analyzing}
          onClick={onRunAnalysis}
          className="inline-flex items-center gap-1.5 rounded-xl border border-violet-500/45 bg-violet-500/15 px-3 py-1.5 text-xs font-semibold text-violet-200 transition hover:bg-violet-500/25 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {analyzing ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              <span>Analyzing…</span>
            </>
          ) : (
            <>
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{hasRun ? "Re-run Analysis" : "Run AI Analysis"}</span>
            </>
          )}
        </button>
      </div>

      {/* Live Processing / Success / Failure Banner */}
      {statusBanner && (
        <div
          role={statusBanner.state === "error" ? "alert" : "status"}
          className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-xs ${
            statusBanner.state === "processing"
              ? "border-violet-500/40 bg-violet-500/10 text-violet-200"
              : statusBanner.state === "success"
                ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
                : "border-coral-500/35 bg-coral-500/10 text-coral-200"
          }`}
        >
          {statusBanner.state === "processing" ? (
            <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-violet-300" aria-hidden="true" />
          ) : statusBanner.state === "success" ? (
            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" aria-hidden="true" />
          ) : (
            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-coral-400" aria-hidden="true" />
          )}
          <span>{statusBanner.message}</span>
        </div>
      )}

      {/* Mandatory Honesty Disclaimer */}
      <div className="rounded-xl border border-charcoal-750 bg-charcoal-950/70 px-3 py-2 text-[11px] leading-relaxed text-ash-400">
        {assessment?.disclaimer ??
          "Advisory evidence comparison generated from submitted reports only (deterministic rule-based agent — no external LLM configured). NOT verified truth; human coordinator review is required."}
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-coral-500/35 bg-coral-500/10 p-3 text-xs text-coral-200"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-coral-400" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {!hasRun ? (
        <div className="rounded-xl border border-dashed border-charcoal-750 bg-charcoal-950/50 p-5 text-center text-xs text-ash-400">
          Add a witness report (auto-triggers analysis) or click{" "}
          <strong className="text-ash-200">Run AI Analysis</strong> to compare the
          primary report and all linked witness reports for contradictions,
          consistent facts, duplicates, and missing details.
        </div>
      ) : (
        <div className="space-y-3">
          {/* Confidence + Trigger + Summary */}
          <div className="rounded-xl border border-violet-500/30 bg-violet-500/8 p-3.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-violet-200">
                  Latest Assessment
                </span>
                <span className="rounded-full border border-violet-500/30 bg-charcoal-950/70 px-2 py-0.5 font-mono text-[9px] text-violet-200">
                  {formatTrigger(assessment?.trigger_source)}
                </span>
              </div>
              {confLabel && assessment?.confidence_score !== null && assessment?.confidence_score !== undefined && (
                <span
                  className={`rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase ${CONFIDENCE_STYLES[confLabel]}`}
                >
                  Confidence: {confLabel} ({Math.round(assessment.confidence_score * 100)}%)
                </span>
              )}
            </div>
            <p className="text-xs leading-relaxed text-ash-100">{assessment?.summary}</p>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-charcoal-800/80 pt-2 font-mono text-[10px] text-ash-400">
              <span>
                {assessment?.confidence_rationale ? `Basis: ${assessment.confidence_rationale}` : ""}
              </span>
              {assessment?.analyzed_at && (
                <span className="shrink-0 text-ash-500">
                  {new Date(assessment.analyzed_at).toLocaleString()}
                </span>
              )}
            </div>
          </div>

          {/* Contradictions */}
          <div className="rounded-xl border border-charcoal-800 bg-charcoal-950/60 p-3.5 space-y-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-coral-300">
              <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Contradictions ({contradictions.length})</span>
            </span>
            {contradictions.length === 0 ? (
              <p className="text-[11px] text-ash-400">
                No direct contradictions detected across submitted reports.
              </p>
            ) : (
              <ul className="space-y-2">
                {contradictions.map((c, idx) => (
                  <li
                    key={`${c.field}-${idx}`}
                    className="rounded-lg border border-coral-500/30 bg-coral-500/8 p-2.5 text-[11px]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="font-semibold text-coral-200">{c.summary}</span>
                      <span className="rounded bg-charcoal-900 px-1.5 py-0.5 font-mono text-[9px] uppercase text-ash-300">
                        {c.kind}
                      </span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {c.source_refs.map((ref) => (
                        <span
                          key={ref}
                          className="rounded border border-violet-500/30 bg-violet-500/10 px-1.5 py-0.5 font-mono text-[9px] text-violet-200"
                        >
                          {ref}
                        </span>
                      ))}
                    </div>
                    {!compact && c.evidence.length > 0 && (
                      <ul className="mt-1.5 space-y-0.5 font-mono text-[10px] text-ash-300">
                        {c.evidence.map((line, i) => (
                          <li key={`${line}-${i}`}>• {line}</li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Consistent Facts */}
          <div className="rounded-xl border border-charcoal-800 bg-charcoal-950/60 p-3.5 space-y-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Consistent Facts ({consistentFacts.length})</span>
            </span>
            {consistentFacts.length === 0 ? (
              <p className="text-[11px] text-ash-400">
                No independently corroborated facts yet (requires 2+ non-duplicate reports agreeing).
              </p>
            ) : (
              <ul className="space-y-2">
                {consistentFacts.map((f, idx) => (
                  <li
                    key={`${f.field}-${idx}`}
                    className="rounded-lg border border-emerald-500/30 bg-emerald-500/8 p-2.5 text-[11px]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="font-semibold text-emerald-200">{f.summary}</span>
                      <span className="rounded bg-charcoal-900 px-1.5 py-0.5 font-mono text-[9px] uppercase text-ash-300">
                        {f.field}
                      </span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {f.source_refs.map((ref) => (
                        <span
                          key={ref}
                          className="rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[9px] text-emerald-200"
                        >
                          {ref}
                        </span>
                      ))}
                    </div>
                    {!compact && f.evidence.length > 0 && (
                      <ul className="mt-1.5 space-y-0.5 font-mono text-[10px] text-ash-300">
                        {f.evidence.map((line, i) => (
                          <li key={`${line}-${i}`}>• {line}</li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Duplicate / Near-Duplicate Reports */}
          <div className="rounded-xl border border-charcoal-800 bg-charcoal-950/60 p-3.5 space-y-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ember-300">
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Potential Duplicates ({duplicates.length})</span>
            </span>
            {duplicates.length === 0 ? (
              <p className="text-[11px] text-ash-400">
                No exact or near-duplicate witness pairs detected.
              </p>
            ) : (
              <ul className="space-y-1.5">
                {duplicates.map((d, idx) => (
                  <li
                    key={`${d.source_ref_a}-${d.source_ref_b}-${idx}`}
                    className="rounded-lg border border-ember-500/30 bg-ember-500/8 p-2.5 text-[11px] text-ember-100"
                  >
                    <div className="font-medium">{d.summary}</div>
                    <div className="mt-1 font-mono text-[10px] text-ash-300">
                      {d.source_ref_a} ↔ {d.source_ref_b} • {Math.round(d.similarity * 100)}% match
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Missing Information */}
          <div className="rounded-xl border border-charcoal-800 bg-charcoal-950/60 p-3.5 space-y-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-300">
              <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Missing Information ({missingInfo.length})</span>
            </span>
            {missingInfo.length === 0 ? (
              <p className="text-[11px] text-emerald-300">
                All key coordination fields are present across linked reports.
              </p>
            ) : (
              <ul className="space-y-1.5">
                {missingInfo.map((m) => (
                  <li
                    key={m.field}
                    className="rounded-lg border border-charcoal-800 bg-charcoal-900 p-2.5 text-[11px]"
                  >
                    <div className="font-mono text-[10px] uppercase text-ember-300">
                      {m.field}
                    </div>
                    <p className="mt-0.5 text-ash-200">{m.reason}</p>
                    {!compact && (
                      <p className="mt-1 text-[10px] text-emerald-300">
                        Follow-up: {m.suggested_question}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Source References */}
          {!compact && sources.length > 0 && (
            <div className="rounded-xl border border-charcoal-800 bg-charcoal-950/60 p-3.5 space-y-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ash-200">
                <Quote className="h-3.5 w-3.5 text-violet-400" aria-hidden="true" />
                <span>Source References ({sources.length})</span>
              </span>
              <ul className="space-y-1.5">
                {sources.map((src) => (
                  <li
                    key={src.ref_id}
                    className="rounded-lg border border-charcoal-800 bg-charcoal-900 p-2.5 text-[11px]"
                  >
                    <div className="flex items-center justify-between gap-2 font-mono text-[10px]">
                      <span className="text-violet-300">
                        [{src.ref_id}] {src.source_type} • {src.category}
                      </span>
                      <span className="text-ash-500">
                        {new Date(src.timestamp).toLocaleTimeString()}
                      </span>
                    </div>
                    <p className="mt-1 text-ash-300">&ldquo;{src.excerpt}&rdquo;</p>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Preserved Immutable Assessment History */}
          {totalRuns > 0 && (
            <div className="rounded-xl border border-charcoal-800 bg-charcoal-950/60 p-3">
              <button
                type="button"
                onClick={() => setShowHistory((v) => !v)}
                className="flex w-full items-center justify-between gap-2 text-left text-xs font-semibold text-ash-200 hover:text-ash-100"
              >
                <span className="inline-flex items-center gap-1.5">
                  <History className="h-3.5 w-3.5 text-violet-400" aria-hidden="true" />
                  <span>Assessment History ({totalRuns} preserved snapshot{totalRuns === 1 ? "" : "s"})</span>
                </span>
                {showHistory ? (
                  <ChevronUp className="h-3.5 w-3.5 text-ash-400" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5 text-ash-400" aria-hidden="true" />
                )}
              </button>
              {showHistory && history.length > 0 && (
                <ol className="mt-2.5 space-y-1.5 border-t border-charcoal-800 pt-2.5">
                  {history.map((snap, idx) => (
                    <li
                      key={snap.id}
                      className={`rounded-lg border px-2.5 py-2 text-[10px] font-mono ${
                        idx === 0
                          ? "border-violet-500/35 bg-violet-500/10 text-violet-100"
                          : "border-charcoal-800 bg-charcoal-900 text-ash-400"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <span>
                          {idx === 0 ? "LATEST • " : ""}
                          {formatTrigger(snap.trigger_source)}
                        </span>
                        <span>{new Date(snap.analyzed_at).toLocaleString()}</span>
                      </div>
                      <div className="mt-1 flex flex-wrap gap-x-2.5 gap-y-0.5 text-ash-300">
                        <span>src: {snap.source_count}</span>
                        <span>conflicts: {snap.conflict_count}</span>
                        <span>consistent: {snap.consistent_count}</span>
                        <span>dups: {snap.duplicate_count}</span>
                        <span>missing: {snap.missing_count}</span>
                        {snap.confidence_label && snap.confidence_score !== null && (
                          <span>
                            conf: {snap.confidence_label} ({Math.round(snap.confidence_score * 100)}%)
                          </span>
                        )}
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
