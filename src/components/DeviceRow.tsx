import { Check, Loader2 } from "lucide-react";
import type { ConnectDevice, DeviceSelection } from "../services/playbackSync/connectDevices";
import { DeviceTypeIcon } from "./DeviceTypeIcon";

export function DeviceRow({ device, selection, busy, onSelect }: {
  device: ConnectDevice;
  selection: DeviceSelection | null;
  busy: boolean;
  onSelect: (deviceId: string) => void;
}) {
  const current = selection?.deviceId === device.deviceId ? selection : null;
  const status = current?.phase === "connecting" ? "Connecting..." : current?.phase === "success" ? "Connected" : device.status;
  return (
    <li>
      <button type="button" className={`connect-device-row ${device.active ? "is-active" : ""}`}
        disabled={!device.selectable || busy} aria-current={device.active ? "true" : undefined}
        aria-label={`${device.local ? "This device: " : ""}${device.name}, ${status}`}
        aria-busy={current?.phase === "connecting"} onClick={() => onSelect(device.deviceId)}>
        <DeviceTypeIcon type={device.type} />
        <span className="min-w-0 flex-1 text-left">
          {device.local && <span className="block text-[11px] text-ink-dim">This device</span>}
          <span className="block truncate text-[13px] font-semibold">{device.name}</span>
          <span className="block text-[12px] opacity-75">{status}</span>
        </span>
        {current?.phase === "connecting" ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> :
          current?.phase === "success" ? <Check aria-hidden="true" className="h-4 w-4" /> :
            device.active && device.status === "Playing" ? <span className="connect-equalizer" aria-hidden="true"><i /><i /><i /></span> : null}
      </button>
      {current?.error && <p className="px-3 pb-2 text-[12px] text-red-400" role="alert">{current.error}</p>}
    </li>
  );
}
