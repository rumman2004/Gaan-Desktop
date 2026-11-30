import { randomUUID } from "node:crypto";
import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import { version as appVersion } from "../package.json";
import * as auth from "./supabase";
import * as persist from "./persist";
import type { PlaybackAction, PlaybackEvent, PlaybackResponse } from "../src/services/playbackSync/types";
import { assertResponse, validReceipt, validState } from "../src/services/playbackSync/validation";

interface DeviceRecord { deviceId: string; name?: string }

const INSTALL_STORE = "playback-device";
const heartbeatMs = 5000;
const defaultName = (): string => process.platform === "win32" ? "Windows PC" : process.platform === "darwin" ? "Mac" : "Linux PC";

let device: DeviceRecord | null = null;
let instanceId = randomUUID();
let channel: RealtimeChannel | null = null;
let subscribedTopic: string | null = null;
let heartbeat: ReturnType<typeof setInterval> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let retryDelay = 1000;
let client: SupabaseClient | null = null;
const listeners = new Set<(event: PlaybackEvent) => void>();
let sendToRenderer: ((event: PlaybackEvent) => void) | null = null;

function savedDevice(): DeviceRecord {
  const saved = persist.readData(INSTALL_STORE) as Partial<DeviceRecord> | null;
  if (saved?.deviceId && /^[0-9a-f-]{36}$/i.test(saved.deviceId)) return { deviceId: saved.deviceId, name: saved.name };
  const next = { deviceId: randomUUID(), name: defaultName() };
  persist.writeDataSync(INSTALL_STORE, next);
  return next;
}

function emit(event: PlaybackEvent): void {
  for (const listener of listeners) listener(event);
  sendToRenderer?.(event);
}

async function rpc(action: PlaybackAction, payload: Record<string, unknown>, requestId: string): Promise<PlaybackResponse> {
  if (!client) throw new Error("PLAYBACK_SESSION_EXPIRED");
  const { data, error } = await client.rpc("playback_request", {
    p_device_id: device?.deviceId,
    p_instance_id: instanceId,
    p_action: action,
    p_payload: payload,
    p_request_id: requestId,
  });
  if (error) throw new Error(error.message);
  return assertResponse(data);
}

async function subscribe(topic: string): Promise<void> {
  if (!client || !topic) return;
  if (channel && subscribedTopic === topic) return;
  if (channel) {
    await client.removeChannel(channel);
    channel = null;
    subscribedTopic = null;
  }
  channel = client.channel(topic, { config: { private: true } });
  channel.on("broadcast", { event: "state" }, (message) => {
    if (validState(message.payload)) emit({ event: "state", payload: message.payload });
  });
  channel.on("broadcast", { event: "command" }, (message) => {
    if (validReceipt(message.payload)) emit({ event: "command", payload: message.payload });
  });
  await new Promise<void>((resolve, reject) => {
    channel?.subscribe((status) => {
      if (status === "SUBSCRIBED") {
        retryDelay = 1000;
        emit({ event: "connection", payload: { phase: "connected", error: null } });
        resolve();
      } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
        emit({ event: "connection", payload: { phase: "reconnecting", error: `PLAYBACK_${status}` } });
        reject(new Error(`PLAYBACK_${status}`));
      }
    });
  });
  subscribedTopic = topic;
}

async function heartbeatOnce(): Promise<void> {
  if (!client || !device) return;
  try {
    const result = await rpc("heartbeat", {}, randomUUID());
    await subscribe(result.state.topic);
    emit({ event: "state", payload: result.state });
    for (const command of result.commands) emit({ event: "command", payload: command });
    retryDelay = 1000;
  } catch (error) {
    console.warn("[GAAN] playback heartbeat failed:", error instanceof Error ? error.message : error);
    emit({ event: "connection", payload: { phase: "reconnecting", error: error instanceof Error ? error.message : "PLAYBACK_CONNECTION_FAILED" } });
    if (retryTimer) clearTimeout(retryTimer);
    const delay = retryDelay + Math.floor(Math.random() * retryDelay * 0.2);
    retryDelay = Math.min(retryDelay * 2, 30000);
    retryTimer = setTimeout(() => { retryTimer = null; void heartbeatOnce(); }, delay);
  }
}

export function bindRenderer(sender: (event: PlaybackEvent) => void): void { sendToRenderer = sender; }

export function onEvent(listener: (event: PlaybackEvent) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function identity(): { deviceId: string; instanceId: string } {
  device ??= savedDevice();
  return { deviceId: device.deviceId, instanceId };
}

export async function start(): Promise<void> {
  if (auth.sessionInfo().mode !== "account" || !auth.authenticatedUserId()) return;
  client = auth.getClient();
  if (!client) return;
  device ??= savedDevice();
  const result = await rpc("register", {
    name: device.name ?? defaultName(), type: "desktop", platform: process.platform, appVersion,
  }, randomUUID());
  await subscribe(result.state.topic);
  emit({ event: "state", payload: result.state });
  for (const command of result.commands) emit({ event: "command", payload: command });
  if (heartbeat) clearInterval(heartbeat);
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  heartbeat = setInterval(() => void heartbeatOnce(), heartbeatMs);
}

export async function stop(): Promise<void> {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  if (heartbeat) clearInterval(heartbeat);
  heartbeat = null;
  if (channel && client) await client.removeChannel(channel);
  channel = null;
  subscribedTopic = null;
  client = null;
  instanceId = randomUUID();
}

export async function request(action: PlaybackAction, payload: Record<string, unknown>, requestId: string): Promise<PlaybackResponse> {
  return rpc(action, payload, requestId);
}

export async function disconnect(): Promise<void> {
  if (!client || !device) return stop();
  try { await rpc("disconnect", {}, randomUUID()); } finally { await stop(); }
}

export function heartbeatNow(): void { void heartbeatOnce(); }
