import { useState } from "react";
import {
  CheckCircle2,
  Crosshair,
  Loader2,
  MapPin,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  UserPlus,
  Users,
} from "lucide-react";
import { ApiError } from "@/shared/api/client";
import {
  findNearbyHelpers,
  registerHelper,
  updateHelperAvailability,
  updateHelperVerification,
} from "@/shared/api/operations";
import type {
  HelperAvailabilityStatus,
  NearbyHelpersResponse,
} from "@/shared/api/types";
import { EmptyState } from "@/shared/components/EmptyState";
import { useDashboardContext } from "./DashboardContext";

type StatusFilter = "all" | HelperAvailabilityStatus;

const STATUS_META: {
  key: HelperAvailabilityStatus;
  label: string;
  dot: string;
  border: string;
  text: string;
}[] = [
  { key: "available", label: "Available", dot: "bg-emerald-400", border: "border-emerald-500/35", text: "text-emerald-300" },
  { key: "en_route", label: "En Route", dot: "bg-ember-400", border: "border-ember-500/35", text: "text-ember-300" },
  { key: "assigned", label: "Assigned", dot: "bg-violet-400", border: "border-violet-500/35", text: "text-violet-300" },
  { key: "offline", label: "Offline", dot: "bg-ash-500", border: "border-charcoal-750", text: "text-ash-400" },
];

export function DashboardHelpers() {
  const { helpers, geo, syncAll, recordEvent } = useDashboardContext();
  const [filter, setFilter] = useState<StatusFilter>("all");
  const [verifiedOnly, setVerifiedOnly] = useState(false);

  // Registration form state
  const [showRegister, setShowRegister] = useState(false);
  const [regName, setRegName] = useState("");
  const [regRole, setRegRole] = useState("");
  const [regSkills, setRegSkills] = useState("");
  const [regLat, setRegLat] = useState("");
  const [regLng, setRegLng] = useState("");
  const [registering, setRegistering] = useState(false);

  // Nearby discovery state
  const [searchLat, setSearchLat] = useState("");
  const [searchLng, setSearchLng] = useState("");
  const [radiusKm, setRadiusKm] = useState("10");
  const [discovering, setDiscovering] = useState(false);
  const [nearby, setNearby] = useState<NearbyHelpersResponse | null>(null);

  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);

  const visibleHelpers = (helpers?.items ?? []).filter((h) => {
    const matchStatus = filter === "all" || h.availability === filter;
    const matchVerified = !verifiedOnly || h.verified;
    return matchStatus && matchVerified;
  });

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (regName.trim().length < 2 || regRole.trim().length < 2) {
      setFeedback({ ok: false, message: "Name and role label must be at least 2 characters." });
      return;
    }

    const latVal = regLat.trim() ? Number(regLat) : undefined;
    const lngVal = regLng.trim() ? Number(regLng) : undefined;
    if ((latVal !== undefined && Number.isNaN(latVal)) || (lngVal !== undefined && Number.isNaN(lngVal))) {
      setFeedback({ ok: false, message: "Coordinates must be valid decimal numbers." });
      return;
    }

    setRegistering(true);
    setFeedback(null);
    try {
      const res = await registerHelper({
        display_name: regName.trim(),
        role_label: regRole.trim(),
        skills: regSkills.trim() || undefined,
        latitude: latVal,
        longitude: lngVal,
      });
      setRegName("");
      setRegRole("");
      setRegSkills("");
      setRegLat("");
      setRegLng("");
      setShowRegister(false);
      setFeedback({
        ok: true,
        message: `Registered '${res.data.display_name}' as unverified & offline. A coordinator must verify before task offers are allowed.`,
      });
      recordEvent(
        "POST /helpers/register",
        "Helper registered (unverified)",
        `${res.data.display_name} (${res.data.role}) started offline & unverified.`,
        "ember",
      );
      await syncAll();
    } catch (err) {
      setFeedback({
        ok: false,
        message: err instanceof ApiError ? err.detail : "Failed to register helper.",
      });
    } finally {
      setRegistering(false);
    }
  };

  const handleToggleVerify = async (id: string, nextVerified: boolean, name: string) => {
    setBusyId(id);
    setFeedback(null);
    try {
      await updateHelperVerification(id, nextVerified);
      setFeedback({
        ok: true,
        message: nextVerified
          ? `Verified ${name}. They can now toggle available and receive consent-based task offers.`
          : `Revoked verification for ${name}.`,
      });
      recordEvent(
        "PATCH /verification",
        nextVerified ? "Helper verified" : "Verification revoked",
        `${name} (${id.slice(0, 8)}) → verified=${String(nextVerified)}`,
        nextVerified ? "emerald" : "coral",
      );
      await syncAll();
    } catch (err) {
      setFeedback({
        ok: false,
        message: err instanceof ApiError ? err.detail : "Failed to update verification.",
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleAvailabilityChange = async (
    id: string,
    availability: HelperAvailabilityStatus,
  ) => {
    setBusyId(id);
    setFeedback(null);
    try {
      await updateHelperAvailability(id, { availability });
      setFeedback({ ok: true, message: `Updated availability to '${availability}'.` });
      await syncAll();
    } catch (err) {
      setFeedback({
        ok: false,
        message: err instanceof ApiError ? err.detail : "Failed to update availability.",
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleDiscoverNearby = async (e: React.FormEvent) => {
    e.preventDefault();
    const lat = Number(searchLat);
    const lng = Number(searchLng);
    const rad = Number(radiusKm);
    if (Number.isNaN(lat) || Number.isNaN(lng) || Number.isNaN(rad) || rad <= 0) {
      setFeedback({ ok: false, message: "Enter valid latitude, longitude, and positive radius." });
      return;
    }
    setDiscovering(true);
    setFeedback(null);
    try {
      const res = await findNearbyHelpers(lat, lng, rad, true);
      setNearby(res.data);
    } catch (err) {
      setFeedback({
        ok: false,
        message: err instanceof ApiError ? err.detail : "Nearby search failed.",
      });
    } finally {
      setDiscovering(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-ash-100">
            Helper Availability &amp; Verification
          </h1>
          <p className="mt-1 text-xs text-ash-400">
            Community helper registry from{" "}
            <span className="font-mono text-ash-300">public.helpers</span>. Unverified
            helpers are strictly blocked from receiving task offers or assignments.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <span className="rounded-full border border-charcoal-700 bg-charcoal-900 px-3 py-1 font-mono text-[11px] text-ash-300">
            {helpers?.verified_count ?? 0} verified • {helpers?.unverified_count ?? 0} unverified
          </span>
          <button
            type="button"
            onClick={() => setShowRegister((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3.5 py-2 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/25"
          >
            <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{showRegister ? "Cancel" : "Register Helper"}</span>
          </button>
        </div>
      </div>

      {feedback && (
        <div
          role="status"
          className={`flex items-center gap-2 rounded-xl border px-4 py-2.5 text-xs ${
            feedback.ok
              ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
              : "border-coral-500/35 bg-coral-500/10 text-coral-200"
          }`}
        >
          {feedback.ok ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          ) : (
            <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
          )}
          <span>{feedback.message}</span>
        </div>
      )}

      {/* Registration Form */}
      {showRegister && (
        <form
          onSubmit={(e) => void handleRegister(e)}
          className="grid grid-cols-12 gap-3 rounded-2xl border border-emerald-500/30 bg-charcoal-900 p-4"
        >
          <div className="col-span-12 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-ash-100">
              Register Community Helper (Starts Unverified &amp; Offline)
            </h2>
            <button
              type="button"
              onClick={() => {
                if (geo.coords) {
                  setRegLat(String(geo.coords.latitude.toFixed(5)));
                  setRegLng(String(geo.coords.longitude.toFixed(5)));
                } else {
                  geo.requestLocation();
                }
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-charcoal-700 bg-charcoal-850 px-2.5 py-1 text-[11px] text-emerald-300"
            >
              <Crosshair className="h-3 w-3" aria-hidden="true" />
              <span>{geo.coords ? "Use Locked GPS" : "Get Device GPS"}</span>
            </button>
          </div>
          <input
            type="text"
            value={regName}
            onChange={(e) => setRegName(e.target.value)}
            placeholder="Full name or callsign *"
            required
            className="col-span-12 rounded-xl border border-charcoal-700 bg-charcoal-950 px-3 py-2 text-xs text-ash-100 placeholder:text-ash-500 md:col-span-3"
          />
          <input
            type="text"
            value={regRole}
            onChange={(e) => setRegRole(e.target.value)}
            placeholder="Role (e.g. First Aider, Volunteer Driver) *"
            required
            className="col-span-12 rounded-xl border border-charcoal-700 bg-charcoal-950 px-3 py-2 text-xs text-ash-100 placeholder:text-ash-500 md:col-span-3"
          />
          <input
            type="text"
            value={regSkills}
            onChange={(e) => setRegSkills(e.target.value)}
            placeholder="Skills (optional, e.g. CPR, Traffic Control)"
            className="col-span-12 rounded-xl border border-charcoal-700 bg-charcoal-950 px-3 py-2 text-xs text-ash-100 placeholder:text-ash-500 md:col-span-2"
          />
          <input
            type="text"
            value={regLat}
            onChange={(e) => setRegLat(e.target.value)}
            placeholder="Latitude (opt.)"
            className="col-span-6 rounded-xl border border-charcoal-700 bg-charcoal-950 px-3 py-2 font-mono text-xs text-ash-100 placeholder:text-ash-500 md:col-span-1"
          />
          <input
            type="text"
            value={regLng}
            onChange={(e) => setRegLng(e.target.value)}
            placeholder="Longitude (opt.)"
            className="col-span-6 rounded-xl border border-charcoal-700 bg-charcoal-950 px-3 py-2 font-mono text-xs text-ash-100 placeholder:text-ash-500 md:col-span-1"
          />
          <button
            type="submit"
            disabled={registering}
            className="col-span-12 inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-emerald-500 to-violet-500 px-3 py-2 text-xs font-semibold text-ash-100 disabled:opacity-50 md:col-span-2"
          >
            {registering ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            <span>Save Helper</span>
          </button>
        </form>
      )}

      {/* Availability Summary Cards */}
      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {STATUS_META.map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => setFilter(filter === item.key ? "all" : item.key)}
            className={`rounded-2xl border bg-charcoal-900 p-4 text-left transition ${
              filter === item.key ? item.border : "border-charcoal-800 hover:border-charcoal-700"
            }`}
          >
            <div className="flex items-center gap-2 text-xs text-ash-400">
              <span className={`h-2 w-2 rounded-full ${item.dot}`} />
              <span>{item.label}</span>
            </div>
            <div className={`mt-2 text-2xl font-semibold tabular-nums ${item.text}`}>
              {helpers?.counts[item.key] ?? 0}
            </div>
          </button>
        ))}
      </section>

      {/* Location-Based Nearby Helper Discovery */}
      <section className="rounded-2xl border border-charcoal-800 bg-charcoal-900 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <MapPin className="h-4 w-4 text-emerald-400" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-ash-100">
              Nearby Verified Helper Discovery (OSRM Road Routing + Haversine Fallback)
            </h2>
          </div>
          <button
            type="button"
            onClick={() => {
              if (geo.coords) {
                setSearchLat(String(geo.coords.latitude.toFixed(5)));
                setSearchLng(String(geo.coords.longitude.toFixed(5)));
              } else {
                geo.requestLocation();
              }
            }}
            className="text-xs text-emerald-300 hover:text-emerald-200"
          >
            {geo.coords ? "Fill from my GPS" : "Request my GPS"}
          </button>
        </div>

        <form onSubmit={(e) => void handleDiscoverNearby(e)} className="flex flex-wrap gap-2.5">
          <input
            type="text"
            value={searchLat}
            onChange={(e) => setSearchLat(e.target.value)}
            placeholder="Latitude (e.g. 12.9716)"
            required
            className="w-44 rounded-xl border border-charcoal-700 bg-charcoal-950 px-3 py-1.5 font-mono text-xs text-ash-100"
          />
          <input
            type="text"
            value={searchLng}
            onChange={(e) => setSearchLng(e.target.value)}
            placeholder="Longitude (e.g. 77.5946)"
            required
            className="w-44 rounded-xl border border-charcoal-700 bg-charcoal-950 px-3 py-1.5 font-mono text-xs text-ash-100"
          />
          <input
            type="number"
            min={1}
            max={200}
            value={radiusKm}
            onChange={(e) => setRadiusKm(e.target.value)}
            className="w-28 rounded-xl border border-charcoal-700 bg-charcoal-950 px-3 py-1.5 font-mono text-xs text-ash-100"
            aria-label="Radius in km"
          />
          <button
            type="submit"
            disabled={discovering}
            className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3.5 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50"
          >
            {discovering ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Search className="h-3.5 w-3.5" />
            )}
            <span>Find Nearby</span>
          </button>
        </form>

        {nearby && (
          <div className="rounded-xl border border-charcoal-800 bg-charcoal-950/60 p-3 text-xs space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-ash-300">
              <span>{nearby.message}</span>
              <span className="rounded-full border border-charcoal-700 bg-charcoal-900 px-2 py-0.5 font-mono text-[10px] text-ash-400">
                no live traffic data
              </span>
            </div>
            {nearby.items.length > 0 && (
              <ul className="space-y-1.5">
                {nearby.items.map((h) => (
                  <li
                    key={h.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/25 bg-emerald-500/5 px-3 py-2"
                  >
                    <div>
                      <span className="font-semibold text-ash-100">{h.display_name}</span>
                      <span className="ml-2 text-ash-400">({h.role})</span>
                      {h.skills && (
                        <span className="ml-2 text-[10px] text-violet-300">{h.skills}</span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                      <span className="text-emerald-300">
                        {h.distance_km} km{h.route_source === "osrm_road" ? " road" : " straight-line"}
                      </span>
                      {h.estimated_minutes !== null && h.estimated_minutes !== undefined && (
                        <span className="text-ember-300">~{h.estimated_minutes} min est.</span>
                      )}
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[9px] uppercase ${
                          h.route_source === "osrm_road"
                            ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                            : "border-charcoal-700 bg-charcoal-900 text-ash-400"
                        }`}
                      >
                        {h.route_source === "osrm_road" ? "OSRM" : "Haversine"}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      {/* Roster Table */}
      <div className="overflow-hidden rounded-2xl border border-charcoal-800 bg-charcoal-900">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-charcoal-800 px-4 py-3">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-ash-300">
            Helper Roster ({visibleHelpers.length})
          </h2>
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-ash-300">
            <input
              type="checkbox"
              checked={verifiedOnly}
              onChange={(e) => setVerifiedOnly(e.target.checked)}
              className="rounded border-charcoal-600 bg-charcoal-950 accent-emerald-500"
            />
            <span>Verified only</span>
          </label>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full table-fixed text-left text-xs">
            <thead className="border-b border-charcoal-800 bg-charcoal-850 text-[10px] uppercase tracking-wider text-ash-400">
              <tr>
                <th className="w-[18%] px-3 py-2.5 font-semibold">Helper</th>
                <th className="w-[17%] px-3 py-2.5 font-semibold">Role &amp; Skills</th>
                <th className="w-[12%] px-3 py-2.5 font-semibold">Status</th>
                <th className="w-[16%] px-3 py-2.5 font-semibold">Availability</th>
                <th className="w-[16%] px-3 py-2.5 font-semibold">Location</th>
                <th className="w-[10%] px-3 py-2.5 font-semibold">Task</th>
                <th className="w-[11%] px-3 py-2.5 text-right font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-charcoal-800">
              {visibleHelpers.map((helper) => (
                <tr key={helper.id} className="hover:bg-charcoal-850/50">
                  <td className="px-3 py-2.5 align-middle">
                    <div className="truncate font-medium text-ash-100" title={helper.display_name}>
                      {helper.display_name}
                    </div>
                    <div className="font-mono text-[10px] text-ash-500">
                      {helper.id.slice(0, 8)}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 align-middle">
                    <div className="truncate text-ash-200" title={helper.role}>{helper.role}</div>
                    {helper.skills && (
                      <div className="truncate text-[10px] text-violet-300" title={helper.skills}>
                        {helper.skills}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2.5 align-middle">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[9px] uppercase ${
                        helper.verified
                          ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                          : "border-ember-500/35 bg-ember-500/10 text-ember-300"
                      }`}
                    >
                      {helper.verified ? (
                        <ShieldCheck className="h-3 w-3 shrink-0" aria-hidden="true" />
                      ) : (
                        <ShieldOff className="h-3 w-3 shrink-0" aria-hidden="true" />
                      )}
                      <span className="truncate">{helper.verified ? "verified" : "unverified"}</span>
                    </span>
                  </td>
                  <td className="px-3 py-2.5 align-middle">
                    <select
                      disabled={busyId === helper.id}
                      value={helper.availability}
                      onChange={(e) =>
                        void handleAvailabilityChange(
                          helper.id,
                          e.target.value as HelperAvailabilityStatus,
                        )
                      }
                      aria-label={`Availability for ${helper.display_name}`}
                      className="w-full max-w-[140px] rounded-lg border border-charcoal-700 bg-charcoal-950 px-2 py-1 text-[11px] text-ash-100"
                    >
                      <option value="available" disabled={!helper.verified}>
                        available{!helper.verified ? " (verify)" : ""}
                      </option>
                      <option value="en_route" disabled={!helper.verified}>en_route</option>
                      <option value="assigned" disabled={!helper.verified}>assigned</option>
                      <option value="offline">offline</option>
                    </select>
                  </td>
                  <td className="px-3 py-2.5 align-middle font-mono text-[10px] text-ash-400">
                    <div className="truncate">
                      {helper.latitude !== null && helper.longitude !== null
                        ? `${helper.latitude.toFixed(4)}, ${helper.longitude.toFixed(4)}`
                        : helper.location_shared
                          ? "shared (private)"
                          : "not shared"}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 align-middle font-mono text-[10px] text-ash-400">
                    {helper.active_task_id ? helper.active_task_id.slice(0, 8) : "—"}
                  </td>
                  <td className="px-3 py-2.5 text-right align-middle">
                    <button
                      type="button"
                      disabled={busyId === helper.id}
                      onClick={() =>
                        void handleToggleVerify(
                          helper.id,
                          !helper.verified,
                          helper.display_name,
                        )
                      }
                      className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition disabled:opacity-50 ${
                        helper.verified
                          ? "border-coral-500/35 bg-coral-500/10 text-coral-300 hover:bg-coral-500/20"
                          : "border-emerald-500/35 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20"
                      }`}
                    >
                      {helper.verified ? "Revoke" : "Verify"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {visibleHelpers.length === 0 && (
          <div className="p-6">
            <EmptyState
              icon={<Users className="h-6 w-6 text-ember-400" />}
              badge={(helpers?.items.length ?? 0) === 0 ? "0 Helpers" : "0 Matching Helpers"}
              title={
                (helpers?.items.length ?? 0) === 0
                  ? "No helpers registered yet"
                  : "No helpers match the active filter"
              }
              description={
                (helpers?.items.length ?? 0) === 0
                  ? "Register a voluntary community helper above or via the Volunteer Helper tab in the Citizen App."
                  : "Adjust your availability or verification filters to view registered helpers."
              }
            />
          </div>
        )}
      </div>
    </div>
  );
}
