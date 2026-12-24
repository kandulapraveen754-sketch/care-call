import { CarFront, Flame, HeartPulse } from "lucide-react";
import type { EmergencyCategory } from "../api/types";

interface EmergencyIconProps {
  category: EmergencyCategory;
  className?: string;
}

export function EmergencyIcon({ category, className = "h-5 w-5" }: EmergencyIconProps) {
  switch (category) {
    case "medical":
      return <HeartPulse className={className} />;
    case "fire":
      return <Flame className={className} />;
    case "road_accident":
      return <CarFront className={className} />;
  }
}
