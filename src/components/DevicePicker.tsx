import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { MonitorSpeaker, RefreshCw, X } from "lucide-react";
import type { useConnectDevices } from "../services/playbackSync/useConnectDevices";
import { DeviceRow } from "./DeviceRow";

export function DevicePicker({ connect, anchor, id, onClose, overflow = false, onExpand }: {
  connect: ReturnType<typeof useConnectDevices>;
  anchor: RefObject<HTMLButtonElement>;
  id: string;
  onClose: () => void;
  overflow?: boolean;
  onExpand: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ right: 8, bottom: 96, maxHeight: 480 });
  useLayoutEffect(() => {
    const place = () => {
      const rect = anchor.current?.getBoundingClientRect();
      if (rect) {
        const bottom = Math.max(8, window.innerHeight - rect.top + 8);
        setPosition({ right: Math.max(8, Math.min(window.innerWidth - 328, window.innerWidth - rect.right)),
          bottom, maxHeight: Math.min(560, Math.max(80, window.innerHeight - bottom - 8)) });
      }
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [anchor]);

  useEffect(() => {
    panel.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !panel.current?.contains(event.target) && !anchor.current?.contains(event.target)) onClose();
    };
    const keyboard = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopImmediatePropagation(); onClose(); return; }
      if (event.key === "Tab") {
        const buttons = Array.from(panel.current?.querySelectorAll<HTMLElement>("button:not(:disabled), summary, input") ?? []);
        const first = buttons[0]; const last = buttons[buttons.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
      if (!event.ctrlKey && !event.metaKey) event.stopImmediatePropagation();
    };
    document.addEventListener("pointerdown", outside);
    window.addEventListener("keydown", keyboard, true);
    return () => { document.removeEventListener("pointerdown", outside); window.removeEventListener("keydown", keyboard, true); };
  }, [anchor, onClose, overflow]);

  const connected = connect.phase === "connected";
  const busy = connect.selection?.phase === "connecting";
  const status = connect.phase === "signed-out" ? "Sign in to connect your devices." : connect.phase === "connecting" ? "Finding your devices..." :
    connect.phase === "reconnecting" ? "Reconnecting to playback..." : "Playback is disconnected.";
  return createPortal(
    <div ref={panel} id={id} role="dialog" aria-modal="true" aria-labelledby={`${id}-title`}
      className="connect-device-picker" style={position} onKeyDown={(event) => event.stopPropagation()}>
      <header className="flex items-center justify-between gap-3 px-4 py-3">
        <h2 id={`${id}-title`} className="text-sm font-bold">{overflow ? "Player controls" : "Connect to a device"}</h2>
        <button type="button" aria-label="Close device picker" title="Close" className="connect-close" onClick={onClose}><X size={18} /></button>
      </header>
      {overflow ? <button type="button" className="connect-device-row w-full" onClick={onExpand}>
        <MonitorSpeaker size={20} /><span>Connect to a device</span>
      </button> : <>
        {!connected && <div className="px-4 pb-3 text-[13px] text-ink-dim" role="status">
          <p>{status}</p>
          {connect.error && <p className="mt-1" role="alert">{connect.error.replace(/^PLAYBACK_/, "").replaceAll("_", " ")}</p>}
          {connect.phase !== "signed-out" && <button type="button" onClick={() => void connect.retry()} disabled={connect.retrying}
            className="connect-retry mt-2"><RefreshCw size={14} className={connect.retrying ? "animate-spin" : ""} />{connect.retrying ? "Connecting..." : "Retry"}</button>}
        </div>}
        <ul className="connect-device-list" aria-label="Playback devices">
          {connect.devices.map((device) => <DeviceRow key={device.deviceId} device={device} selection={connect.selection}
            busy={busy} onSelect={(deviceId) => void connect.selectDevice(deviceId)} />)}
        </ul>
        {connect.selection?.error && !connect.devices.some((device) => device.deviceId === connect.selection?.deviceId) &&
          <p className="px-4 py-2 text-[12px] text-red-400" role="alert">{connect.selection.error}</p>}
        <p className="sr-only" aria-live="polite">{busy ? "Connecting..." : connect.selection?.phase === "success" ? "Connected" : ""}</p>
        {connected && connect.otherOnline === 0 && <p className="px-4 py-3 text-[13px] text-ink-dim">
          No other devices found. Open Gaan on your phone while signed in to this account.
        </p>}
        <footer className="connect-device-help">
          <details><summary>Don't see your device?</summary><p>Keep Gaan open, online, and signed in to the same account on both devices.</p></details>
          <details><summary>What can I connect to?</summary><p>Computers and phones using a Gaan version that supports device playback. Local files can only play on their original device.</p></details>
        </footer>
      </>}
    </div>, document.body,
  );
}
