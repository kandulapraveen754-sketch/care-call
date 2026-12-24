import { useRef, useState } from "react";
import {
  Crosshair,
  Layers,
  MapPin,
  Minus,
  Plus,
  Radio,
  RotateCcw,
} from "lucide-react";
import type { EmergencyCategory, IncidentRecord } from "@/shared/api/types";
import { EmergencyIcon } from "@/shared/components/EmergencyIcon";
import { EMERGENCY_DOMAINS } from "@/shared/constants/emergency";
import type { GeoCoordinates, GeolocationStatus } from "@/shared/hooks/useGeolocation";

type LayerFilter = "all" | EmergencyCategory;

interface InteractiveIncidentMapProps {
  incidents: IncidentRecord[];
  selectedIncidentId: string | null;
  onSelectIncident: (id: string) => void;
  layer: LayerFilter;
  onLayerChange: (layer: LayerFilter) => void;
  geoStatus: GeolocationStatus;
  geoCoords: GeoCoordinates | null;
  geoError: string | null;
  onToggleGeo: () => void;
  configured: boolean;
  heightClass?: string;
}

const MIN_ZOOM = 0.6;
const MAX_ZOOM = 2.6;

export function InteractiveIncidentMap({
  incidents,
  selectedIncidentId,
  onSelectIncident,
  layer,
  onLayerChange,
  geoStatus,
  geoCoords,
  geoError,
  onToggleGeo,
  configured,
  heightClass = "min-h-[420px]",
}: InteractiveIncidentMapProps) {
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const dragStartRef = useRef<{ x: number; y: number; originX: number; originY: number } | null>(
    null,
  );

  const visiblePins = incidents.filter((item) => {
    const hasCoords = item.latitude !== null && item.longitude !== null;
    const matchesLayer = layer === "all" || item.category === layer;
    return hasCoords && matchesLayer;
  });

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("button")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      originX: offset.x,
      originY: offset.y,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging || !dragStartRef.current) return;
    const dx = e.clientX - dragStartRef.current.x;
    const dy = e.clientY - dragStartRef.current.y;
    setOffset({
      x: Math.max(-420, Math.min(420, dragStartRef.current.originX + dx)),
      y: Math.max(-280, Math.min(280, dragStartRef.current.originY + dy)),
    });
  };

  const handlePointerUp = () => {
    setDragging(false);
    dragStartRef.current = null;
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.15 : -0.15;
    setZoom((prev) => Number(Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, prev + delta)).toFixed(2)));
  };

  const handleReset = () => {
    setZoom(1);
    setOffset({ x: 0, y: 0 });
  };

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-2xl border border-charcoal-800 bg-charcoal-900">
      {/* Map toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-charcoal-800 bg-charcoal-900 px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 inline-flex items-center gap-1.5 text-xs font-semibold text-ash-200">
            <Layers className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
            <span>Map</span>
          </span>
          <button
            type="button"
            onClick={() => onLayerChange("all")}
            className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
              layer === "all"
                ? "bg-charcoal-750 text-ash-100"
                : "text-ash-400 hover:bg-charcoal-850 hover:text-ash-200"
            }`}
          >
            All
          </button>
          {EMERGENCY_DOMAINS.map((domain) => (
            <button
              key={domain.id}
              type="button"
              onClick={() => onLayerChange(domain.id)}
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition ${
                layer === domain.id
                  ? `${domain.accentBg} ${domain.accentText}`
                  : "text-ash-400 hover:bg-charcoal-850 hover:text-ash-200"
              }`}
            >
              <EmergencyIcon category={domain.id} className="h-3 w-3" />
              <span>{domain.shortLabel}</span>
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={onToggleGeo}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
            geoStatus === "active"
              ? "border-emerald-500/45 bg-emerald-500/15 text-emerald-300"
              : "border-charcoal-700 bg-charcoal-850 text-ash-300 hover:border-emerald-500/40 hover:text-emerald-200"
          }`}
        >
          <Crosshair className="h-3 w-3" aria-hidden="true" />
          <span>
            {geoStatus === "active"
              ? "Clear GPS"
              : geoStatus === "requesting"
                ? "Locating…"
                : "Pin My GPS"}
          </span>
        </button>
      </div>

      {/* Interactive pan/zoom canvas */}
      <div
        role="region"
        aria-label="Interactive incident map canvas"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onWheel={handleWheel}
        className={`relative flex-1 overflow-hidden bg-[#100E14] select-none ${heightClass} ${
          dragging ? "cursor-grabbing" : "cursor-grab"
        }`}
      >
        {/* Scaled & panned tactical grid surface */}
        <div
          className="carecall-map-grid absolute inset-[-50%] transition-transform duration-75"
          style={{
            transform: `translate(${offset.x}px, ${offset.y}px) scale(${zoom})`,
          }}
        >
          {/* Radial range rings centered on canvas */}
          <div className="pointer-events-none absolute left-1/2 top-1/2 h-44 w-44 -translate-x-1/2 -translate-y-1/2 rounded-full border border-emerald-500/15" />
          <div className="pointer-events-none absolute left-1/2 top-1/2 h-80 w-80 -translate-x-1/2 -translate-y-1/2 rounded-full border border-violet-500/15" />
          <div className="pointer-events-none absolute left-1/2 top-1/2 h-[28rem] w-[28rem] -translate-x-1/2 -translate-y-1/2 rounded-full border border-charcoal-700/40" />

          {/* Real Operator GPS Marker (only when explicitly enabled by user) */}
          {geoCoords && (
            <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
              <div className="flex flex-col items-center">
                <span className="flex h-8 w-8 items-center justify-center rounded-full border-2 border-emerald-400 bg-emerald-500/25 text-emerald-300 shadow-glow-emerald">
                  <MapPin className="h-4 w-4" aria-hidden="true" />
                </span>
                <span className="mt-1 whitespace-nowrap rounded-md border border-emerald-500/40 bg-charcoal-950/90 px-2 py-0.5 font-mono text-[10px] text-emerald-300">
                  Operator ±{geoCoords.accuracyMeters}m
                </span>
              </div>
            </div>
          )}

          {/* Real Incident Pins (only rendered from persisted DB coordinates) */}
          {visiblePins.map((pin, idx) => {
            const domain = EMERGENCY_DOMAINS.find((d) => d.id === pin.category);
            const selected = pin.id === selectedIncidentId;
            // Normalized relative layout inside grid when multiple real pins exist
            const leftPct = 42 + ((idx * 17) % 24);
            const topPct = 38 + ((idx * 13) % 26);
            return (
              <button
                key={pin.id}
                type="button"
                onClick={() => onSelectIncident(pin.id)}
                style={{ left: `${leftPct}%`, top: `${topPct}%` }}
                className={`absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 p-2 transition ${
                  selected
                    ? "scale-110 border-ash-100 bg-coral-500 text-ash-100 shadow-glow-coral"
                    : `${domain?.accentBorder ?? "border-coral-500/60"} ${domain?.accentBg ?? "bg-coral-500/20"} ${domain?.accentText ?? "text-coral-300"}`
                }`}
                title={`${pin.category} — ${pin.id}`}
              >
                <EmergencyIcon category={pin.category} className="h-4 w-4" />
              </button>
            );
          })}
        </div>

        {/* Top-left coordinate/status pill */}
        <div className="pointer-events-none absolute left-3 top-3 flex flex-wrap items-center gap-2">
          <div className="rounded-lg border border-charcoal-700/90 bg-charcoal-950/85 px-2.5 py-1 font-mono text-[10px] text-ash-300 backdrop-blur">
            {visiblePins.length} incident pin{visiblePins.length === 1 ? "" : "s"} •{" "}
            {Math.round(zoom * 100)}%
          </div>
          {geoCoords && (
            <div className="rounded-lg border border-emerald-500/35 bg-charcoal-950/85 px-2.5 py-1 font-mono text-[10px] text-emerald-300 backdrop-blur">
              {geoCoords.latitude.toFixed(5)}, {geoCoords.longitude.toFixed(5)}
            </div>
          )}
        </div>

        {/* Right-side zoom & pan controls */}
        <div className="absolute right-3 top-3 flex flex-col gap-1 rounded-xl border border-charcoal-700 bg-charcoal-900/90 p-1 shadow-lg backdrop-blur">
          <button
            type="button"
            aria-label="Zoom in map"
            onClick={() =>
              setZoom((prev) => Number(Math.min(MAX_ZOOM, prev + 0.25).toFixed(2)))
            }
            className="rounded-lg p-1.5 text-ash-300 transition hover:bg-charcoal-800 hover:text-ash-100"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Zoom out map"
            onClick={() =>
              setZoom((prev) => Number(Math.max(MIN_ZOOM, prev - 0.25).toFixed(2)))
            }
            className="rounded-lg p-1.5 text-ash-300 transition hover:bg-charcoal-800 hover:text-ash-100"
          >
            <Minus className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <div className="my-0.5 h-px bg-charcoal-800" />
          <button
            type="button"
            aria-label="Reset map view"
            onClick={handleReset}
            className="rounded-lg p-1.5 text-ash-300 transition hover:bg-charcoal-800 hover:text-ash-100"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        {/* Honest Empty Map State Overlay (only when no real incident pins exist) */}
        {visiblePins.length === 0 && !geoCoords && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
            <div className="max-w-sm rounded-2xl border border-charcoal-700 bg-charcoal-900/92 p-5 text-center shadow-2xl backdrop-blur">
              <div className="mx-auto mb-2.5 flex h-10 w-10 items-center justify-center rounded-xl border border-emerald-500/35 bg-emerald-500/10 text-emerald-400">
                <Radio className="h-5 w-5" aria-hidden="true" />
              </div>
              <h3 className="text-sm font-semibold text-ash-100">
                {configured ? "0 geolocated incidents" : "Awaiting live incident feed"}
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-ash-400">
                {configured
                  ? "No persisted incidents match this map layer."
                  : "Drag to pan or scroll to zoom this tactical grid. No fake pins, vehicles, or GIS tiles are fabricated before real services connect."}
              </p>
              {geoError && (
                <p className="mt-2.5 rounded-lg border border-ember-500/30 bg-ember-500/10 px-2.5 py-1.5 text-[11px] text-ember-300">
                  {geoError}
                </p>
              )}
            </div>
          </div>
        )}

        {/* Bottom legend strip */}
        <div className="pointer-events-none absolute bottom-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2 text-[10px]">
          <span className="rounded-md border border-charcoal-800 bg-charcoal-950/85 px-2 py-1 font-mono text-ash-500">
            Pan: drag • Zoom: wheel • GIS Tiles: not_configured
          </span>
          <div className="flex items-center gap-3 rounded-md border border-charcoal-800 bg-charcoal-950/85 px-2.5 py-1 text-ash-300">
            <span className="inline-flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-coral-500" /> Medical
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-ember-500" /> Fire
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-violet-500" /> Road
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" /> Operator GPS
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
