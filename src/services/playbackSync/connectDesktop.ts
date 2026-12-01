import { usePlayback } from "../../stores/playback";
import { ConnectDevicesController } from "./connectDevices";
import { getPlaybackService, onPlaybackReceipt, startPlaybackSync } from "./renderer";

export const connectDevices = new ConnectDevicesController({
  getState: usePlayback.getState,
  subscribe: (listener) => usePlayback.subscribe(listener),
  onReceipt: onPlaybackReceipt,
  transfer: (deviceId) => {
    const service = getPlaybackService();
    if (!service) return Promise.reject(new Error("PLAYBACK_DEVICE_REQUIRED"));
    return service.transfer(deviceId);
  },
  retry: startPlaybackSync,
});
