import type { EmergencyCategory } from "../api/types";

export interface SafetyTip {
  id: string;
  category: EmergencyCategory;
  title: string;
  summary: string;
  steps: string[];
}

export const SAFETY_TIPS: SafetyTip[] = [
  {
    id: "medical-scene",
    category: "medical",
    title: "Assess scene safety first",
    summary: "Protect yourself before approaching someone needing medical care.",
    steps: [
      "Scan for traffic, electrical hazards, fire, or unstable surfaces.",
      "Call local emergency services immediately if someone is unresponsive or bleeding heavily.",
      "Stay with the person, keep them warm, and avoid moving them unless there is immediate danger.",
      "Note the time symptoms began to share clearly with arriving paramedics.",
    ],
  },
  {
    id: "medical-breathing",
    category: "medical",
    title: "Breathing & responsiveness checks",
    summary: "Clear observations help emergency dispatchers give accurate guidance.",
    steps: [
      "Gently tap the shoulders and ask loudly if they can hear you.",
      "Check for normal breathing and follow dispatcher instructions for CPR if trained.",
      "Keep airways clear; loosen tight clothing around the neck if needed.",
      "Do not give food or liquids to anyone who is drowsy, vomiting, or unconscious.",
    ],
  },
  {
    id: "fire-evacuate",
    category: "fire",
    title: "Evacuate low and fast",
    summary: "Smoke rises quickly — prioritize exit over collecting belongings.",
    steps: [
      "Alert everyone nearby and leave immediately using the nearest safe exit.",
      "Stay low to the floor where the air is cooler and clearer if smoke is present.",
      "Test closed doors with the back of your hand before opening them.",
      "Never use elevators during a fire; move to an open assembly point away from the building.",
    ],
  },
  {
    id: "fire-containment",
    category: "fire",
    title: "Stop spread without taking risks",
    summary: "Only attempt small containment when you have a clear escape route.",
    steps: [
      "Close doors behind you as you exit to slow oxygen flow and smoke spread.",
      "Never pour water on grease or live electrical fires.",
      "If gas is smelled, avoid switches, open flames, or phones indoors and exit immediately.",
      "Wait for fire crews outside and report anyone who may still be inside.",
    ],
  },
  {
    id: "road-visibility",
    category: "road_accident",
    title: "Secure visibility & traffic flow",
    summary: "Secondary collisions are a major risk at roadway incidents.",
    steps: [
      "Pull well off the roadway if your vehicle is movable and turn on hazard lights.",
      "Move uninjured passengers behind a guardrail or far from active lanes.",
      "Place reflective triangles only if it is safe to step away from traffic.",
      "Watch for fuel leaks, steam, or downed power lines before approaching vehicles.",
    ],
  },
  {
    id: "road-occupants",
    category: "road_accident",
    title: "Support injured occupants safely",
    summary: "Minimize movement to reduce spinal injury risk unless fire threatens.",
    steps: [
      "Avoid pulling trapped or injured occupants from a vehicle unless there is imminent fire.",
      "Turn off the vehicle ignition only if safely reachable without entering unstable wreckage.",
      "Speak calmly to reassure passengers while waiting for professional rescue teams.",
      "Share clear highway markers, direction of travel, and cross-street landmarks.",
    ],
  },
];
