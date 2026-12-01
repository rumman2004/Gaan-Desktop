import { useCallback, useId, useRef, useState } from "react";
import { MonitorSpeaker, MoreHorizontal } from "lucide-react";
import type { ConnectDevicesController } from "../services/playbackSync/connectDevices";
import { connectDevices } from "../services/playbackSync/connectDesktop";
import { useConnectDevices } from "../services/playbackSync/useConnectDevices";
import { DevicePicker } from "./DevicePicker";

export function DeviceSwitchButton({ controller = connectDevices }: { controller?: ConnectDevicesController }) {
  const connect = useConnectDevices(controller);
  const [open, setOpen] = useState<"picker" | "overflow" | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  const close = useCallback(() => { setOpen(null); button.current?.focus(); }, []);
  return (
    <>
      <button ref={button} type="button" title="Connect to a device" aria-label="Connect to a device"
        aria-haspopup="dialog" aria-expanded={open !== null} aria-controls={open ? id : undefined}
        className={`device-switch-button ${connect.playingElsewhere ? "is-remote" : ""}`}
        onClick={() => setOpen((value) => value ? null : window.matchMedia("(max-width: 1159px)").matches ? "overflow" : "picker")}>
        <MonitorSpeaker className="connect-normal-icon h-4 w-4" aria-hidden="true" />
        <MoreHorizontal className="connect-overflow-icon h-4 w-4" aria-hidden="true" />
        {connect.otherOnline > 0 && <span className="connect-online-dot" aria-label="Other devices online" />}
      </button>
      {open && <DevicePicker connect={connect} anchor={button} id={id} onClose={close} overflow={open === "overflow"} onExpand={() => setOpen("picker")} />}
    </>
  );
}
