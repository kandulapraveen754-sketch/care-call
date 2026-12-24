import { useState } from "react";
import { Inbox, Loader2 } from "lucide-react";
import type { EmergencyCategory } from "@/shared/api/types";
import { EmergencyIcon } from "@/shared/components/EmergencyIcon";
import { EMERGENCY_DOMAINS } from "@/shared/constants/emergency";
import { InteractiveIncidentMap } from "./components/InteractiveIncidentMap";
import { useDashboardContext } from "./DashboardContext";

type LayerFilter = "all" | EmergencyCategory;

export function DashboardMap() {
  const {
    incidents,
    loadingData,
    selectedIncidentId,
    setSelectedIncidentId,
    geo,
    recordEvent,
  } = useDashboardContext();
  const [layer, setLayer] = useState<LayerFilter>("all");

  const handleToggleGeo = () => {
    if (geo.status === "active") {
      geo.clearLocation();
      recordEvent("Map", "Operator GPS pin cleared", "Removed browser coordinates.", "ember");
    } else {
      geo.requestLocation();
      recordEvent("Map", "Operator GPS requested", "Awaiting browser permission.", "emerald");
    }
  };

  const visibleItems = (incidents?.items ?? []).filter(
    (item) => layer === "all" || item.category === layer,
  );

  return (
    <div className="flex h-[calc(100vh-110px)] min-h-[580px] flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-ash-100">
          Interactive Incident Map
        </h1>
        <p className="text-xs text-ash-400">
          Pan and zoom tactical grid with layer filtering, optional operator GPS pin,
          and live incident marker selection.
        </p>
      </div>

      <div className="grid flex-1 grid-cols-12 gap-4 overflow-hidden">
        {/* Active Incident List Rail */}
        <aside className="col-span-12 flex flex-col overflow-hidden rounded-2xl border border-charcoal-800 bg-charcoal-900 lg:col-span-3">
          <div className="flex items-center justify-between border-b border-charcoal-800 px-4 py-3">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-ash-200">
              Incident Pins
            </h2>
            <span className="rounded-full border border-charcoal-750 bg-charcoal-950 px-2 py-0.5 font-mono text-[10px] text-ash-400">
              {visibleItems.length}
            </span>
          </div>

          <div className="flex-1 overflow-y-auto p-3">
            {loadingData && !incidents ? (
              <div className="flex h-full flex-col items-center justify-center rounded-xl border border-dashed border-violet-500/30 bg-violet-500/5 p-5 text-center">
                <Loader2 className="mb-2 h-5 w-5 animate-spin text-violet-400" aria-hidden="true" />
                <p className="text-xs font-medium text-violet-200">Loading pins…</p>
                <p className="mt-1 text-[11px] text-ash-400">
                  Fetching persisted incident coordinates.
                </p>
              </div>
            ) : visibleItems.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center rounded-xl border border-dashed border-charcoal-750 bg-charcoal-950/50 p-5 text-center">
                <Inbox className="mb-2 h-6 w-6 text-ash-500" aria-hidden="true" />
                <p className="text-xs font-semibold text-ash-200">0 pins on layer</p>
                <p className="mt-1 text-[11px] leading-relaxed text-ash-500">
                  Real citizen GPS pins will appear here once incident persistence is
                  configured.
                </p>
              </div>
            ) : (
              <ul className="space-y-2">
                {visibleItems.map((item) => {
                  const selected = item.id === selectedIncidentId;
                  const meta = EMERGENCY_DOMAINS.find((d) => d.id === item.category);
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedIncidentId(item.id)}
                        className={`w-full rounded-xl border p-3 text-left transition ${
                          selected
                            ? "border-emerald-500/45 bg-emerald-500/10"
                            : "border-charcoal-800 bg-charcoal-950/60 hover:border-charcoal-700"
                        }`}
                      >
                        <div className={`flex items-center gap-1.5 text-xs font-semibold ${meta?.accentText ?? "text-ash-200"}`}>
                          <EmergencyIcon category={item.category} className="h-3.5 w-3.5" />
                          <span>{meta?.shortLabel ?? item.category}</span>
                        </div>
                        <p className="mt-1 line-clamp-2 text-xs text-ash-200">
                          {item.description}
                        </p>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </aside>

        {/* Full Interactive Map */}
        <div className="col-span-12 min-h-[420px] lg:col-span-9">
          <InteractiveIncidentMap
            incidents={incidents?.items ?? []}
            selectedIncidentId={selectedIncidentId}
            onSelectIncident={setSelectedIncidentId}
            layer={layer}
            onLayerChange={setLayer}
            geoStatus={geo.status}
            geoCoords={geo.coords}
            geoError={geo.error}
            onToggleGeo={handleToggleGeo}
            configured={incidents?.configured ?? false}
            heightClass="h-full min-h-[400px]"
          />
        </div>
      </div>
    </div>
  );
}
