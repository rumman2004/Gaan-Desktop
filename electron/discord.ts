/**
 * Discord Rich Presence for GAAN Desktop.
 *
 * Uses two complementary transports:
 * 1. Discord Desktop Local IPC (`discord-ipc-0..9` named pipe on Windows, Unix domain socket on
 *    macOS/Linux) when a local Discord desktop client is running — zero sign-in required.
 * 2. Discord Gateway WebSocket (`wss://gateway.discord.gg/?v=9&encoding=json`) with an optional
 *    Discord user session sealed locally via `electron/secrets.ts` — works even with Discord Web
 *    when the desktop client isn't open.
 *
 * All branding uses GAAN ("Gaan", `https://raw.githubusercontent.com/rumman2004/Gaan/main/assets/Gaan.png`,
 * `https://gaan.website`) and Discord settings stay local on this PC (never synced to Supabase).
 */
import net from "node:net";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { BrowserWindow, session } from "electron";
import { readData, writeData, writeDataSync } from "./persist";
import { openSecret, sealSecret } from "./secrets";

export const DISCORD_APP_ID = "1518210534070292541";
export const GAAN_APP_NAME = "Gaan";
export const GAAN_ICON_URL = "https://raw.githubusercontent.com/rumman2004/Gaan/main/assets/Gaan.png";
export const GAAN_WEBSITE_URL = "https://gaan.website";
const STORE_NAME = "discord";
const DISCORD_GATEWAY_URL = "wss://gateway.discord.gg/?v=9&encoding=json";
const DISCORD_API_BASE = "https://discord.com/api/v10";
const DISCORD_PARTITION = "persist:gaan-discord";

export type DiscordImageOption = "song_art" | "gaan_logo" | "custom_url" | "none";

export interface DiscordConfig {
  enabled: boolean;
  showWhenPaused: boolean;
  largeImageType: DiscordImageOption;
  largeImageCustomUrl: string;
  smallImageType: DiscordImageOption;
  smallImageCustomUrl: string;
  button2Enabled: boolean;
}

export interface DiscordStatus {
  enabled: boolean;
  mode: "ipc" | "gateway" | "disconnected";
  connected: boolean;
  ipcConnected: boolean;
  gatewayConnected: boolean;
  accountConnected: boolean;
  username?: string;
  displayName?: string;
  avatarUrl?: string;
  lastError?: string | null;
  config: DiscordConfig;
}

export interface DiscordTrackInput {
  id: string;
  title: string;
  artist?: string;
  artists?: { id?: string; name: string }[];
  album?: string | { id?: string; name?: string } | null;
  thumb?: string;
  duration?: number;
  durationSec?: number;
  episode?: boolean;
}

function trackArtist(track: DiscordTrackInput): string {
  const joined = track.artists?.map((a) => a.name).filter(Boolean).join(", ");
  return joined || track.artist || "";
}

function trackAlbum(track: DiscordTrackInput): string {
  if (typeof track.album === "string") return track.album;
  return track.album?.name ?? "";
}

function trackDurationSec(track: DiscordTrackInput): number {
  const d = track.durationSec ?? track.duration ?? 0;
  return typeof d === "number" && Number.isFinite(d) && d > 0 ? d : 0;
}

export interface DiscordPlaybackSnapshot {
  track: DiscordTrackInput | null;
  playing: boolean;
  positionSec: number;
  updatedAtMs: number;
}

interface StoredDiscordData {
  config?: Partial<DiscordConfig>;
  token?: string;
  account?: {
    id?: string;
    username?: string;
    displayName?: string;
    avatarUrl?: string;
  };
}

export const DEFAULT_DISCORD_CONFIG: DiscordConfig = {
  enabled: true,
  showWhenPaused: true,
  largeImageType: "song_art",
  largeImageCustomUrl: "",
  smallImageType: "gaan_logo",
  smallImageCustomUrl: "",
  button2Enabled: true,
};

function clampDiscordText(value: string | undefined | null, fallback: string, minLen = 2, maxLen = 128): string {
  const clean = (value ?? "").replace(/\s+/g, " ").trim();
  const base = clean.length >= minLen ? clean : fallback;
  return base.length > maxLen ? `${base.slice(0, maxLen - 1)}…` : base;
}

export function sanitizeHttpUrl(value: string | undefined | null): string {
  const raw = (value ?? "").trim();
  if (!raw) return "";
  try {
    const u = new URL(raw);
    if (u.protocol === "https:" || u.protocol === "http:") return u.toString();
  } catch {
    /* invalid url */
  }
  return "";
}

export function buildYoutubeListenUrl(track: DiscordTrackInput): string {
  const id = (track.id ?? "").trim();
  if (!id || id.startsWith("local:") || id.startsWith("spotify:")) return "";
  return `https://music.youtube.com/watch?v=${encodeURIComponent(id)}`;
}

export function resolveImageUrlForOption(
  option: DiscordImageOption,
  customUrl: string,
  track: DiscordTrackInput,
): string {
  if (option === "none") return "";
  if (option === "gaan_logo") return GAAN_ICON_URL;
  if (option === "custom_url") {
    return sanitizeHttpUrl(customUrl) || GAAN_ICON_URL;
  }
  const art = sanitizeHttpUrl(track.thumb);
  return art || GAAN_ICON_URL;
}

export function normalizeDiscordConfig(partial?: Partial<DiscordConfig>): DiscordConfig {
  const validOpt = (v: unknown, fb: DiscordImageOption): DiscordImageOption =>
    v === "song_art" || v === "gaan_logo" || v === "custom_url" || v === "none" ? v : fb;
  return {
    enabled: typeof partial?.enabled === "boolean" ? partial.enabled : DEFAULT_DISCORD_CONFIG.enabled,
    showWhenPaused:
      typeof partial?.showWhenPaused === "boolean" ? partial.showWhenPaused : DEFAULT_DISCORD_CONFIG.showWhenPaused,
    largeImageType: validOpt(partial?.largeImageType, DEFAULT_DISCORD_CONFIG.largeImageType),
    largeImageCustomUrl:
      typeof partial?.largeImageCustomUrl === "string"
        ? partial.largeImageCustomUrl.trim()
        : DEFAULT_DISCORD_CONFIG.largeImageCustomUrl,
    smallImageType: validOpt(partial?.smallImageType, DEFAULT_DISCORD_CONFIG.smallImageType),
    smallImageCustomUrl:
      typeof partial?.smallImageCustomUrl === "string"
        ? partial.smallImageCustomUrl.trim()
        : DEFAULT_DISCORD_CONFIG.smallImageCustomUrl,
    button2Enabled:
      typeof partial?.button2Enabled === "boolean" ? partial.button2Enabled : DEFAULT_DISCORD_CONFIG.button2Enabled,
  };
}

export function buildIpcActivityPayload(
  snapshot: DiscordPlaybackSnapshot,
  config: DiscordConfig,
): Record<string, unknown> | null {
  const { track, playing, positionSec, updatedAtMs } = snapshot;
  if (!config.enabled || !track || !track.id) return null;
  if (!playing && !config.showWhenPaused) return null;

  const artistsText = trackArtist(track);
  const albumText = trackAlbum(track);
  const duration = trackDurationSec(track);
  const details = clampDiscordText(track.title, GAAN_APP_NAME);
  const stateBase = artistsText || albumText || GAAN_APP_NAME;
  const state = clampDiscordText(playing ? stateBase : `${stateBase} (Paused)`, GAAN_APP_NAME);

  const largeUrl = resolveImageUrlForOption(config.largeImageType, config.largeImageCustomUrl, track);
  const smallUrl = resolveImageUrlForOption(config.smallImageType, config.smallImageCustomUrl, track);

  const assets: Record<string, string> = {};
  if (largeUrl) {
    assets.large_image = largeUrl;
    assets.large_text = clampDiscordText(albumText || track.title, GAAN_APP_NAME);
  }
  if (smallUrl) {
    assets.small_image = smallUrl;
    assets.small_text = playing ? GAAN_APP_NAME : `${GAAN_APP_NAME} · Paused`;
  }

  const buttons: { label: string; url: string }[] = [];
  const ytUrl = buildYoutubeListenUrl(track);
  if (ytUrl) buttons.push({ label: "Listen on YouTube Music", url: ytUrl });
  if (config.button2Enabled) buttons.push({ label: "Go to Gaan", url: GAAN_WEBSITE_URL });

  const activity: Record<string, unknown> = {
    type: 2,
    details,
    state,
    instance: false,
  };

  if (Object.keys(assets).length > 0) activity.assets = assets;
  if (buttons.length > 0) activity.buttons = buttons.slice(0, 2);

  if (playing) {
    const startSec = Math.max(0, Math.floor((updatedAtMs - Math.max(0, positionSec) * 1000) / 1000));
    const timestamps: Record<string, number> = { start: startSec };
    if (duration > 0) {
      timestamps.end = Math.floor(startSec + duration);
    }
    activity.timestamps = timestamps;
  }

  return activity;
}

export function buildGatewayPresencePayload(
  snapshot: DiscordPlaybackSnapshot,
  config: DiscordConfig,
  assetMap: Map<string, string>,
): Record<string, unknown> {
  const { track, playing, positionSec, updatedAtMs } = snapshot;
  if (!config.enabled || !track || !track.id || (!playing && !config.showWhenPaused)) {
    return {
      op: 3,
      d: {
        since: Date.now(),
        activities: [],
        status: "online",
        afk: false,
      },
    };
  }

  const artistsText = trackArtist(track);
  const albumText = trackAlbum(track);
  const duration = trackDurationSec(track);
  const details = clampDiscordText(track.title, GAAN_APP_NAME);
  const stateBase = artistsText || albumText || GAAN_APP_NAME;
  const state = clampDiscordText(playing ? stateBase : `${stateBase} (Paused)`, GAAN_APP_NAME);

  const largeRaw = resolveImageUrlForOption(config.largeImageType, config.largeImageCustomUrl, track);
  const smallRaw = resolveImageUrlForOption(config.smallImageType, config.smallImageCustomUrl, track);
  const largeAsset = largeRaw ? assetMap.get(largeRaw) : undefined;
  const smallAsset = smallRaw ? assetMap.get(smallRaw) : undefined;

  const assets: Record<string, string> = {};
  if (largeAsset) {
    assets.large_image = largeAsset;
    assets.large_text = clampDiscordText(albumText || track.title, GAAN_APP_NAME);
  }
  if (smallAsset) {
    assets.small_image = smallAsset;
    assets.small_text = playing ? GAAN_APP_NAME : `${GAAN_APP_NAME} · Paused`;
  }

  const buttonLabels: string[] = [];
  const buttonUrls: string[] = [];
  const ytUrl = buildYoutubeListenUrl(track);
  if (ytUrl) {
    buttonLabels.push("Listen on YouTube Music");
    buttonUrls.push(ytUrl);
  }
  if (config.button2Enabled) {
    buttonLabels.push("Go to Gaan");
    buttonUrls.push(GAAN_WEBSITE_URL);
  }

  const activity: Record<string, unknown> = {
    application_id: DISCORD_APP_ID,
    name: GAAN_APP_NAME,
    type: 2,
    status_display_type: 1,
    details,
    state,
  };
  if (Object.keys(assets).length > 0) activity.assets = assets;
  if (buttonLabels.length > 0) {
    activity.buttons = buttonLabels.slice(0, 2);
    activity.metadata = { button_urls: buttonUrls.slice(0, 2) };
  }
  if (playing) {
    const startMs = Math.max(0, Math.round(updatedAtMs - Math.max(0, positionSec) * 1000));
    const timestamps: Record<string, number> = { start: startMs };
    if (duration > 0) {
      timestamps.end = Math.round(startMs + duration * 1000);
    }
    activity.timestamps = timestamps;
  }

  return {
    op: 3,
    d: {
      since: Date.now(),
      activities: [activity],
      status: "online",
      afk: false,
    },
  };
}

/* ============================================================ Local IPC framing */

export const IPC_OP = {
  HANDSHAKE: 0,
  FRAME: 1,
  CLOSE: 2,
  PING: 3,
  PONG: 4,
} as const;

export function encodeIpcFrame(op: number, payload: unknown): Buffer {
  const json = Buffer.from(JSON.stringify(payload), "utf8");
  const packet = Buffer.allocUnsafe(8 + json.length);
  packet.writeInt32LE(op, 0);
  packet.writeInt32LE(json.length, 4);
  json.copy(packet, 8);
  return packet;
}

export function decodeIpcFrames(buffer: Buffer): { frames: { op: number; data: unknown }[]; rest: Buffer } {
  const frames: { op: number; data: unknown }[] = [];
  let offset = 0;
  while (buffer.length - offset >= 8) {
    const op = buffer.readInt32LE(offset);
    const len = buffer.readInt32LE(offset + 4);
    if (len < 0 || len > 4 * 1024 * 1024) {
      offset = buffer.length;
      break;
    }
    if (buffer.length - offset < 8 + len) break;
    const raw = buffer.subarray(offset + 8, offset + 8 + len).toString("utf8");
    offset += 8 + len;
    try {
      frames.push({ op, data: JSON.parse(raw) });
    } catch {
      frames.push({ op, data: null });
    }
  }
  return { frames, rest: buffer.subarray(offset) };
}

export function getIpcCandidatePaths(): string[] {
  if (process.platform === "win32") {
    return Array.from({ length: 10 }, (_, i) => `\\\\?\\pipe\\discord-ipc-${i}`);
  }
  const baseDirs = [
    process.env.XDG_RUNTIME_DIR,
    process.env.TMPDIR,
    process.env.TMP,
    process.env.TEMP,
    os.tmpdir(),
    "/tmp",
  ].filter((d): d is string => Boolean(d));
  const uniqueDirs = [...new Set(baseDirs)];
  const paths: string[] = [];
  for (const dir of uniqueDirs) {
    for (let i = 0; i < 10; i++) {
      paths.push(path.join(dir, `discord-ipc-${i}`));
      paths.push(path.join(dir, "app", "com.discordapp.Discord", `discord-ipc-${i}`));
    }
  }
  return paths;
}

/* ============================================================ Manager state */

let config: DiscordConfig = { ...DEFAULT_DISCORD_CONFIG };
let sealedToken = "";
let accountInfo: StoredDiscordData["account"] = undefined;
let lastPlayback: DiscordPlaybackSnapshot = {
  track: null,
  playing: false,
  positionSec: 0,
  updatedAtMs: Date.now(),
};

let statusListener: ((s: DiscordStatus) => void) | null = null;
let windowGetter: (() => BrowserWindow | null) | null = null;
let loginWindow: BrowserWindow | null = null;
let lastError: string | null = null;

// Local IPC runtime state
let ipcSocket: net.Socket | null = null;
let ipcReady = false;
let ipcConnecting = false;
let ipcBuffer: Buffer<ArrayBufferLike> = Buffer.alloc(0);
let ipcUser: { username?: string; displayName?: string; avatarUrl?: string } | null = null;
let ipcReconnectTimer: NodeJS.Timeout | null = null;

// Gateway WebSocket runtime state
let ws: WebSocket | null = null;
let wsReady = false;
let wsConnecting = false;
let wsSeq: number | null = null;
let wsHeartbeatTimer: NodeJS.Timeout | null = null;
let wsReconnectTimer: NodeJS.Timeout | null = null;
let wsAttempt = 0;
let gwUser: { username?: string; displayName?: string; avatarUrl?: string } | null = null;
const assetCache = new Map<string, string>();
let syncTimer: NodeJS.Timeout | null = null;

function buildAvatarUrl(user: { id?: string; avatar?: string | null } | null | undefined): string | undefined {
  if (!user?.id || !user.avatar) return undefined;
  return `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=128`;
}

function notifyStatus(): void {
  try {
    statusListener?.(getDiscordStatus());
  } catch {
    /* listener error must not crash */
  }
}

function saveStoredData(): void {
  const payload: StoredDiscordData = {
    config,
    token: sealedToken || undefined,
    account: accountInfo,
  };
  try {
    if (typeof writeDataSync === "function") {
      writeDataSync(STORE_NAME, payload);
      return;
    }
  } catch {
    /* fallback to async */
  }
  void writeData(STORE_NAME, payload).catch(() => undefined);
}

function scheduleSync(): void {
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    syncTimer = null;
    void applyPresenceNow();
  }, 120);
}

/* ---------------- Local IPC transport ---------------- */

function disconnectIpc(clearReconnect = false): void {
  if (clearReconnect && ipcReconnectTimer) {
    clearTimeout(ipcReconnectTimer);
    ipcReconnectTimer = null;
  }
  ipcReady = false;
  ipcConnecting = false;
  ipcUser = null;
  ipcBuffer = Buffer.alloc(0);
  if (ipcSocket) {
    try {
      ipcSocket.removeAllListeners();
      ipcSocket.destroy();
    } catch {
      /* ignore */
    }
    ipcSocket = null;
  }
}

function scheduleIpcReconnect(delayMs = 15_000): void {
  if (!config.enabled) return;
  if (ipcReconnectTimer) clearTimeout(ipcReconnectTimer);
  ipcReconnectTimer = setTimeout(() => {
    ipcReconnectTimer = null;
    if (config.enabled && !ipcReady && !ipcConnecting) {
      void connectIpc();
    }
  }, delayMs);
  ipcReconnectTimer.unref?.();
}

function tryOpenIpcSocket(pipePath: string): Promise<net.Socket | null> {
  return new Promise((resolve) => {
    const socket = net.createConnection(pipePath);
    let settled = false;
    const done = (result: net.Socket | null): void => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    const timer = setTimeout(() => {
      try {
        socket.destroy();
      } catch {
        /* ignore */
      }
      done(null);
    }, 900);
    socket.once("connect", () => {
      clearTimeout(timer);
      done(socket);
    });
    socket.once("error", () => {
      clearTimeout(timer);
      try {
        socket.destroy();
      } catch {
        /* ignore */
      }
      done(null);
    });
  });
}

async function connectIpc(): Promise<boolean> {
  if (!config.enabled || ipcReady || ipcConnecting) return ipcReady;
  ipcConnecting = true;
  try {
    const candidates = getIpcCandidatePaths();
    for (const p of candidates) {
      const sock = await tryOpenIpcSocket(p);
      if (!sock) continue;
      ipcSocket = sock;
      ipcBuffer = Buffer.alloc(0);
      sock.on("data", (chunk: Buffer) => {
        ipcBuffer = Buffer.concat([ipcBuffer, chunk]);
        const { frames, rest } = decodeIpcFrames(ipcBuffer);
        ipcBuffer = rest;
        for (const frame of frames) {
          if (frame.op === IPC_OP.PING) {
            sock.write(encodeIpcFrame(IPC_OP.PONG, frame.data));
            continue;
          }
          if (frame.op === IPC_OP.CLOSE) {
            disconnectIpc(false);
            scheduleIpcReconnect(15_000);
            notifyStatus();
            return;
          }
          const body = frame.data as {
            cmd?: string;
            evt?: string;
            data?: { user?: { id?: string; username?: string; global_name?: string; avatar?: string } };
          } | null;
          if (body?.cmd === "DISPATCH" && body.evt === "READY") {
            ipcReady = true;
            lastError = null;
            const u = body.data?.user;
            if (u) {
              ipcUser = {
                username: u.username,
                displayName: u.global_name || u.username,
                avatarUrl: buildAvatarUrl(u),
              };
            }
            // Local IPC takes precedence so Discord doesn't get duplicate activities.
            disconnectGateway(true);
            notifyStatus();
            scheduleSync();
          }
        }
      });
      sock.on("close", () => {
        const wasReady = ipcReady;
        disconnectIpc(false);
        if (wasReady) notifyStatus();
        if (config.enabled) {
          scheduleIpcReconnect(15_000);
          // Fall back to Gateway if user also linked an account.
          if (sealedToken && !wsReady && !wsConnecting) void connectGateway();
        }
      });
      sock.on("error", () => {
        /* handled by close */
      });
      sock.write(encodeIpcFrame(IPC_OP.HANDSHAKE, { v: 1, client_id: DISCORD_APP_ID }));
      return true;
    }
    return false;
  } finally {
    ipcConnecting = false;
  }
}

function sendIpcPresence(): void {
  if (!ipcReady || !ipcSocket) return;
  const activity = buildIpcActivityPayload(lastPlayback, config);
  try {
    ipcSocket.write(
      encodeIpcFrame(IPC_OP.FRAME, {
        cmd: "SET_ACTIVITY",
        args: {
          pid: process.pid,
          ...(activity ? { activity } : {}),
        },
        nonce: crypto.randomUUID(),
      }),
    );
  } catch {
    disconnectIpc(false);
    scheduleIpcReconnect(10_000);
    notifyStatus();
  }
}

/* ---------------- Gateway WebSocket transport ---------------- */

function disconnectGateway(clearReconnect = false): void {
  if (clearReconnect && wsReconnectTimer) {
    clearTimeout(wsReconnectTimer);
    wsReconnectTimer = null;
  }
  if (wsHeartbeatTimer) {
    clearInterval(wsHeartbeatTimer);
    wsHeartbeatTimer = null;
  }
  wsReady = false;
  wsConnecting = false;
  wsSeq = null;
  if (ws) {
    try {
      ws.close(1000, "disconnect");
    } catch {
      /* ignore */
    }
    ws = null;
  }
}

function scheduleGatewayReconnect(): void {
  if (!config.enabled || !sealedToken || ipcReady) return;
  if (wsReconnectTimer) clearTimeout(wsReconnectTimer);
  const delay = Math.min(60_000, 3_000 * Math.pow(2, Math.min(wsAttempt, 4)));
  wsAttempt += 1;
  wsReconnectTimer = setTimeout(() => {
    wsReconnectTimer = null;
    if (config.enabled && sealedToken && !ipcReady) {
      void connectGateway();
    }
  }, delay);
  wsReconnectTimer.unref?.();
}

async function resolveExternalAssets(token: string, urls: string[]): Promise<void> {
  const missing = [...new Set(urls.map((u) => sanitizeHttpUrl(u)).filter((u) => u && !assetCache.has(u)))];
  if (missing.length === 0) return;

  try {
    const res = await fetch(`${DISCORD_API_BASE}/applications/${DISCORD_APP_ID}/external-assets`, {
      method: "POST",
      headers: {
        Authorization: token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ urls: missing.slice(0, 4) }),
    });
    if (!res.ok) return;
    const data = (await res.json()) as Array<{ url?: string; external_asset_path?: string }>;
    if (!Array.isArray(data)) return;
    for (const item of data) {
      if (item?.url && item?.external_asset_path) {
        if (assetCache.size > 250) {
          const oldest = assetCache.keys().next().value;
          if (oldest) assetCache.delete(oldest);
        }
        assetCache.set(item.url, `mp:${item.external_asset_path}`);
      }
    }
  } catch {
    /* keep presence working without image if external-assets transiently fails */
  }
}

const DISCORD_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const DISCORD_CAPABILITIES = (1 << 4) | (1 << 5) | (1 << 12) | (1 << 16);
let discordAuthFailStreak = 0;

export function buildGatewayIdentifyPayload(token: string, userAgent = DISCORD_USER_AGENT): Record<string, unknown> {
  const platform =
    process.platform === "darwin" ? "Mac OS X" : process.platform === "linux" ? "Linux" : "Windows";
  return {
    op: 2,
    d: {
      token,
      capabilities: DISCORD_CAPABILITIES,
      properties: {
        os: platform,
        browser: "Chrome",
        device: "",
        browser_user_agent: userAgent,
        release_channel: "stable",
      },
      presence: {
        status: "online",
        since: 0,
        activities: [],
        afk: false,
      },
    },
  };
}

function sendGatewayIdentify(socket: WebSocket, token: string): void {
  socket.send(JSON.stringify(buildGatewayIdentifyPayload(token)));
}

async function verifyTokenStatus(token: string): Promise<"valid" | "invalid" | "error"> {
  try {
    const res = await fetch(`${DISCORD_API_BASE}/users/@me`, {
      headers: { Authorization: token, "User-Agent": DISCORD_USER_AGENT },
    });
    if (res.ok) return "valid";
    if (res.status === 401 || res.status === 403) return "invalid";
    return "error";
  } catch {
    return "error";
  }
}

async function connectGateway(): Promise<void> {
  if (!config.enabled || ipcReady) return;
  const token = openSecret(sealedToken);
  if (!token) return;
  if (wsConnecting || wsReady) return;
  if (typeof WebSocket === "undefined") {
    lastError = "WebSocket runtime unavailable";
    notifyStatus();
    return;
  }

  wsConnecting = true;
  try {
    const WebSocketCtor = WebSocket as unknown as new (
      url: string,
      opts?: { headers?: Record<string, string> },
    ) => WebSocket;
    const socket = new WebSocketCtor(DISCORD_GATEWAY_URL, {
      headers: {
        "User-Agent": DISCORD_USER_AGENT,
        Origin: "https://discord.com",
      },
    });
    ws = socket;

    socket.addEventListener("open", () => {
      lastError = null;
    });

    socket.addEventListener("message", (event) => {
      if (ws !== socket) return;
      let payload: { op?: number; t?: string; s?: number | null; d?: unknown } | null = null;
      try {
        payload = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (!payload) return;
      if (typeof payload.s === "number") wsSeq = payload.s;

      if (payload.op === 10) {
        const interval = Number((payload.d as { heartbeat_interval?: number })?.heartbeat_interval) || 41250;
        if (wsHeartbeatTimer) clearInterval(wsHeartbeatTimer);
        wsHeartbeatTimer = setInterval(() => {
          try {
            if (ws === socket && socket.readyState === WebSocket.OPEN) {
              socket.send(JSON.stringify({ op: 1, d: wsSeq }));
            }
          } catch {
            /* close handler will reconnect */
          }
        }, interval);
        wsHeartbeatTimer.unref?.();
        sendGatewayIdentify(socket, token);
      } else if (payload.op === 1) {
        try {
          socket.send(JSON.stringify({ op: 1, d: wsSeq }));
        } catch {
          /* ignore */
        }
      } else if (payload.op === 7 || payload.op === 9) {
        disconnectGateway(false);
        scheduleGatewayReconnect();
        notifyStatus();
      } else if (payload.op === 0 && payload.t === "READY") {
        wsReady = true;
        wsConnecting = false;
        wsAttempt = 0;
        discordAuthFailStreak = 0;
        lastError = null;
        const u = (payload.d as { user?: { id?: string; username?: string; global_name?: string; avatar?: string } })
          ?.user;
        if (u) {
          gwUser = {
            username: u.username,
            displayName: u.global_name || u.username,
            avatarUrl: buildAvatarUrl(u),
          };
          accountInfo = {
            id: u.id,
            username: u.username,
            displayName: u.global_name || u.username,
            avatarUrl: buildAvatarUrl(u),
          };
          saveStoredData();
        }
        notifyStatus();
        scheduleSync();
      }
    });

    socket.addEventListener("close", (event) => {
      if (ws !== socket) return;
      disconnectGateway(false);
      if (event.code === 4004) {
        void verifyTokenStatus(token).then((status) => {
          if (status === "invalid") {
            sealedToken = "";
            accountInfo = undefined;
            gwUser = null;
            lastError = "Discord session expired. Please sign in again.";
            saveStoredData();
          } else {
            discordAuthFailStreak += 1;
            lastError = "Discord Gateway paused updates; your account stays linked.";
            if (config.enabled && sealedToken && !ipcReady && discordAuthFailStreak <= 2) {
              scheduleGatewayReconnect();
            }
          }
          notifyStatus();
        });
        return;
      }
      if (config.enabled && sealedToken && !ipcReady) {
        scheduleGatewayReconnect();
      }
      notifyStatus();
    });

    socket.addEventListener("error", () => {
      if (ws !== socket) return;
      lastError = "Discord Gateway connection failed";
    });
  } finally {
    wsConnecting = false;
  }
}

async function sendGatewayPresence(): Promise<void> {
  if (!wsReady || !ws || ws.readyState !== WebSocket.OPEN) return;
  const token = openSecret(sealedToken);
  if (!token) return;

  if (config.enabled && lastPlayback.track && (lastPlayback.playing || config.showWhenPaused)) {
    const urls: string[] = [];
    const l = resolveImageUrlForOption(config.largeImageType, config.largeImageCustomUrl, lastPlayback.track);
    const s = resolveImageUrlForOption(config.smallImageType, config.smallImageCustomUrl, lastPlayback.track);
    if (l) urls.push(l);
    if (s) urls.push(s);
    if (urls.length > 0) await resolveExternalAssets(token, urls);
  }

  if (!wsReady || !ws || ws.readyState !== WebSocket.OPEN) return;
  const frame = buildGatewayPresencePayload(lastPlayback, config, assetCache);
  try {
    ws.send(JSON.stringify(frame));
  } catch {
    /* ignore */
  }
}

async function applyPresenceNow(): Promise<void> {
  if (ipcReady) {
    sendIpcPresence();
    return;
  }
  if (wsReady) {
    await sendGatewayPresence();
  }
}

/* ============================================================ Public API */

export function setWindowGetter(getter: () => BrowserWindow | null): void {
  windowGetter = getter;
}

export function setStatusListener(listener: ((s: DiscordStatus) => void) | null): void {
  statusListener = listener;
}

export function getDiscordStatus(): DiscordStatus {
  const accountConnected = Boolean(sealedToken);
  const mode: DiscordStatus["mode"] = ipcReady ? "ipc" : wsReady ? "gateway" : "disconnected";
  const activeUser = ipcReady ? ipcUser : gwUser ?? accountInfo;
  return {
    enabled: config.enabled,
    mode,
    connected: ipcReady || wsReady,
    ipcConnected: ipcReady,
    gatewayConnected: wsReady,
    accountConnected,
    username: activeUser?.username,
    displayName: activeUser?.displayName,
    avatarUrl: activeUser?.avatarUrl,
    lastError,
    config: { ...config },
  };
}

export async function initDiscord(): Promise<void> {
  const stored = ((await readData(STORE_NAME)) ?? {}) as StoredDiscordData;
  config = normalizeDiscordConfig(stored?.config);
  sealedToken = typeof stored?.token === "string" ? stored.token : "";
  accountInfo = stored?.account;
  gwUser = accountInfo ? { ...accountInfo } : null;
  lastError = null;

  if (config.enabled) {
    void connectIpc().then((found) => {
      if (!found && sealedToken) void connectGateway();
      if (!found) scheduleIpcReconnect(15_000);
    });
  }
  notifyStatus();
}

export function updateDiscordConfig(patch: Partial<DiscordConfig>): DiscordStatus {
  config = normalizeDiscordConfig({ ...config, ...patch });
  saveStoredData();

  if (!config.enabled) {
    if (ipcReady) sendIpcPresence();
    if (wsReady) void sendGatewayPresence();
    disconnectIpc(true);
    disconnectGateway(true);
  } else {
    void connectIpc().then((found) => {
      if (!found && sealedToken && !wsReady && !wsConnecting) void connectGateway();
      if (!found) scheduleIpcReconnect(15_000);
    });
    scheduleSync();
  }
  notifyStatus();
  return getDiscordStatus();
}

export function updateDiscordPlayback(ev: {
  type: string;
  track?: DiscordTrackInput;
  positionSec?: number;
}): void {
  if (ev.type === "stop") {
    lastPlayback = {
      track: null,
      playing: false,
      positionSec: 0,
      updatedAtMs: Date.now(),
    };
  } else if (ev.track?.id) {
    const playing = ev.type === "start" || ev.type === "resume" || ev.type === "progress" || ev.type === "seek";
    lastPlayback = {
      track: ev.track,
      playing,
      positionSec: Math.max(0, ev.positionSec ?? 0),
      updatedAtMs: Date.now(),
    };
  } else if (ev.type === "pause") {
    lastPlayback = {
      ...lastPlayback,
      playing: false,
      positionSec: Math.max(0, ev.positionSec ?? lastPlayback.positionSec),
      updatedAtMs: Date.now(),
    };
  }

  if (!config.enabled) return;
  if (!ipcReady && !wsReady) {
    void connectIpc().then((found) => {
      if (!found && sealedToken && !wsReady && !wsConnecting) void connectGateway();
    });
  }
  scheduleSync();
}

export async function refreshDiscordPresence(): Promise<DiscordStatus> {
  if (config.enabled && !ipcReady) {
    const found = await connectIpc();
    if (!found && sealedToken && !wsReady && !wsConnecting) {
      await connectGateway();
    }
  }
  await applyPresenceNow();
  notifyStatus();
  return getDiscordStatus();
}

async function fetchDiscordProfile(token: string): Promise<StoredDiscordData["account"] | null> {
  try {
    const res = await fetch(`${DISCORD_API_BASE}/users/@me`, {
      headers: { Authorization: token },
    });
    if (!res.ok) return null;
    const u = (await res.json()) as {
      id?: string;
      username?: string;
      global_name?: string;
      avatar?: string | null;
    };
    return {
      id: u.id,
      username: u.username,
      displayName: u.global_name || u.username,
      avatarUrl: buildAvatarUrl(u),
    };
  } catch {
    return null;
  }
}

export function connectDiscordAccount(): Promise<DiscordStatus> {
  if (loginWindow && !loginWindow.isDestroyed()) {
    loginWindow.focus();
    return Promise.resolve(getDiscordStatus());
  }

  return new Promise((resolve) => {
    const parent = windowGetter?.() ?? null;
    const win = new BrowserWindow({
      width: 480,
      height: 680,
      parent: parent ?? undefined,
      modal: false,
      title: "Sign in to Discord",
      autoHideMenuBar: true,
      webPreferences: {
        partition: DISCORD_PARTITION,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    loginWindow = win;
    let settled = false;
    let pollTimer: NodeJS.Timeout | null = null;

    const cleanup = (): void => {
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      if (loginWindow === win) loginWindow = null;
    };

    const finish = (): void => {
      if (settled) return;
      settled = true;
      cleanup();
      if (!win.isDestroyed()) win.close();
      notifyStatus();
      resolve(getDiscordStatus());
    };

    const extractScript = `
      (function () {
        try {
          var t = window.localStorage && window.localStorage.getItem('token');
          if (t) {
            t = t.replace(/^["']|["']$/g, '');
            if (t.length > 20 && !t.startsWith('mfa.expired')) return t;
          }
        } catch (e) {}
        try {
          var chunk = window.webpackChunkdiscord_app;
          if (chunk && chunk.push) {
            var tokenVal = null;
            chunk.push([[Math.random()], {}, function (req) {
              for (var k in req.c) {
                var m = req.c[k] && req.c[k].exports;
                if (m && m.default && typeof m.default.getToken === 'function') {
                  var cand = m.default.getToken();
                  if (cand && typeof cand === 'string' && cand.length > 20) {
                    tokenVal = cand;
                    break;
                  }
                }
              }
            }]);
            if (tokenVal) return tokenVal;
          }
        } catch (e) {}
        return null;
      })();
    `;

    let inFlightCapture = false;
    const tryCaptureToken = async (): Promise<void> => {
      if (settled || inFlightCapture || win.isDestroyed()) return;
      const url = win.webContents.getURL();
      if (!url.includes("discord.com/channels") && !url.includes("discord.com/app") && !url.includes("discord.com/library")) {
        return;
      }
      inFlightCapture = true;
      try {
        const extracted = (await win.webContents.executeJavaScript(extractScript, true)) as string | null;
        const rawToken = (extracted ?? "").trim().replace(/^["']|["']$/g, "");
        if (rawToken.length < 24 || rawToken.startsWith("mfa.expired")) return;
        const profile = await fetchDiscordProfile(rawToken);
        if (!profile) return;
        sealedToken = sealSecret(rawToken);
        accountInfo = profile;
        gwUser = { ...profile };
        discordAuthFailStreak = 0;
        lastError = null;
        saveStoredData();
        if (config.enabled && !ipcReady) {
          void connectGateway();
        }
        finish();
      } catch {
        /* page still loading */
      } finally {
        inFlightCapture = false;
      }
    };

    pollTimer = setInterval(() => {
      void tryCaptureToken();
    }, 1200);

    win.webContents.on("did-navigate-in-page", () => {
      void tryCaptureToken();
    });
    win.webContents.on("did-finish-load", () => {
      void tryCaptureToken();
    });
    win.on("closed", () => {
      if (!settled) {
        settled = true;
        cleanup();
        notifyStatus();
        resolve(getDiscordStatus());
      }
    });

    void win.loadURL("https://discord.com/login").catch(() => {
      lastError = "Failed to open Discord sign-in";
      finish();
    });
  });
}

export function disconnectDiscordAccount(): DiscordStatus {
  sealedToken = "";
  accountInfo = undefined;
  gwUser = null;
  discordAuthFailStreak = 0;
  lastError = null;
  assetCache.clear();
  disconnectGateway(true);
  try {
    void session.fromPartition(DISCORD_PARTITION).clearStorageData().catch(() => undefined);
  } catch {
    /* ignore */
  }
  saveStoredData();
  notifyStatus();
  return getDiscordStatus();
}

export function resetDiscordData(): void {
  sealedToken = "";
  accountInfo = undefined;
  gwUser = null;
  discordAuthFailStreak = 0;
  lastError = null;
  config = { ...DEFAULT_DISCORD_CONFIG };
  assetCache.clear();
  lastPlayback = { track: null, playing: false, positionSec: 0, updatedAtMs: Date.now() };
  disconnectIpc(true);
  disconnectGateway(true);
  try {
    void session.fromPartition(DISCORD_PARTITION).clearStorageData().catch(() => undefined);
  } catch {
    /* ignore */
  }
  try {
    if (typeof writeDataSync === "function") writeDataSync(STORE_NAME, {});
    else void writeData(STORE_NAME, {}).catch(() => undefined);
  } catch {
    void writeData(STORE_NAME, {}).catch(() => undefined);
  }
  notifyStatus();
}

export function shutdownDiscord(): void {
  if (syncTimer) {
    clearTimeout(syncTimer);
    syncTimer = null;
  }
  if (loginWindow && !loginWindow.isDestroyed()) {
    loginWindow.close();
  }
  disconnectIpc(true);
  disconnectGateway(true);
}
