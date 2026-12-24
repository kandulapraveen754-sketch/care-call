import type { EmergencyCategory } from "../api/types";

export interface EmergencyDomainMeta {
  id: EmergencyCategory;
  label: string;
  shortLabel: string;
  description: string;
  accentText: string;
  accentBorder: string;
  accentBg: string;
  accentGlow: string;
  accentDot: string;
}

export const EMERGENCY_DOMAINS: EmergencyDomainMeta[] = [
  {
    id: "medical",
    label: "Medical Emergency",
    shortLabel: "Medical",
    description: "Injury, cardiac event, breathing distress, or urgent clinical care.",
    accentText: "text-coral-400",
    accentBorder: "border-coral-500/40",
    accentBg: "bg-coral-500/10",
    accentGlow: "shadow-glow-coral",
    accentDot: "bg-coral-500",
  },
  {
    id: "fire",
    label: "Fire & Hazard",
    shortLabel: "Fire",
    description: "Active flames, smoke, gas leak, electrical hazard, or structural fire.",
    accentText: "text-ember-400",
    accentBorder: "border-ember-500/40",
    accentBg: "bg-ember-500/10",
    accentGlow: "shadow-glow-ember",
    accentDot: "bg-ember-500",
  },
  {
    id: "road_accident",
    label: "Road Accident",
    shortLabel: "Road",
    description: "Vehicle collision, trapped occupant, pedestrian incident, or road blockage.",
    accentText: "text-violet-400",
    accentBorder: "border-violet-500/40",
    accentBg: "bg-violet-500/10",
    accentGlow: "shadow-glow-violet",
    accentDot: "bg-violet-500",
  },
];
