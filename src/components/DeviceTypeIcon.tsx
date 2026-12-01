import { Globe, Laptop, Smartphone } from "lucide-react";
import type { PlaybackDevice } from "../services/playbackSync/types";

export function DeviceTypeIcon({ type, className = "h-5 w-5" }: { type: PlaybackDevice["type"]; className?: string }) {
  const Icon = type === "mobile" ? Smartphone : type === "web" ? Globe : Laptop;
  return <Icon className={className} aria-hidden="true" />;
}
