import { randomUUID } from "node:crypto";
import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import { version as appVersion } from "../package.json";
import * as auth from "./supabase";
import * as persist from "./persist";
import type { PlaybackAction, PlaybackEvent, PlaybackQueuePage, PlaybackResponse } from "../src/services/playbackSync/types";
import { assertQueuePage, assertResponse, validReceipt, validState } from "../src/services/playbackSync/validation";
import { playbackError } from "../src/services/playbackSync/service";

interface DeviceRecord { deviceId: string; name?: string }

const INSTALL_STORE = "playback-device";
const heartbeatMs = 5000;
const defaultName = (): string => process.platform === "win32" ? "Windows PC" : process.platform === "darwin" ? "Mac" : "Linux PC";

let device: DeviceRecord | null = null;
let instanceId = randomUUID();
let channel: RealtimeChannel | null = null;
let subscribedTopic: string | null = null;
let heartbeatTimer: ReturnType<typeof setTimeout> | null = null;
let heartbeatTask: Promise<void> | null = null;
let startTask: Promise<void> | null = null;
let generation = 0;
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

function rpc(action: Exclude<PlaybackAction, "queue">, payload: Record<string, unknown>, requestId: string): Promise<PlaybackResponse>;
function rpc(action: PlaybackAction, payload: Record<string, unknown>, requestId: string): Promise<PlaybackResponse | PlaybackQueuePage>;
async function rpc(action: PlaybackAction, payload: Record<string, unknown>, requestId: string): Promise<PlaybackResponse | PlaybackQueuePage> {
  if (!client) throw new Error("PLAYBACK_SESSION_EXPIRED");
  const { data, error } = await client.rpc("playback_request", {
    p_device_id: device?.deviceId,
    p_instance_id: instanceId,
    p_action: action,
    p_payload: payload,
    p_request_id: requestId,
  }).abortSignal(AbortSignal.timeout(10_000));
  if (error) throw new Error(error.message, { cause: error });
  return action === "queue" ? assertQueuePage(data) : assertResponse(data);
}

async function subscribe(topic: string): Promise<void> {
  if (!client || !topic) return;
  if (channel && subscribedTopic === topic) return;
  const run = generation;
  if (channel) {
    const previous = channel;
    channel = null;
    subscribedTopic = null;
    await client.removeChannel(previous);
  }
  if (run !== generation || !client) return;
  const next = client.channel(topic, { config: { private: true } });
  channel = next;
  next.on("broadcast", { event: "state" }, (message) => {
    if (run !== generation || channel !== next) return;
    if (validState(message.payload)) emit({ event: "state", payload: message.payload });
  });
  next.on("broadcast", { event: "command" }, (message) => {
    if (run !== generation || channel !== next) return;
    if (validReceipt(message.payload)) emit({ event: "command", payload: message.payload });
  });
  await new Promise<void>((resolve, reject) => {
    next.subscribe((status) => {
      if (run !== generation || channel !== next) { resolve(); return; }
      if (status === "SUBSCRIBED") {
        retryDelay = 1000;
        emit({ event: "connection", payload: { phase: "connected", error: null } });
        resolve();
      } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
        subscribedTopic = null;
        emit({ event: "connection", payload: { phase: "reconnecting", error: `PLAYBACK_${status}` } });
        reject(new Error(`PLAYBACK_${status}`));
      }
    });
  });
  if (run === generation && channel === next) subscribedTopic = topic;
}

function registerDevice(): Promise<PlaybackResponse> {
  return rpc("register", {
    name: device?.name ?? defaultName(), type: "desktop", platform: process.platform, appVersion,
  }, randomUUID());
}

function scheduleHeartbeat(delay: number): void {
  if (heartbeatTimer) clearTimeout(heartbeatTimer);
  heartbeatTimer = setTimeout(() => { heartbeatTimer = null; void heartbeatOnce(); }, delay);
}

function heartbeatOnce(): Promise<void> {
  if (heartbeatTask) return heartbeatTask;
  if (!client || !device) return Promise.resolve();
  if (heartbeatTimer) clearTimeout(heartbeatTimer);
  heartbeatTimer = null;
  const run = generation;
  const task = (async () => {
    let delay = heartbeatMs;
    try {
      let result: PlaybackResponse;
      try { result = await rpc("heartbeat", {}, randomUUID()); }
      catch (error) {
        if (playbackError(error) !== "PLAYBACK_DEVICE_REQUIRED" || run !== generation) throw error;
        result = await registerDevice();
      }
      if (run !== generation || !client) return;
      const self = result.devices.find((entry) => entry.deviceId === device?.deviceId && entry.instanceId === instanceId);
      if (!self?.online) result = await registerDevice();
      if (run !== generation || !client) return;
      await subscribe(result.state.topic);
      if (run !== generation || !client) return;
      emit({ event: "state", payload: result.state });
      for (const command of result.commands) emit({ event: "command", payload: command });
      retryDelay = 1000;
    } catch (error) {
      if (run !== generation || !client) return;
      console.warn("[GAAN] playback heartbeat failed:", error instanceof Error ? error.message : error);
      emit({ event: "connection", payload: { phase: "reconnecting", error: playbackError(error) } });
      delay = retryDelay + Math.floor(Math.random() * retryDelay * 0.2);
      retryDelay = Math.min(retryDelay * 2, 30000);
    } finally {
      if (run === generation && client) scheduleHeartbeat(delay);
    }
  })().finally(() => { if (heartbeatTask === task) heartbeatTask = null; });
  heartbeatTask = task;
  return task;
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

export function start(): Promise<void> {
  if (startTask) return startTask;
  const run = generation;
  const task = (async () => {
    if (auth.sessionInfo().mode !== "account" || !auth.authenticatedUserId()) return;
    client = auth.getClient();
    if (!client) return;
    device ??= savedDevice();
    const result = await registerDevice();
    if (run !== generation || !client) return;
    await subscribe(result.state.topic);
    if (run !== generation || !client) return;
    emit({ event: "state", payload: result.state });
    for (const command of result.commands) emit({ event: "command", payload: command });
    retryDelay = 1000;
    scheduleHeartbeat(heartbeatMs);
  })().catch((error) => {
    if (run === generation && client) scheduleHeartbeat(retryDelay);
    throw error;
  }).finally(() => { if (startTask === task) startTask = null; });
  startTask = task;
  return task;
}

export async function stop(): Promise<void> {
  generation += 1;
  if (heartbeatTimer) clearTimeout(heartbeatTimer);
  heartbeatTimer = null;
  heartbeatTask = startTask = null;
  const previousClient = client;
  const previousChannel = channel;
  channel = null;
  subscribedTopic = null;
  client = null;
  instanceId = randomUUID();
  if (previousChannel && previousClient) await previousClient.removeChannel(previousChannel);
}

export async function request(action: PlaybackAction, payload: Record<string, unknown>, requestId: string): Promise<PlaybackResponse | PlaybackQueuePage> {
  return rpc(action, payload, requestId);
}

export async function disconnect(): Promise<void> {
  if (!client || !device) return stop();
  try { await rpc("disconnect", {}, randomUUID()); } finally { await stop(); }
}

export function heartbeatNow(): void { void heartbeatOnce(); }
