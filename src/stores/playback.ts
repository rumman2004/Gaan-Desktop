import { create } from "zustand";
import type { PlaybackLocalState } from "../services/playbackSync/types";

const initial: PlaybackLocalState = {
  phase: "signed-out", deviceId: null, instanceId: null, devices: [], state: null, hasLease: false, error: null,
};

export const usePlayback = create<PlaybackLocalState>(() => initial);
