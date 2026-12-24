import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Crosshair,
  Loader2,
  Navigation,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  ThumbsDown,
  ThumbsUp,
  UserPlus,
  Users,
  XCircle,
} from "lucide-react";
import { ApiError } from "@/shared/api/client";
import {
  fetchHelperTasks,
  fetchHelpers,
  registerHelper,
  respondRelayTask,
  updateHelperAvailability,
  updateRelayTaskProgress,
} from "@/shared/api/operations";
import type {
  HelperRecord,
  RelayProgressStatus,
  RelayTaskRecord,
} from "@/shared/api/types";
import { useCitizenContext } from "./CitizenContext";

const PROGRESS_BADGE: Record<RelayProgressStatus, string> = {
  queued: "border-ember-500/35 bg-ember-500/10 text-ember-300",
  accepted: "border-violet-500/35 bg-violet-500/10 text-violet-300",
  en_route: "border-ember-500/40 bg-ember-500/15 text-ember-200",
  arrived: "border-emerald-500/40 bg-emerald-500/15 text-emerald-200",
  completed: "border-emerald-500/35 bg-emerald-500/10 text-emerald-300",
  cancelled: "border-charcoal-700 bg-charcoal-950 text-ash-400",
  rejected: "border-coral-500/35 bg-coral-500/10 text-coral-300",
};

export function CitizenHelper() {
  const { geo } = useCitizenContext();

  const [helpers, setHelpers] = useState<HelperRecord[]>([]);
  const [selectedHelperId, setSelectedHelperId] = useState<string>("");
  const [tasks, setTasks] = useState<RelayTaskRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [showRegister, setShowRegister] = useState(false);
  const [displayName, setDisplayName] = useState("");
  const [roleLabel, setRoleLabel] = useState("");
  const [skills, setSkills] = useState("");
  const [noteByTask, setNoteByTask] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);

  const loadRoster = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchHelpers();
      setHelpers(res.data.items);
      setSelectedHelperId((prev) => {
        if (prev && res.data.items.some((h) => h.id === prev)) return prev;
        return res.data.items[0]?.id ?? "";
      });
    } catch (err) {
      setFeedback({
        ok: false,
        message: err instanceof ApiError ? err.detail : "Could not load helper roster.",
      });
    } finally {
      setLoading(false);
    }
  }, []);

  const loadTasks = useCallback(async (helperId: string) => {
    if (!helperId) {
      setTasks([]);
      return;
    }
    try {
      const res = await fetchHelperTasks(helperId);
      setTasks(res.data);
    } catch (err) {
      setTasks([]);
      setFeedback({
        ok: false,
        message: err instanceof ApiError ? err.detail : "Could not load assigned tasks.",
      });
    }
  }, []);

  useEffect(() => {
    void loadRoster();
  }, [loadRoster]);

  useEffect(() => {
    void loadTasks(selectedHelperId);
  }, [selectedHelperId, loadTasks]);

  const activeHelper = helpers.find((h) => h.id === selectedHelperId) ?? null;

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (displayName.trim().length < 2 || roleLabel.trim().length < 2) {
      setFeedback({ ok: false, message: "Name and role must be at least 2 characters." });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const res = await registerHelper({
        display_name: displayName.trim(),
        role_label: roleLabel.trim(),
        skills: skills.trim() || undefined,
        latitude: geo.coords?.latitude,
        longitude: geo.coords?.longitude,
      });
      setDisplayName("");
      setRoleLabel("");
      setSkills("");
      setShowRegister(false);
      await loadRoster();
      setSelectedHelperId(res.data.id);
      setFeedback({
        ok: true,
        message: `Profile '${res.data.display_name}' created (unverified & offline). A coordinator must verify your profile before you can go available or accept requests.`,
      });
    } catch (err) {
      setFeedback({
        ok: false,
        message: err instanceof ApiError ? err.detail : "Helper registration failed.",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleAvailability = async () => {
    if (!activeHelper) return;
    const next = activeHelper.availability === "offline" ? "available" : "offline";
    setBusy(true);
    setFeedback(null);
    try {
      await updateHelperAvailability(activeHelper.id, {
        availability: next,
        latitude: geo.coords?.latitude,
        longitude: geo.coords?.longitude,
      });
      await loadRoster();
      setFeedback({
        ok: true,
        message:
          next === "available"
            ? "You are now AVAILABLE for voluntary community assistance requests."
            : "You are now OFFLINE.",
      });
    } catch (err) {
      setFeedback({
        ok: false,
        message: err instanceof ApiError ? err.detail : "Could not update availability.",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRespond = async (taskId: string, decision: "accept" | "reject") => {
    if (!activeHelper) return;
    setBusy(true);
    setFeedback(null);
    try {
      await respondRelayTask(taskId, activeHelper.id, decision, noteByTask[taskId]);
      await Promise.all([loadRoster(), loadTasks(activeHelper.id)]);
      setFeedback({
        ok: true,
        message:
          decision === "accept"
            ? "Request accepted. Update your status as you move safely."
            : "Request declined.",
      });
    } catch (err) {
      setFeedback({
        ok: false,
        message: err instanceof ApiError ? err.detail : "Could not submit response.",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleProgress = async (taskId: string, next: RelayProgressStatus) => {
    if (!activeHelper) return;
    setBusy(true);
    setFeedback(null);
    try {
      await updateRelayTaskProgress(taskId, activeHelper.id, next, noteByTask[taskId]);
      await Promise.all([loadRoster(), loadTasks(activeHelper.id)]);
      setFeedback({
        ok: true,
        message: `Task status updated to '${next.replace("_", " ")}'.`,
      });
    } catch (err) {
      setFeedback({
        ok: false,
        message: err instanceof ApiError ? err.detail : "Could not update progress status.",
      });
    } finally {
      setBusy(false);
    }
  };

  const incomingOffers = tasks.filter(
    (t) =>
      t.status === "queued" &&
      t.consent_status === "pending_consent" &&
      t.offered_helper_id === selectedHelperId,
  );
  const myActiveTasks = tasks.filter(
    (t) => t.status === "active" && t.assigned_helper_id === selectedHelperId,
  );
  const myPastTasks = tasks.filter(
    (t) =>
      t.status === "completed" ||
      t.progress_status === "cancelled" ||
      t.progress_status === "rejected",
  );

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold text-ash-100">Volunteer Helper</h1>
          <p className="text-xs text-ash-400">
            Community Rescue Relay • consent-based assistance
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              void loadRoster();
              if (selectedHelperId) void loadTasks(selectedHelperId);
            }}
            aria-label="Refresh helper workspace"
            className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-charcoal-700 bg-charcoal-900 text-ash-300"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => setShowRegister((v) => !v)}
            className="inline-flex items-center gap-1 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-200"
          >
            <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{showRegister ? "Close" : "Join"}</span>
          </button>
        </div>
      </div>

      {/* Mandatory safety warning */}
      <div className="flex items-start gap-2 rounded-2xl border border-ember-500/35 bg-ember-500/10 px-3 py-2.5 text-[11px] leading-relaxed text-ember-200">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-ember-400" aria-hidden="true" />
        <span>
          <strong className="text-ash-100">Voluntary community help — NOT official dispatch.</strong>{" "}
          Never enter active fire, traffic, or unstable scenes. Call 112 for official emergency services.
        </span>
      </div>

      {feedback && (
        <div
          role="status"
          className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-xs ${
            feedback.ok
              ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
              : "border-coral-500/35 bg-coral-500/10 text-coral-200"
          }`}
        >
          {feedback.ok ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          ) : (
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          )}
          <span>{feedback.message}</span>
        </div>
      )}

      {/* Registration Form */}
      {showRegister && (
        <form
          onSubmit={(e) => void handleRegister(e)}
          className="space-y-2.5 rounded-2xl border border-emerald-500/30 bg-charcoal-900 p-3.5"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold text-ash-100">
              Register Helper Profile
            </h2>
            <button
              type="button"
              onClick={() => geo.requestLocation()}
              className="inline-flex items-center gap-1 text-[10px] text-emerald-300"
            >
              <Crosshair className="h-3 w-3" aria-hidden="true" />
              <span>{geo.coords ? `GPS ±${geo.coords.accuracyMeters}m` : "Attach GPS"}</span>
            </button>
          </div>
          <input
            type="text"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="Full name or callsign *"
            required
            className="w-full rounded-xl border border-charcoal-700 bg-charcoal-950 px-3 py-2 text-xs text-ash-100 placeholder:text-ash-500"
          />
          <input
            type="text"
            value={roleLabel}
            onChange={(e) => setRoleLabel(e.target.value)}
            placeholder="Role (e.g. First Aider, Volunteer Driver) *"
            required
            className="w-full rounded-xl border border-charcoal-700 bg-charcoal-950 px-3 py-2 text-xs text-ash-100 placeholder:text-ash-500"
          />
          <input
            type="text"
            value={skills}
            onChange={(e) => setSkills(e.target.value)}
            placeholder="Skills (optional, e.g. CPR, Traffic Safety)"
            className="w-full rounded-xl border border-charcoal-700 bg-charcoal-950 px-3 py-2 text-xs text-ash-100 placeholder:text-ash-500"
          />
          <p className="text-[10px] text-ash-500">
            New profiles always start unverified and offline. Your exact GPS is never shown publicly to citizens.
          </p>
          <button
            type="submit"
            disabled={busy}
            className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-emerald-500 to-violet-500 px-3 py-2 text-xs font-semibold text-ash-100 disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
            <span>Create Helper Profile</span>
          </button>
        </form>
      )}

      {/* Profile Selector & Status */}
      {helpers.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-charcoal-750 bg-charcoal-900 p-5 text-center text-xs text-ash-400">
          <Users className="mx-auto mb-2 h-6 w-6 text-ash-500" aria-hidden="true" />
          <p className="font-semibold text-ash-200">No helper profiles yet</p>
          <p className="mt-1">Tap <strong className="text-emerald-300">Join</strong> above to register as a voluntary community helper.</p>
        </div>
      ) : (
        <div className="space-y-3 rounded-2xl border border-charcoal-750 bg-charcoal-900 p-3.5">
          <label className="block space-y-1 text-[11px] text-ash-400">
            <span>Active Helper Profile</span>
            <select
              value={selectedHelperId}
              onChange={(e) => setSelectedHelperId(e.target.value)}
              className="w-full rounded-xl border border-charcoal-700 bg-charcoal-950 px-3 py-2 text-xs text-ash-100"
            >
              {helpers.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.display_name} ({h.verified ? "verified" : "unverified"} • {h.availability})
                </option>
              ))}
            </select>
          </label>

          {activeHelper && (
            <div className="space-y-2.5 border-t border-charcoal-800 pt-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono text-[10px] uppercase ${
                    activeHelper.verified
                      ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                      : "border-ember-500/35 bg-ember-500/10 text-ember-300"
                  }`}
                >
                  {activeHelper.verified ? (
                    <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                  ) : (
                    <ShieldOff className="h-3 w-3" aria-hidden="true" />
                  )}
                  <span>{activeHelper.verified ? "verified" : "pending verification"}</span>
                </span>

                <button
                  type="button"
                  disabled={
                    busy ||
                    !activeHelper.verified ||
                    activeHelper.active_task_id !== null
                  }
                  onClick={() => void handleToggleAvailability()}
                  className={`rounded-xl border px-3 py-1.5 text-[11px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-45 ${
                    activeHelper.availability === "offline"
                      ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-200"
                      : "border-charcoal-650 bg-charcoal-850 text-ash-200"
                  }`}
                >
                  {activeHelper.availability === "offline"
                    ? "Availability: OFF (Tap ON)"
                    : activeHelper.availability === "available"
                      ? "Availability: ON (Tap OFF)"
                      : `Busy (${activeHelper.availability})`}
                </button>
              </div>
              {!activeHelper.verified && (
                <p className="text-[10px] text-ember-300">
                  A coordinator must verify your profile in the Dashboard before you can toggle Available or accept tasks.
                </p>
              )}
              <div className="flex items-center justify-between text-[10px] text-ash-500">
                <span>Role: {activeHelper.role}</span>
                <span>Location: {activeHelper.location_shared ? "Shared privately" : "Not shared"}</span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Incoming Consent Offers */}
      {activeHelper && (
        <section className="space-y-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-ember-300">
            Incoming Requests ({incomingOffers.length})
          </h2>
          {incomingOffers.length === 0 ? (
            <p className="rounded-xl border border-dashed border-charcoal-800 bg-charcoal-900/60 p-3 text-[11px] text-ash-500">
              No pending assistance requests right now.
            </p>
          ) : (
            incomingOffers.map((task) => (
              <div
                key={task.id}
                className="space-y-2 rounded-2xl border border-ember-500/35 bg-charcoal-900 p-3.5 text-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="font-semibold text-ash-100">{task.title}</span>
                  <span className="rounded-full border border-ember-500/40 bg-ember-500/10 px-2 py-0.5 font-mono text-[9px] uppercase text-ember-300">
                    pending consent
                  </span>
                </div>
                {task.instructions && (
                  <p className="text-[11px] leading-relaxed text-ash-300">{task.instructions}</p>
                )}
                <input
                  type="text"
                  value={noteByTask[task.id] ?? ""}
                  onChange={(e) =>
                    setNoteByTask((prev) => ({ ...prev, [task.id]: e.target.value }))
                  }
                  placeholder="Optional response note..."
                  className="w-full rounded-xl border border-charcoal-700 bg-charcoal-950 px-3 py-1.5 text-[11px] text-ash-100"
                />
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleRespond(task.id, "accept")}
                    className="inline-flex items-center justify-center gap-1 rounded-xl border border-emerald-500/40 bg-emerald-500/15 py-2 text-[11px] font-semibold text-emerald-200 disabled:opacity-40"
                  >
                    <ThumbsUp className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Accept</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleRespond(task.id, "reject")}
                    className="inline-flex items-center justify-center gap-1 rounded-xl border border-coral-500/40 bg-coral-500/15 py-2 text-[11px] font-semibold text-coral-200 disabled:opacity-40"
                  >
                    <ThumbsDown className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Reject</span>
                  </button>
                </div>
              </div>
            ))
          )}
        </section>
      )}

      {/* Active Accepted Tasks with Progress Controls */}
      {activeHelper && (
        <section className="space-y-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-violet-300">
            Active Task ({myActiveTasks.length})
          </h2>
          {myActiveTasks.length === 0 ? (
            <p className="rounded-xl border border-dashed border-charcoal-800 bg-charcoal-900/60 p-3 text-[11px] text-ash-500">
              No active accepted tasks.
            </p>
          ) : (
            myActiveTasks.map((task) => (
              <div
                key={task.id}
                className="space-y-2.5 rounded-2xl border border-violet-500/35 bg-charcoal-900 p-3.5 text-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="font-semibold text-ash-100">{task.title}</span>
                  <span
                    className={`rounded-full border px-2 py-0.5 font-mono text-[9px] uppercase ${PROGRESS_BADGE[task.progress_status]}`}
                  >
                    {task.progress_status.replace("_", " ")}
                  </span>
                </div>
                {task.instructions && (
                  <p className="text-[11px] text-ash-300">{task.instructions}</p>
                )}
                <input
                  type="text"
                  value={noteByTask[task.id] ?? ""}
                  onChange={(e) =>
                    setNoteByTask((prev) => ({ ...prev, [task.id]: e.target.value }))
                  }
                  placeholder="Optional status note (e.g. safe distance confirmed)"
                  className="w-full rounded-xl border border-charcoal-700 bg-charcoal-950 px-3 py-1.5 text-[11px] text-ash-100"
                />
                <div className="grid grid-cols-2 gap-1.5">
                  {task.progress_status === "accepted" && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleProgress(task.id, "en_route")}
                      className="inline-flex items-center justify-center gap-1 rounded-xl border border-ember-500/40 bg-ember-500/15 py-2 text-[11px] font-semibold text-ember-200 disabled:opacity-40"
                    >
                      <Navigation className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>En Route</span>
                    </button>
                  )}
                  {(task.progress_status === "accepted" || task.progress_status === "en_route") && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleProgress(task.id, "arrived")}
                      className="inline-flex items-center justify-center gap-1 rounded-xl border border-violet-500/40 bg-violet-500/15 py-2 text-[11px] font-semibold text-violet-200 disabled:opacity-40"
                    >
                      <Crosshair className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Arrived</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleProgress(task.id, "completed")}
                    className="inline-flex items-center justify-center gap-1 rounded-xl border border-emerald-500/40 bg-emerald-500/15 py-2 text-[11px] font-semibold text-emerald-200 disabled:opacity-40"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Completed</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleProgress(task.id, "cancelled")}
                    className="inline-flex items-center justify-center gap-1 rounded-xl border border-coral-500/40 bg-coral-500/15 py-2 text-[11px] font-semibold text-coral-200 disabled:opacity-40"
                  >
                    <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Cancel</span>
                  </button>
                </div>
              </div>
            ))
          )}
        </section>
      )}

      {/* Past History */}
      {activeHelper && myPastTasks.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-ash-400">
            History ({myPastTasks.length})
          </h2>
          <ul className="space-y-1.5">
            {myPastTasks.slice(0, 5).map((task) => (
              <li
                key={task.id}
                className="flex items-center justify-between gap-2 rounded-xl border border-charcoal-800 bg-charcoal-900 px-3 py-2 text-[11px]"
              >
                <span className="truncate text-ash-300">{task.title}</span>
                <span
                  className={`shrink-0 rounded-full border px-2 py-0.5 font-mono text-[9px] uppercase ${PROGRESS_BADGE[task.progress_status]}`}
                >
                  {task.progress_status.replace("_", " ")}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
