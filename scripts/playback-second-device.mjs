import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { createClient } from "@supabase/supabase-js";

const commonVariables = ["GAAN_SUPABASE_URL", "GAAN_SUPABASE_KEY"];
const projectRef = "hbzwisaftgjkcnnknhou";
const accountVariables = ["PLAYBACK_TEST_EMAIL", "PLAYBACK_TEST_PASSWORD", "PLAYBACK_TEST_TRACKS_JSON"];
const fullVariables = ["PLAYBACK_TEST_OTHER_EMAIL", "PLAYBACK_TEST_OTHER_PASSWORD",
  "PLAYBACK_TEST_EXPIRED_ACCESS_TOKEN", "PLAYBACK_TEST_EXPIRED_REFRESH_TOKEN"];
const durable = new Set(["register", "rename", "claim", "transfer", "command", "disconnect", "remove", "remove_others"]);
const receiptKeys = ["commandId", "action", "type", "sourceDeviceId", "targetDeviceId", "targetInstanceId",
  "ownerEpoch", "seq", "status", "errorCode", "createdMs", "acknowledgedMs"].sort();
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function tokenClaims(token) {
  try {
    const parts = token.split(".");
    assert.equal(parts.length, 3);
    const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    assert.ok(uuid.test(claims.sub) && uuid.test(claims.session_id) && Number.isFinite(claims.exp));
    return claims;
  } catch {
    throw new Error("Expected a Supabase user JWT with sub, session_id and exp claims.");
  }
}

export function readConfig(env, args = []) {
  const allowed = new Set(["--full", "--desktop", "--check-config"]);
  if (args.some((arg) => !allowed.has(arg)) || (args.includes("--full") && args.includes("--desktop"))) {
    throw new Error("Usage: npm run playback:simulate -- [--full | --desktop] [--check-config]");
  }
  const mode = args.includes("--full") ? "full" : args.includes("--desktop") ? "desktop" : "smoke";
  const required = [...commonVariables, ...(mode === "smoke" ? ["PLAYBACK_TEST_ACCESS_TOKEN"] : accountVariables),
    ...(mode === "full" ? fullVariables : []), ...(mode === "desktop" ? ["PLAYBACK_TEST_DESKTOP_DEVICE_ID"] : [])];
  const missing = required.filter((key) => !env[key]?.trim());
  if (missing.length) throw new Error(`Missing environment variables for ${mode}: ${missing.join(", ")}. See LIVE_TEST_RUNBOOK.md. No network requests made.`);
  const url = new URL(env.GAAN_SUPABASE_URL);
  if (url.protocol !== "https:") throw new Error("GAAN_SUPABASE_URL must use HTTPS.");
  if (url.hostname !== `${projectRef}.supabase.co`) throw new Error(`GAAN_SUPABASE_URL must target project ${projectRef}.`);
  if (env.GAAN_SUPABASE_KEY.startsWith("sb_secret_")) throw new Error("GAAN_SUPABASE_KEY must be a public anon/publishable key.");
  const tracks = mode === "smoke" ? [] : parseTracks(env.PLAYBACK_TEST_TRACKS_JSON);
  if (mode === "full" && env.PLAYBACK_TEST_EMAIL.toLowerCase() === env.PLAYBACK_TEST_OTHER_EMAIL.toLowerCase()) {
    throw new Error("PLAYBACK_TEST_OTHER_EMAIL must identify a different account B, not a second session of account A.");
  }
  if (mode === "full" && tokenClaims(env.PLAYBACK_TEST_EXPIRED_ACCESS_TOKEN).exp * 1000 >= Date.now()) {
    throw new Error("PLAYBACK_TEST_EXPIRED_ACCESS_TOKEN must already be expired; its paired refresh token must remain valid.");
  }
  if (mode === "desktop" && !uuid.test(env.PLAYBACK_TEST_DESKTOP_DEVICE_ID)) throw new Error("PLAYBACK_TEST_DESKTOP_DEVICE_ID must be a UUID.");
  return { mode, checkOnly: args.includes("--check-config"), url: url.origin, key: env.GAAN_SUPABASE_KEY,
    email: env.PLAYBACK_TEST_EMAIL, password: env.PLAYBACK_TEST_PASSWORD,
    otherEmail: env.PLAYBACK_TEST_OTHER_EMAIL, otherPassword: env.PLAYBACK_TEST_OTHER_PASSWORD,
    accessToken: env.PLAYBACK_TEST_ACCESS_TOKEN, expiredAccessToken: env.PLAYBACK_TEST_EXPIRED_ACCESS_TOKEN,
    expiredRefreshToken: env.PLAYBACK_TEST_EXPIRED_REFRESH_TOKEN, desktopId: env.PLAYBACK_TEST_DESKTOP_DEVICE_ID, tracks };
}

function parseTracks(raw) {
  let tracks;
  try { tracks = JSON.parse(raw); } catch { throw new Error("PLAYBACK_TEST_TRACKS_JSON must be a JSON array of at least four real catalogue tracks."); }
  const keys = new Set(["id", "title", "artist", "duration", "thumb", "artistId", "album", "albumId", "artistImage", "explicit", "episode"]);
  if (!Array.isArray(tracks) || tracks.length < 4 || tracks.length > 100 || tracks.some((track) =>
    !track || typeof track !== "object" || Object.keys(track).some((key) => !keys.has(key)) ||
    !/^[A-Za-z0-9_-]{11}$/.test(track.id) || typeof track.title !== "string" || !track.title ||
    typeof track.artist !== "string" || !Number.isFinite(track.duration) || track.duration < 0 || track.duration > 86400 ||
    typeof track.thumb !== "string" || (track.thumb !== "" && !/^https:\/\/[^/\s]+/.test(track.thumb))) ||
    new Set(tracks.map((track) => track.id)).size !== tracks.length) {
    throw new Error("PLAYBACK_TEST_TRACKS_JSON needs 4-100 distinct catalogue tracks with id, title, artist, duration (seconds), thumb; no paths or stream URLs.");
  }
  return tracks;
}

export function assertReceipt(receipt) {
  assert.ok(receipt && typeof receipt === "object", "Missing command receipt");
  assert.deepEqual(Object.keys(receipt).sort(), receiptKeys, "Receipt contract changed or contains a payload");
  assert.ok(uuid.test(receipt.commandId) && uuid.test(receipt.sourceDeviceId));
  assert.ok(receipt.targetDeviceId === null || uuid.test(receipt.targetDeviceId));
  assert.ok(receipt.targetInstanceId === null || uuid.test(receipt.targetInstanceId));
  assert.ok(Number.isSafeInteger(receipt.seq) && receipt.seq >= 0 && Number.isSafeInteger(receipt.ownerEpoch) && receipt.ownerEpoch >= 0);
  assert.ok(["pending", "applied", "failed", "superseded"].includes(receipt.status));
  assert.ok(typeof receipt.action === "string" && typeof receipt.type === "string");
  assert.ok(receipt.errorCode === null || typeof receipt.errorCode === "string");
  assert.ok(Number.isFinite(receipt.createdMs) && (receipt.acknowledgedMs === null || Number.isFinite(receipt.acknowledgedMs)));
  return receipt;
}

export class BroadcastInbox {
  events = [];
  waiters = new Set();
  error = null;
  push(event, payload) {
    try {
      if (event === "command") assertReceipt(payload);
      const message = { event, payload, index: this.events.length };
      this.events.push(message);
      for (const waiter of [...this.waiters]) if (waiter.predicate(message)) waiter.resolve(message);
    } catch (error) { this.fail(error); }
  }
  fail(error) {
    this.error = error;
    for (const waiter of [...this.waiters]) waiter.reject(error);
  }
  wait(predicate, timeoutMs = 15000) {
    if (this.error) return Promise.reject(this.error);
    const existing = this.events.find(predicate);
    if (existing) return Promise.resolve(existing);
    return new Promise((resolveWait, rejectWait) => {
      const finish = (fn, value) => { clearTimeout(timer); this.waiters.delete(waiter); fn(value); };
      const waiter = { predicate, resolve: (value) => finish(resolveWait, value), reject: (error) => finish(rejectWait, error) };
      const timer = setTimeout(() => waiter.reject(new Error("Realtime delivery timed out (not proof of authorization denial)")), timeoutMs);
      this.waiters.add(waiter);
    });
  }
}

export async function withBackoff(operation, { wait = sleep, random = Math.random, attempts = 5, onRetry = () => {} } = {}) {
  for (let attempt = 0; ; attempt += 1) {
    try { return await operation(attempt); } catch (error) {
      if (attempt + 1 >= attempts) throw error;
      const base = Math.min(1000 * 2 ** attempt, 30000);
      const delay = base + Math.floor(random() * base * 0.2);
      onRetry(delay, error);
      await wait(delay);
    }
  }
}

class SubscriptionError extends Error {
  constructor(status, error) { super(`${status}: ${error?.message ?? "Realtime subscription failed"}`); this.status = status; }
}

export class Device {
  deviceId;
  instanceId;
  client;
  inbox = new BroadcastInbox();
  channels = [];
  timer = null;
  maintenance = Promise.resolve();
  maintenanceError = null;
  lastDurable = 0;
  registered = false;
  createdSession = false;
  networkBlocked = false;

  constructor(client, name, deviceId = randomUUID(), instanceId = randomUUID()) {
    this.client = client; this.name = name; this.deviceId = deviceId; this.instanceId = instanceId;
  }
  async call(action, payload = {}, requestId = randomUUID(), identity = this) {
    this.check();
    if (durable.has(action)) {
      await sleep(Math.max(0, 420 - (performance.now() - this.lastDurable)));
      this.lastDurable = performance.now();
    }
    const { data, error } = await this.client.rpc("playback_request", {
      p_device_id: identity.deviceId, p_instance_id: identity.instanceId,
      p_action: action, p_payload: payload, p_request_id: requestId,
    });
    if (error) throw new Error(error.message);
    assert.ok(data && typeof data === "object", "PLAYBACK_INVALID_RESPONSE");
    if (action === "queue") {
      assert.ok(Array.isArray(data.items) && Number.isSafeInteger(data.queueRevision), "PLAYBACK_INVALID_QUEUE_PAGE");
    } else {
      assert.ok(data.state && Array.isArray(data.devices) && Array.isArray(data.commands), "PLAYBACK_INVALID_RESPONSE");
      for (const receipt of [...data.commands, ...(data.command ? [data.command] : [])]) assertReceipt(receipt);
    }
    return data;
  }
  async register() {
    const result = await this.call("register", { name: this.name, type: "desktop", platform: process.platform, appVersion: "live-verification" });
    this.registered = true;
    return result;
  }
  async restore(session) {
    const { data, error } = await this.client.auth.setSession({ access_token: session.access_token, refresh_token: session.refresh_token });
    if (error) throw new Error(error.message);
    assert.ok(data.session, "Session restoration returned no session");
    this.session = data.session;
    this.claims = tokenClaims(data.session.access_token);
    return this.register();
  }
  async listen(topic) {
    const channel = this.client.channel(topic, { config: { private: true } });
    const inbox = new BroadcastInbox();
    const entry = { channel, inbox, closing: false };
    this.channels.push(entry);
    for (const event of ["state", "command"]) channel.on("broadcast", { event }, (message) => inbox.push(event, message.payload));
    await new Promise((resolveJoin, rejectJoin) => {
      let joined = false;
      const timer = setTimeout(() => rejectJoin(new SubscriptionError("TIMED_OUT")), 15000);
      channel.subscribe((status, error) => {
        if (entry.closing) return;
        if (status === "SUBSCRIBED") { joined = true; clearTimeout(timer); resolveJoin(); }
        else if (["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(status)) {
          const failure = new SubscriptionError(status, error);
          if (joined) inbox.fail(failure);
          else { clearTimeout(timer); rejectJoin(failure); }
        }
      });
    });
    this.inbox = inbox;
    return inbox;
  }
  async closeChannels() {
    const entries = this.channels.splice(0);
    for (const entry of entries) {
      entry.closing = true;
      const status = await this.client.removeChannel(entry.channel);
      if (status !== "ok") throw new Error(`Realtime channel cleanup failed: ${status}`);
    }
  }
  startMaintenance(epoch = null) {
    const tick = async () => {
      try {
        await this.call("heartbeat");
        if (epoch !== null) await this.call("lease", { epoch });
      } catch (error) { this.maintenanceError = error; return; }
      this.timer = setTimeout(() => { this.maintenance = tick(); }, 4000);
    };
    this.timer = setTimeout(() => { this.maintenance = tick(); }, 4000);
  }
  async stopMaintenance() {
    clearTimeout(this.timer); this.timer = null;
    await this.maintenance;
    clearTimeout(this.timer); this.timer = null;
    this.check();
  }
  check() { if (this.maintenanceError) throw this.maintenanceError; }
}

const snapshot = (queue, overrides = {}) => ({ queue, index: 0, positionMs: 0, playing: false,
  volume: 0.8, muted: false, shuffle: false, repeat: "off", playbackRate: 1,
  autoplayCount: 0, unshuffled: null, playingFrom: null, ...overrides });

export async function queueFor(device, state) {
  const queue = [];
  for (let offset = 0; offset < state.queueLength; offset += 200) {
    const page = await device.call("queue", { queueRevision: state.queueRevision, offset, limit: 200 });
    assert.equal(page.queueRevision, state.queueRevision);
    assert.equal(page.offset, offset);
    assert.equal(page.items.length, Math.min(200, state.queueLength - offset), "Truncated queue page");
    queue.push(...page.items);
  }
  return queue;
}

async function acknowledge(device, response) {
  const receipt = response.command;
  assertReceipt(receipt);
  assert.equal(receipt.targetDeviceId, device.deviceId);
  assert.equal(receipt.targetInstanceId, device.instanceId);
  await queueFor(device, response.state);
  const result = await device.call("ack", { commandId: receipt.commandId, epoch: receipt.ownerEpoch, seq: receipt.seq, status: "applied" });
  assert.equal(result.command.status, "applied");
  return result;
}

export async function verifyCommands(send, tracks, run) {
  const ids = (queue) => queue.map((track) => track.id);
  const check = (name, payload, assertion) => run(`command: ${name}`, async () => assertion(await send(payload)));
  await check("play_queue", { type: "play_queue", queue: tracks.slice(0, 3), index: 0, playingFrom: null }, (r) => {
    assert.equal(r.state.index, 0); assert.equal(r.state.playing, true); assert.deepEqual(ids(r.queue), ids(tracks.slice(0, 3)));
  });
  await check("play", { type: "play" }, (r) => assert.equal(r.state.playing, true));
  await check("pause", { type: "pause" }, (r) => assert.equal(r.state.playing, false));
  await check("resume", { type: "resume" }, (r) => assert.equal(r.state.playing, true));
  await check("seek", { type: "seek", positionMs: 9000 }, (r) => assert.equal(r.state.positionMs, 9000));
  await check("next", { type: "next" }, (r) => { assert.equal(r.state.index, 1); assert.equal(r.state.track.id, tracks[1].id); });
  await send({ type: "pause" });
  await send({ type: "seek", positionMs: 0 });
  await check("previous", { type: "previous" }, (r) => { assert.equal(r.state.index, 0); assert.equal(r.state.track.id, tracks[0].id); });
  await check("volume", { type: "volume", value: 0.4 }, (r) => { assert.equal(r.state.volume, 0.4); assert.equal(r.state.muted, false); });
  await check("volume_up", { type: "volume_up", step: 0.1 }, (r) => assert.ok(Math.abs(r.state.volume - 0.5) < 1e-9));
  await check("volume_down", { type: "volume_down", step: 0.2 }, (r) => assert.ok(Math.abs(r.state.volume - 0.3) < 1e-9));
  await check("mute", { type: "mute", value: true }, (r) => assert.equal(r.state.muted, true));
  await send({ type: "mute", value: false });
  await check("shuffle", { type: "shuffle", value: true }, (r) => {
    assert.equal(r.state.shuffle, true); assert.deepEqual(ids(r.queue).sort(), ids(tracks.slice(0, 3)).sort());
    assert.equal(r.state.track.id, tracks[0].id);
  });
  await send({ type: "shuffle", value: false });
  await check("repeat", { type: "repeat", value: "all" }, (r) => assert.equal(r.state.repeat, "all"));
  for (const value of ["one", "off"]) await send({ type: "repeat", value });
  await check("play_track", { type: "play_track", track: tracks[2] }, (r) => assert.equal(r.state.track.id, tracks[2].id));
  await send({ type: "play_queue", queue: tracks.slice(0, 3), index: 0 });
  await check("queue_add", { type: "queue_add", tracks: [tracks[3]], next: true }, (r) =>
    assert.deepEqual(ids(r.queue), [tracks[0].id, tracks[3].id, tracks[1].id, tracks[2].id]));
  await check("queue_move", { type: "queue_move", from: 1, to: 2 }, (r) =>
    assert.deepEqual(ids(r.queue), [tracks[0].id, tracks[1].id, tracks[3].id, tracks[2].id]));
  await check("queue_remove", { type: "queue_remove", index: 1 }, (r) =>
    assert.deepEqual(ids(r.queue), [tracks[0].id, tracks[3].id, tracks[2].id]));
  await check("queue_clear", { type: "queue_clear" }, (r) => assert.deepEqual(ids(r.queue), [tracks[0].id]));
}

function makeClient(config, deviceRef, accessToken) {
  return createClient(config.url, config.key, {
    auth: { persistSession: false, autoRefreshToken: !accessToken, detectSessionInUrl: false },
    global: {
      ...(accessToken ? { headers: { Authorization: `Bearer ${accessToken}` } } : {}),
      fetch: (input, init = {}) => {
        if (deviceRef.current?.networkBlocked) return Promise.reject(new Error("Injected transport outage"));
        const signal = init.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000);
        return fetch(input, { ...init, signal });
      },
    },
  });
}

async function signedInDevice(config, devices, name, { other = false, deviceId } = {}) {
  const ref = {};
  const client = makeClient(config, ref);
  const device = new Device(client, name, deviceId);
  ref.current = device;
  devices.push(device);
  const { data, error } = await client.auth.signInWithPassword({
    email: other ? config.otherEmail : config.email, password: other ? config.otherPassword : config.password,
  });
  if (error) throw new Error(error.message);
  assert.ok(data.session, "Password sign-in returned no session");
  device.createdSession = true;
  device.session = data.session;
  device.claims = tokenClaims(data.session.access_token);
  return device;
}

async function refresh(device) {
  const before = (await device.client.auth.getSession()).data.session;
  assert.ok(before);
  const { data, error } = await device.client.auth.refreshSession();
  if (error) throw new Error(error.message);
  assert.ok(data.session && data.session.refresh_token !== before.refresh_token, "Refresh token did not rotate");
  assert.equal(tokenClaims(data.session.access_token).session_id, tokenClaims(before.access_token).session_id);
  await device.client.realtime.setAuth(data.session.access_token);
  return data.session;
}

async function expectDeniedJoin(device, topic) {
  await assert.rejects(device.listen(topic), (error) => error instanceof SubscriptionError && error.status === "CHANNEL_ERROR" &&
    /permission|authoriz|forbidden|401|403/i.test(error.message), "Require explicit authorization denial, not a timeout");
}

async function assertAuthStillLive(device) {
  const { data, error } = await device.client.auth.getUser();
  if (error) throw new Error(error.message);
  assert.equal(data.user?.id, device.claims.sub);
  await refresh(device);
}

async function cleanup(devices, report, mode) {
  let failed = false;
  for (const device of [...devices].reverse()) {
    try {
      await device.stopMaintenance();
    } catch (error) { failed = true; report(`Cleanup maintenance failed for ${device.name}: ${error.message}`); }
    device.networkBlocked = false;
    device.maintenanceError = null;
    try {
      if (device.registered) await device.call(mode === "smoke" ? "disconnect" : "remove", mode === "smoke" ? {} : { deviceId: device.deviceId });
    } catch (error) {
      if (!/PLAYBACK_(DEVICE_REVOKED|SESSION_EXPIRED|INSTANCE_REPLACED)/.test(error.message)) {
        failed = true; report(`Cleanup registration failed for ${device.name}: ${error.message}`);
      }
    }
    try { await device.closeChannels(); } catch (error) { failed = true; report(error.message); }
    device.client.auth.stopAutoRefresh();
    if (device.createdSession) {
      const { error } = await device.client.auth.signOut({ scope: "local" });
      if (error) { failed = true; report(`Test-session cleanup failed: ${error.message}`); }
    }
  }
  return !failed;
}

async function smoke(config, devices, run) {
  const first = new Device(makeClient(config, {}, config.accessToken), "Playback simulation A");
  const second = new Device(makeClient(config, {}, config.accessToken), "Playback simulation B");
  devices.push(first, second);
  await run("legacy two-device smoke (RPC state only)", async () => {
    await first.register(); await second.register();
    const song = (id) => ({ id, title: `Simulation ${id}`, artist: "Test", duration: 180, thumb: "" });
    const claim = await first.call("claim", { snapshot: snapshot([song("sim00000001"), song("sim00000002")]) });
    await first.call("lease", { epoch: claim.state.ownerEpoch });
    const transfer = await first.call("transfer", { deviceId: second.deviceId });
    await first.call("stop_ack", { epoch: claim.state.ownerEpoch });
    await second.call("lease", { epoch: transfer.state.ownerEpoch });
    await acknowledge(second, transfer);
    const queued = await first.call("command", { type: "volume", value: 0.65 });
    const delivered = await second.call("get");
    assert.ok(delivered.commands.some((receipt) => receipt.commandId === queued.command.commandId));
    await acknowledge(second, queued);
  });
}

async function full(config, devices, run) {
  const a = await signedInDevice(config, devices, "QA account A device 1");
  let second = await signedInDevice(config, devices, "QA account A device 2");
  const b = await signedInDevice(config, devices, "QA account B outsider", { other: true });
  assert.equal(a.claims.sub, second.claims.sub);
  assert.notEqual(a.claims.session_id, second.claims.session_id, "Two independently signed-in A sessions are required");
  assert.notEqual(a.claims.sub, b.claims.sub, "Account B must have a different user ID");
  const registered = await a.register(); await second.register(); await b.register();
  await a.listen(registered.state.topic); await second.listen(registered.state.topic);
  await b.listen((await b.call("get")).state.topic);
  assert.ok(registered.state.activeDeviceId === null || [a.deviceId, second.deviceId].includes(registered.state.activeDeviceId),
    "Account A already has an unrelated active player; use an idle dedicated test account");
  let owner = a; let remote = second;
  const pauseMaintenance = async () => { for (const device of devices) await device.stopMaintenance(); };
  const maintain = (active, state) => {
    for (const device of devices) if (device.registered) device.startMaintenance(device === active ? state.ownerEpoch : null);
  };
  const claim = async (target, values = {}) => {
    await pauseMaintenance();
    const previous = (await target.call("get")).state;
    const response = await target.call("claim", { snapshot: snapshot(config.tracks.slice(0, 4), values) });
    if (response.state.blockedUntilMs > response.serverMs) {
      const old = devices.find((device) => device.deviceId === previous.activeDeviceId && device.instanceId === previous.activeInstanceId);
      assert.ok(old, "The test account must not have an unrelated active player");
      await old.call("stop_ack", { epoch: previous.ownerEpoch });
    }
    await target.call("lease", { epoch: response.state.ownerEpoch });
    await acknowledge(target, response);
    maintain(target, response.state);
    return response;
  };
  const send = async (payload) => {
    const state = (await remote.call("get")).state;
    if (["queue_move", "queue_remove", "queue_clear"].includes(payload.type)) payload = { ...payload, expectedSeq: state.seq };
    const response = await remote.call("command", payload);
    await owner.inbox.wait((event) => event.event === "command" && event.payload.commandId === response.command.commandId && event.payload.status === "pending");
    const queue = await queueFor(owner, response.state);
    await acknowledge(owner, response);
    await remote.inbox.wait((event) => event.event === "command" && event.payload.commandId === response.command.commandId && event.payload.status === "applied");
    return { ...response, queue };
  };
  await run("Realtime state, pending receipt and applied receipt delivery", async () => {
    const response = await claim(a, { playing: true });
    for (const device of [a, second]) {
      await device.inbox.wait((event) => event.event === "state" && event.payload.seq === response.state.seq);
      await device.inbox.wait((event) => event.event === "command" && event.payload.commandId === response.command.commandId && event.payload.status === "applied");
    }
  });
  await run("account B isolation: RPC identity, removal, transfer, tables and Realtime", async () => {
    await assert.rejects(b.call("get", {}, randomUUID(), a), /PLAYBACK_DEVICE_REQUIRED|PLAYBACK_SESSION_EXPIRED/);
    await assert.rejects(b.call("remove", { deviceId: a.deviceId }), /PLAYBACK_DEVICE_REQUIRED/);
    await assert.rejects(b.call("transfer", { deviceId: a.deviceId }), /PLAYBACK_DEVICE_OFFLINE/);
    const { data, error } = await b.client.from("playback_sessions").select("*");
    assert.ok(error || (Array.isArray(data) && data.length === 0), "Direct table access must not reveal account A");
    await expectDeniedJoin(b, registered.state.topic);
    assert.equal((await a.call("get")).state.activeDeviceId, a.deviceId);
  });
  await run("single owner: second claim fences the first and waits for stop acknowledgement", async () => {
    const previous = (await a.call("get")).state;
    await pauseMaintenance();
    const response = await second.call("claim", { snapshot: snapshot(config.tracks.slice(0, 4), { playing: true }) });
    await assert.rejects(a.call("lease", { epoch: previous.ownerEpoch }), /PLAYBACK_NOT_OWNER/);
    await assert.rejects(second.call("lease", { epoch: response.state.ownerEpoch }), /PLAYBACK_LEASE_BLOCKED/);
    await a.call("stop_ack", { epoch: previous.ownerEpoch });
    await second.call("lease", { epoch: response.state.ownerEpoch });
    await acknowledge(second, response); owner = second; remote = a; maintain(owner, response.state);
  });
  await run("simultaneous claims: maximum committed seq/ownerEpoch wins", async () => {
    await pauseMaintenance();
    const old = (await owner.call("get")).state;
    const responses = await Promise.all([a, second].map((device) => device.call("claim", { snapshot: snapshot(config.tracks.slice(0, 4), { playing: true }) })));
    const winner = responses.reduce((left, right) => left.state.seq > right.state.seq ? left : right);
    assert.notEqual(responses[0].state.seq, responses[1].state.seq);
    assert.notEqual(responses[0].state.ownerEpoch, responses[1].state.ownerEpoch);
    const current = (await a.call("get")).state;
    assert.equal(current.seq, winner.state.seq); assert.equal(current.ownerEpoch, winner.state.ownerEpoch);
    assert.equal(current.activeDeviceId, winner.state.activeDeviceId);
    await owner.call("stop_ack", { epoch: old.ownerEpoch });
    owner = current.activeDeviceId === a.deviceId ? a : second; remote = owner === a ? second : a;
    await assert.rejects(remote.call("lease", { epoch: current.ownerEpoch }), /PLAYBACK_NOT_OWNER/);
    await owner.call("lease", { epoch: current.ownerEpoch }); await acknowledge(owner, winner); maintain(owner, current);
  });
  await run("transfer preserves track, complete queue and paused position", async () => {
    await claim(owner, { positionMs: 25000 });
    await pauseMaintenance();
    const previous = (await owner.call("get")).state;
    const response = await remote.call("transfer", { deviceId: remote.deviceId });
    assert.equal(response.state.track.id, previous.track.id); assert.equal(response.state.positionMs, 25000);
    assert.deepEqual(await queueFor(remote, response.state), config.tracks.slice(0, 4));
    await owner.call("stop_ack", { epoch: previous.ownerEpoch });
    [owner, remote] = [remote, owner];
    await owner.call("lease", { epoch: response.state.ownerEpoch }); await acknowledge(owner, response); maintain(owner, response.state);
  });
  await verifyCommands(send, config.tracks, run);
  await run("duplicate commands and stale queue edits", async () => {
    await send({ type: "play_queue", queue: config.tracks.slice(0, 3), index: 0 });
    const state = (await remote.call("get")).state;
    await assert.rejects(remote.call("command", { type: "queue_remove", index: 1, expectedSeq: state.seq - 1 }), /PLAYBACK_STALE_STATE/);
    const id = randomUUID(); const payload = { type: "queue_add", tracks: [config.tracks[3]], next: true };
    const first = await remote.call("command", payload, id); await acknowledge(owner, first);
    const duplicate = await remote.call("command", payload, id);
    assert.equal(duplicate.command.status, "applied"); assert.equal(duplicate.state.seq, first.state.seq);
    assert.deepEqual(await queueFor(remote, duplicate.state), await queueFor(remote, first.state));
    await assert.rejects(remote.call("command", { type: "pause" }, id), /PLAYBACK_REQUEST_ID_REUSED/);
    await assert.rejects(remote.call("command", { type: "volume", value: 2 }), /PLAYBACK_INVALID_PAYLOAD/);
  });
  await run("command/transfer to an offline device", async () => {
    await pauseMaintenance(); await owner.call("disconnect");
    await assert.rejects(remote.call("command", { type: "pause" }), /PLAYBACK_NO_ACTIVE_DEVICE/);
    await assert.rejects(remote.call("transfer", { deviceId: owner.deviceId }), /PLAYBACK_DEVICE_OFFLINE/);
    await owner.register();
  });
  await run("cron expiry without client RPCs, presence beyond 20s and takeover", async () => {
    const active = await claim(owner, { playing: true });
    await pauseMaintenance(); await owner.call("heartbeat");
    const started = performance.now();
    await remote.inbox.wait((event) => event.event === "state" && event.payload.activeDeviceId === null && event.payload.ownerEpoch > active.state.ownerEpoch, 25000);
    await sleep(Math.max(0, 22000 - (performance.now() - started)));
    const expired = await remote.register();
    assert.equal(expired.state.playing, false); assert.equal(expired.state.activeDeviceId, null);
    assert.equal(expired.devices.find((device) => device.deviceId === owner.deviceId)?.online, false);
    [owner, remote] = [remote, owner];
    await remote.register(); await claim(owner);
  });
  await run("transport outage, exponential backoff, resubscription and missed-state resync", async () => {
    await pauseMaintenance();
    const state = (await owner.call("get")).state; owner.startMaintenance(state.ownerEpoch);
    await remote.closeChannels(); remote.networkBlocked = true;
    const missed = await owner.call("command", { type: "volume", value: 0.55 }); await acknowledge(owner, missed);
    const delays = [];
    const recovered = await withBackoff(async (attempt) => {
      if (attempt === 2) remote.networkBlocked = false;
      const result = await remote.call("get"); await remote.listen(result.state.topic); return result;
    }, { onRetry: (delay) => delays.push(delay) });
    assert.equal(delays.length, 2); assert.ok(delays[0] >= 1000 && delays[1] >= 2000);
    assert.ok(recovered.state.seq >= missed.state.seq); assert.equal(recovered.state.volume, 0.55);
    remote.startMaintenance();
    await send({ type: "volume", value: 0.45 });
  });
  await run("invalid and genuinely expired JWT rejection; refresh-token restoration", async () => {
    const expired = tokenClaims(config.expiredAccessToken);
    assert.equal(expired.sub, a.claims.sub, "Expired-token session must belong to account A");
    for (const token of ["invalid-playback-verification-token", config.expiredAccessToken]) {
      const response = await fetch(`${config.url}/rest/v1/rpc/playback_request`, {
        method: "POST", headers: { apikey: config.key, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ p_device_id: a.deviceId, p_instance_id: a.instanceId, p_action: "get", p_payload: {}, p_request_id: randomUUID() }),
        signal: AbortSignal.timeout(15000),
      });
      assert.equal(response.status, 401, "Invalid/expired JWT must be rejected by the real API");
      await response.body?.cancel();
    }
    const validSession = (await a.client.auth.getSession()).data.session;
    const recoveredRequest = await fetch(`${config.url}/rest/v1/rpc/playback_request`, {
      method: "POST", headers: { apikey: config.key, Authorization: `Bearer ${validSession.access_token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ p_device_id: a.deviceId, p_instance_id: a.instanceId, p_action: "get", p_payload: {}, p_request_id: randomUUID() }),
      signal: AbortSignal.timeout(15000),
    });
    assert.equal(recoveredRequest.status, 200, "Replacing the invalid credential must restore authenticated RPC access");
    assert.equal((await recoveredRequest.json()).state.userId, a.claims.sub);
    const recovered = new Device(makeClient(config, {}), "QA restored expired session"); devices.push(recovered);
    const restored = await recovered.restore({ access_token: config.expiredAccessToken, refresh_token: config.expiredRefreshToken });
    const session = (await recovered.client.auth.getSession()).data.session;
    assert.equal(tokenClaims(session.access_token).session_id, expired.session_id);
    assert.ok(tokenClaims(session.access_token).exp * 1000 > Date.now());
    await recovered.listen(restored.state.topic); recovered.startMaintenance();
  });
  await run("explicit token refresh during active playback and Realtime continuity", async () => {
    const before = (await owner.call("get")).state;
    await refresh(owner);
    const after = (await owner.call("get")).state;
    assert.equal(after.activeDeviceId, before.activeDeviceId); assert.equal(after.ownerEpoch, before.ownerEpoch);
    await send({ type: "pause" });
  });
  await run("remove revokes the target Auth session's playback registrations, not Auth", async () => {
    await pauseMaintenance();
    const target = owner === a ? second : a;
    const controller = target === a ? second : a;
    const oldTopic = (await controller.call("get")).state.topic;
    const sibling = new Device(target.client, "QA same-session sibling"); devices.push(sibling); await sibling.register();
    const removed = await controller.call("remove", { deviceId: target.deviceId });
    assert.notEqual(removed.state.topic, oldTopic);
    for (const device of [target, sibling]) {
      await assert.rejects(device.call("get"), /PLAYBACK_DEVICE_REVOKED/);
      await assert.rejects(device.register(), /PLAYBACK_DEVICE_REVOKED/);
      device.registered = false;
    }
    await assertAuthStillLive(target);
    await assert.rejects(target.call("get"), /PLAYBACK_DEVICE_REVOKED/);
    await controller.closeChannels(); await controller.listen(removed.state.topic);
    await expectDeniedJoin(target, removed.state.topic);
    const oldCursor = target.inbox.events.length;
    await controller.call("rename", { deviceId: controller.deviceId, name: controller.name });
    const fresh = (await controller.call("get")).state;
    await controller.inbox.wait((event) => event.event === "state" && event.payload.seq === fresh.seq);
    await sleep(1200);
    assert.equal(target.inbox.events.slice(oldCursor).some((event) => event.event === "state" && event.payload.seq > removed.state.seq), false);
    owner = controller;
    const replacement = await signedInDevice(config, devices, "QA account A replacement session", { deviceId: target.deviceId });
    await replacement.register(); await replacement.listen((await replacement.call("get")).state.topic); remote = replacement;
    if (target === second) second = replacement;
  });
  await run("remove_others keeps caller and account B; other playback sessions stay revoked after Auth refresh", async () => {
    const others = devices.filter((device) => device !== owner && device !== b && device.registered);
    const result = await owner.call("remove_others");
    for (const device of others) {
      await assert.rejects(device.call("get"), /PLAYBACK_DEVICE_REVOKED/);
      await assertAuthStillLive(device);
      await assert.rejects(device.register(), /PLAYBACK_DEVICE_REVOKED/);
      device.registered = false;
    }
    assert.ok(result.devices.every((device) => device.deviceId === owner.deviceId));
    await owner.call("get"); await b.call("get");
    await owner.closeChannels(); await owner.listen(result.state.topic);
  });
  await run("restart active device with saved session: new instance, paused/unowned, old instance fenced", async () => {
    remote = await signedInDevice(config, devices, "QA restart controller"); await remote.register();
    await owner.register();
    const before = (await owner.call("get")).state;
    if (before.blockedUntilMs > before.serverMs) await sleep(before.blockedUntilMs - before.serverMs + 200);
    await claim(owner, { playing: true }); await pauseMaintenance();
    const session = (await owner.client.auth.getSession()).data.session;
    const restarted = new Device(makeClient(config, {}), "QA restarted player", owner.deviceId); devices.push(restarted);
    const restored = await restarted.restore(session);
    assert.equal(restored.state.activeDeviceId, null); assert.equal(restored.state.playing, false);
    assert.equal(restored.state.queueLength, config.tracks.slice(0, 4).length);
    await assert.rejects(owner.call("get"), /PLAYBACK_INSTANCE_REPLACED/);
    owner.registered = false;
  });
}

async function desktop(config, devices, run) {
  const remote = await signedInDevice(config, devices, "QA desktop remote");
  const initial = await remote.register(); await remote.listen(initial.state.topic); remote.startMaintenance();
  const target = initial.devices.find((device) => device.deviceId === config.desktopId);
  assert.ok(target?.online, "The selected Electron device must be signed in and online");
  assert.equal(initial.state.activeDeviceId, config.desktopId, "Start playback explicitly in Electron before running --desktop");
  const send = async (payload) => {
    const state = (await remote.call("get")).state;
    assert.equal(state.activeDeviceId, config.desktopId, "Desktop ownership changed during verification");
    if (["queue_move", "queue_remove", "queue_clear"].includes(payload.type)) payload = { ...payload, expectedSeq: state.seq };
    const response = await remote.call("command", payload);
    const applied = await remote.inbox.wait((event) => event.event === "command" && event.payload.commandId === response.command.commandId && event.payload.status !== "pending", 20000);
    assert.equal(applied.payload.status, "applied", `Electron execution failed: ${applied.payload.errorCode}`);
    return { ...response, queue: await queueFor(remote, response.state) };
  };
  await verifyCommands(send, config.tracks, run);
  await send({ type: "pause" });
}

export function redact(message, env) {
  let result = String(message);
  for (const [key, value] of Object.entries(env)) {
    if (/(TOKEN|PASSWORD|KEY|EMAIL)/.test(key) && value) result = result.replaceAll(value, "[REDACTED]");
  }
  return result;
}

export async function main(args = process.argv.slice(2), env = process.env) {
  let config;
  try { config = readConfig(env, args); } catch (error) { console.error(redact(error.message, env)); return 2; }
  if (config.checkOnly) { console.log(`Configuration valid for ${config.mode}; no network requests made.`); return 0; }
  const devices = []; const results = [];
  const report = (message) => console.log(redact(message, env));
  const method = config.mode === "desktop" ? "live Electron + script (audio observation required)" : "live script (no audio engine)";
  const run = async (name, operation) => {
    try { await operation(); results.push({ name, status: "PASS" }); report(`PASS ${name}`); }
    catch (error) { results.push({ name, status: "FAIL" }); report(`FAIL ${name}: ${error.message}`); throw error; }
  };
  let passed = false;
  report(`Starting ${config.mode}: ${method}. Use dedicated, otherwise idle test accounts.`);
  try {
    if (config.mode === "full") await full(config, devices, run);
    else if (config.mode === "desktop") await desktop(config, devices, run);
    else await smoke(config, devices, run);
    passed = true;
  } catch (error) { report(`Verification stopped: ${error.message}. Subsequent scenarios are NOT RUN.`); }
  finally { if (!await cleanup(devices, report, config.mode)) passed = false; }
  report(`\n| Scenario | Result | Method |\n| --- | --- | --- |`);
  for (const result of results) report(`| ${result.name} | ${result.status} | ${method} |`);
  report("LIMITATION: remove/remove_others revoke playback registrations, not Supabase Auth sessions.");
  report("NOT VERIFIED by script: audible silence/overlap, OS audio controls, natural JWT expiry during playback, or actual Electron restart. Complete LIVE_TEST_RUNBOOK.md.");
  return passed ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) process.exitCode = await main();
