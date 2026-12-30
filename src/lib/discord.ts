/**
 * Renderer bridge store for Discord Rich Presence status & settings.
 * Keep actual IPC sockets, Gateway WebSockets, and sealed tokens in `electron/discord.ts`.
 */
import { create } from "zustand";
import { hasBridge, requireBridge } from "./bridge";
import type { DiscordConfig, DiscordStatus } from "../types";

const DEFAULT_STATUS: DiscordStatus = {
  enabled: true,
  mode: "disconnected",
  connected: false,
  ipcConnected: false,
  gatewayConnected: false,
  accountConnected: false,
  lastError: null,
  config: {
    enabled: true,
    showWhenPaused: true,
    largeImageType: "song_art",
    largeImageCustomUrl: "",
    smallImageType: "gaan_logo",
    smallImageCustomUrl: "",
    button2Enabled: true,
  },
};

interface DiscordState {
  status: DiscordStatus;
  connecting: boolean;
  refresh(): Promise<void>;
  updateConfig(patch: Partial<DiscordConfig>): Promise<void>;
  connectAccount(): Promise<void>;
  disconnectAccount(): Promise<void>;
  refreshPresence(): Promise<void>;
}

export const useDiscord = create<DiscordState>((set, get) => ({
  status: DEFAULT_STATUS,
  connecting: false,
  refresh: async () => {
    if (!hasBridge() || !requireBridge().discordStatus) return;
    try {
      set({ status: await requireBridge().discordStatus!() });
    } catch {
      /* ignore */
    }
  },
  updateConfig: async (patch) => {
    if (!hasBridge() || !requireBridge().discordUpdateConfig) return;
    set({ status: await requireBridge().discordUpdateConfig!(patch) });
  },
  connectAccount: async () => {
    if (get().connecting || !hasBridge() || !requireBridge().discordConnect) return;
    set({ connecting: true });
    try {
      set({ status: await requireBridge().discordConnect!() });
    } finally {
      set({ connecting: false });
    }
  },
  disconnectAccount: async () => {
    if (!hasBridge() || !requireBridge().discordDisconnect) return;
    set({ status: await requireBridge().discordDisconnect!() });
  },
  refreshPresence: async () => {
    if (!hasBridge() || !requireBridge().discordRefresh) return;
    set({ status: await requireBridge().discordRefresh!() });
  },
}));

export function watchDiscord(): () => void {
  if (!hasBridge()) return () => undefined;
  const b = requireBridge();
  void useDiscord.getState().refresh();
  return b.onDiscordStatus ? b.onDiscordStatus((status) => useDiscord.setState({ status })) : () => undefined;
}
