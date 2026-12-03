import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import vm from "node:vm";
import { Clock, flushMicrotasks } from "./automix-harness.mjs";

const require = createRequire(import.meta.url);

const bundled = build({
  entryPoints: [fileURLToPath(new URL("../src/services/playbackSync/service.ts", import.meta.url))],
  bundle: true, platform: "node", format: "esm", write: false, logLevel: "silent",
}).then((result) => import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`));
const validation = build({
  entryPoints: [fileURLToPath(new URL("../src/services/playbackSync/validation.ts", import.meta.url))],
  bundle: true, platform: "node", format: "esm", write: false, logLevel: "silent",
}).then((result) => import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`));
const desktop = build({
  entryPoints: [fileURLToPath(new URL("../electron/playback.ts", import.meta.url))],
  bundle: true, platform: "node", format: "cjs", write: false, logLevel: "silent",
  external: ["./persist", "./supabase"],
}).then((result) => result.outputFiles[0].text);
const renderer = build({
  stdin: {
    contents: `export * from "./src/services/playbackSync/renderer";
      export { usePlayer } from "./src/stores/player";
      export { useUI } from "./src/stores/ui";
      export { withPlaybackInternal } from "./src/services/playbackSync/intent";`,
    resolveDir: fileURLToPath(new URL("..", import.meta.url)), loader: "ts",
  },
  bundle: true, platform: "node", format: "cjs", write: false, logLevel: "silent",
  external: ["../../lib/audio", "../../lib/bridge", "../lib/persist"],
}).then((result) => result.outputFiles[0].text);

const deviceId = "20000000-0000-4000-8000-00000000000a";
const instanceId = "30000000-0000-4000-8000-00000000000a";
const track = (n) => ({ id: `yt${String(n).padStart(9, "0")}`, title: `Song ${n}`, artist: "Artist", duration: 180, thumb: "" });
const command = {
  commandId: "40000000-0000-4000-8000-000000000001", action: "command", type: "queue_move",
  sourceDeviceId: "20000000-0000-4000-8000-00000000000b", targetDeviceId: deviceId, targetInstanceId: instanceId,
  ownerEpoch: 1, seq: 4, status: "pending", errorCode: null, createdMs: 1_800_000_000_000, acknowledgedMs: null,
};

function fake() {
  let now = 1_800_000_000_000;
  let state = {
    userId: "10000000-0000-4000-8000-00000000000a", activeDeviceId: deviceId, activeInstanceId: instanceId,
    ownerEpoch: 1, seq: 4, transportEpoch: "50000000-0000-4000-8000-000000000001",
    topic: "playback:10000000-0000-4000-8000-00000000000a:50000000-0000-4000-8000-000000000001",
    leaseUntilMs: null, blockedUntilMs: null, track: track(1), queueRevision: 8, queueLength: 2,
    queuePreview: [track(2)], index: 0, positionMs: 2000, anchorMs: now, playing: true, volume: 0.8, muted: false,
    shuffle: false, repeat: "off", playbackRate: 1, autoplayCount: 0, playingFrom: null, serverMs: now,
  };
  const pages = [[track(1), track(2)]];
  const calls = [];
  const acknowledgments = [];
  const listeners = new Set();
  const scheduled = new Map();
  let sequence = 0;
  let receipts = [];
  let staleNext = false;
  let blocked = false;
  const audio = {
    applied: [], silenceCount: 0, currentlyAudible: false, stop: null,
    snapshot: () => ({ queue: pages[0], index: 0, positionMs: 0, playing: false, volume: 0.8, muted: false, shuffle: false, repeat: "off", playbackRate: 1 }),
    applyState: async (next, audible, snapshot) => {
      audio.applied.push({ next, audible, snapshot });
      audio.currentlyAudible = audible && next.playing;
    },
    silence: async () => {
      audio.silenceCount += 1;
      if (audio.stop) await audio.stop();
      audio.currentlyAudible = false;
    }, publishSnapshot: () => audio.snapshot(),
  };
  const transport = {
    onEvent(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    async request(action, payload) {
      calls.push({ action, payload });
      if (action === "queue") return {
        queueRevision: state.queueRevision, offset: payload.offset, items: pages[0].slice(payload.offset, payload.offset + 200),
        unshuffled: null, unshuffledLength: 0, serverMs: now,
      };
      if (action === "lease") {
        if (blocked) throw new Error("PLAYBACK_LEASE_BLOCKED");
        state = { ...state, leaseUntilMs: now + 12000 };
      }
      if (action === "stop_ack") blocked = false;
      if (action === "ack") { acknowledgments.push(payload); receipts = []; }
      const responseState = staleNext && action === "get" ? { ...state, seq: state.seq - 1 } : state;
      staleNext = false;
      return {
        state: responseState, devices: [{ deviceId, instanceId, name: "PC", type: "desktop", platform: "win32", appVersion: "1.1.2", lastSeenMs: now, online: true, active: true, volume: 0.8, muted: false }],
        commands: receipts, ...(receipts[0] ? { command: receipts[0] } : {}), serverMs: now,
      };
    },
  };
  const clock = {
    now: () => now - 1_800_000_000_000,
    schedule(callback, delay) { const id = ++sequence; scheduled.set(id, { callback, delay }); return id; },
    cancel(id) { scheduled.delete(id); },
  };
  return {
    transport, audio, clock, calls, acknowledgments, scheduled, listeners,
    setReceipts(value) { receipts = value; },
    setStale() { staleNext = true; },
    setState(value) { state = value; },
    setBlocked(value) { blocked = value; },
    tick(milliseconds) {
      now += milliseconds;
      for (const [id, timer] of [...scheduled]) if (timer.delay <= milliseconds) { scheduled.delete(id); timer.callback(); }
    },
  };
}

async function loadDesktop(transport, time = null) {
  const server = {
    rpc: (_name, args) => ({ abortSignal: async () => ({
      data: await transport.request(args.p_action, args.p_payload, args.p_request_id), error: null,
    }) }),
    channel() {
      const channel = { on: () => channel, subscribe: (listener) => { listener("SUBSCRIBED"); return channel; } };
      return channel;
    },
    removeChannel: async () => undefined,
  };
  const stubs = {
    "./supabase": {
      sessionInfo: () => ({ mode: "account" }), authenticatedUserId: () => "10000000-0000-4000-8000-00000000000a",
      getClient: () => server,
    },
    "./persist": { readData: () => ({ deviceId, name: "PC" }) },
  };
  const module = { exports: {} };
  vm.runInNewContext(await desktop, {
    module, exports: module.exports, process, console, AbortSignal, Error,
    setTimeout: time ? time.setTimeout.bind(time) : setTimeout,
    clearTimeout: time ? time.clearTimeout.bind(time) : clearTimeout,
    setInterval: time ? time.setInterval.bind(time) : setInterval,
    clearInterval: time ? time.clearInterval.bind(time) : clearInterval,
    require: (name) => stubs[name] ?? require(name),
  });
  return { main: module.exports, server };
}

async function loadRenderer(transport) {
  const storage = { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} };
  const stubs = {
    "../../lib/audio": { silenceAudio: async () => {}, syncPlaybackAudio: async () => {} },
    "../../lib/bridge": { requireBridge: () => ({
      playbackRequest: transport.request, onPlaybackEvent: transport.onEvent,
      playbackIdentity: async () => ({ deviceId, instanceId }), platform: "win32", versions: { app: "1.3.0" },
    }) },
    "../lib/persist": { storage, coalescedStorage: storage },
  };
  const module = { exports: {} };
  vm.runInNewContext(await renderer, {
    module, exports: module.exports, process, performance, crypto, console: { warn() {} }, setTimeout, clearTimeout,
    require: (name) => stubs[name] ?? require(name),
  });
  return module.exports;
}

test("renderer coalesces rapid volume input and waits for the first claim before issuing another control", async () => {
  const h = fake();
  const original = h.transport.request;
  const initial = await original("get", {});
  h.setState({ ...initial.state, activeDeviceId: null, activeInstanceId: null, playing: false });
  const blocked = deferred();
  const entering = deferred();
  h.transport.request = async (action, payload) => {
    if (action === "claim") {
      entering.resolve();
      await blocked.promise;
      h.setState({ ...initial.state, volume: payload.snapshot.volume, playing: false });
    }
    if (action === "command" && payload.type === "volume") {
      const latest = await original("get", {});
      h.setState({ ...latest.state, volume: payload.value, seq: latest.state.seq + 1 });
    }
    return original(action, payload);
  };
  const app = await loadRenderer(h.transport);
  try {
    app.installPlayerRouting();
    await app.startPlaybackSync();
    app.usePlayer.getState().setVolume(0.2);
    await entering.promise;
    for (let i = 0; i < 60; i++) app.usePlayer.getState().setVolume((30 + i) / 100);
    blocked.resolve();
    await flushMicrotasks(20);
    assert.equal(h.calls.filter(({ action }) => action === "claim").length, 1);
    assert.equal(h.calls.filter(({ action }) => action === "command").length, 1, "only the latest queued slider value is sent");
    assert.equal(app.usePlayer.getState().volume, 0.89);
    assert.equal(app.useUI.getState().toasts.length, 0);
  } finally {
    blocked.resolve();
    await app.stopPlaybackSync();
  }
});

test("volume slider responds immediately and coalesces changes while a server update is pending", async () => {
  const h = fake();
  const original = h.transport.request;
  const blocked = deferred();
  const firstStarted = deferred();
  const sent = [];
  h.transport.request = async (action, payload) => {
    if (action === "command" && payload.type === "volume") {
      sent.push(payload.value);
      if (sent.length === 1) { firstStarted.resolve(); await blocked.promise; }
      const latest = await original("get", {});
      h.setState({ ...latest.state, volume: payload.value, seq: latest.state.seq + 1 });
    }
    return original(action, payload);
  };
  const app = await loadRenderer(h.transport);
  try {
    app.installPlayerRouting();
    await app.startPlaybackSync();
    app.usePlayer.getState().setVolume(0.4);
    assert.equal(app.usePlayer.getState().volume, 0.4, "the thumb and audio gain update without waiting for the network");
    await firstStarted.promise;
    for (let step = 50; step <= 90; step += 1) app.usePlayer.getState().setVolume(step / 100);
    assert.ok(Math.abs(app.usePlayer.getState().volume - 0.9) < 1e-9);
    blocked.resolve();
    await flushMicrotasks(30);
    assert.deepEqual(sent, [0.4, 0.9], "a drag during an in-flight request sends only its final value");
    assert.ok(Math.abs(app.usePlayer.getState().volume - 0.9) < 1e-9);
  } finally {
    blocked.resolve();
    await app.stopPlaybackSync();
  }
});

test("local audio keeps its element clock on sync updates but applies an explicit remote seek", async () => {
  const h = fake();
  const app = await loadRenderer(h.transport);
  try {
    app.installPlayerRouting();
    await app.startPlaybackSync();
    const player = app.usePlayer.getState();
    app.withPlaybackInternal(() => app.usePlayer.setState({
      queue: [track(1), track(2)], index: 0, playing: true, position: 60, duration: 180,
      buffering: false, seekNonce: 20, error: null,
    }));
    const baseline = app.usePlayer.getState().seekNonce;
    h.setState({ ...app.getPlaybackService().getState().state, positionMs: 7000, anchorMs: 1_800_000_000_000 });
    await app.getPlaybackService().request("get");
    assert.equal(app.usePlayer.getState().position, 60, "polling state must not overwrite the playing element's clock");
    assert.equal(app.usePlayer.getState().seekNonce, baseline, "polling must not hard-seek the active deck");

    const current = app.getPlaybackService().getState().state;
    const seq = current.seq + 1;
    h.setState({ ...current, seq, positionMs: 95000, anchorMs: 1_800_000_000_000 });
    h.setReceipts([{ ...command, type: "seek", targetDeviceId: deviceId, targetInstanceId: instanceId,
      ownerEpoch: current.ownerEpoch, seq, status: "pending" }]);
    await app.getPlaybackService().request("get");
    assert.ok(Math.abs(app.usePlayer.getState().position - 95) < 0.01);
    assert.equal(app.usePlayer.getState().seekNonce, baseline + 1, "an explicit seek command still seeks exactly once");
  } finally {
    await app.stopPlaybackSync();
  }
});

test("renderer shows one connection error and resumes controls after a successful refresh", async () => {
  const h = fake();
  const original = h.transport.request;
  let offline = false;
  h.transport.request = async (action, payload) => {
    if (offline) throw new TypeError("fetch failed");
    if (action === "command" && payload.type === "volume") {
      const latest = await original("get", {});
      h.setState({ ...latest.state, volume: payload.value, seq: latest.state.seq + 1 });
    }
    return original(action, payload);
  };
  const app = await loadRenderer(h.transport);
  try {
    app.installPlayerRouting();
    await app.startPlaybackSync();
    offline = true;
    for (let i = 0; i < 4; i++) {
      app.usePlayer.getState().setVolume(0.4 + i / 10);
      await flushMicrotasks(10);
    }
    assert.equal(app.useUI.getState().toasts.length, 1);
    assert.equal(app.useUI.getState().toasts[0].message, "CONNECTION FAILED");
    assert.equal(app.getPlaybackService().getState().hasLease, false);
    offline = false;
    await app.getPlaybackService().request("get");
    assert.equal(app.getPlaybackService().getState().error, null);
    app.usePlayer.getState().setVolume(0.7);
    await flushMicrotasks(20);
    assert.equal(app.usePlayer.getState().volume, 0.7);
  } finally {
    await app.stopPlaybackSync();
  }
});

test("heartbeat recovery re-registers an offline device without reclaiming playback", async () => {
  const h = fake();
  const time = new Clock();
  const original = h.transport.request;
  h.transport.request = async (action, payload) => {
    const response = await original(action, payload);
    return action === "heartbeat" ? { ...response, devices: response.devices.map((device) => ({ ...device, online: false })) } : response;
  };
  const { main } = await loadDesktop(h.transport, time);
  try {
    await main.start();
    await time.advance(5000);
    assert.equal(h.calls.filter(({ action }) => action === "register").length, 2, "heartbeat restores registry presence after cleanup marked it offline");
    assert.equal(h.calls.some(({ action }) => action === "claim" || action === "transfer"), false, "reconnecting never takes ownership automatically");
  } finally {
    await main.stop();
  }
});

test("heartbeat failures share one in-flight request and respect exponential retry delays", async () => {
  const h = fake();
  const time = new Clock();
  const original = h.transport.request;
  const blocked = deferred();
  let attempts = 0;
  h.transport.request = async (action, payload) => {
    if (action === "heartbeat") {
      attempts += 1;
      if (attempts === 1) await blocked.promise;
      throw new TypeError("fetch failed");
    }
    return original(action, payload);
  };
  const { main } = await loadDesktop(h.transport, time);
  try {
    await main.start();
    main.heartbeatNow(); main.heartbeatNow();
    await time.advance(6000);
    assert.equal(attempts, 1, "timer and wake-up pings share the pending request");
    blocked.resolve();
    await time.advance(1);
    await time.advance(25000);
    assert.ok(attempts <= 6, `backoff must not be bypassed by the regular heartbeat timer (got ${attempts})`);
    await main.stop();
    const before = attempts;
    await time.advance(60000);
    assert.equal(attempts, before, "stopping cancels retry timers");
  } finally {
    blocked.resolve();
    await main.stop();
  }
});

test("startup network failure retries registration when the device has not reached the server", async () => {
  const h = fake();
  const time = new Clock();
  const original = h.transport.request;
  let registered = false;
  let registers = 0;
  let runtimeInstance = instanceId;
  h.transport.request = async (action, payload) => {
    if (action === "register") {
      registers += 1;
      if (registers === 1) throw new TypeError("fetch failed");
      registered = true;
    }
    if (action === "heartbeat" && !registered) throw new Error("PLAYBACK_DEVICE_REQUIRED");
    const response = await original(action, payload);
    return { ...response, devices: response.devices.map((device) => ({ ...device, instanceId: runtimeInstance })) };
  };
  const { main } = await loadDesktop(h.transport, time);
  runtimeInstance = main.identity().instanceId;
  try {
    await assert.rejects(main.start(), /fetch failed/);
    await time.advance(1000);
    assert.equal(registered, true);
    assert.equal(registers, 2);
  } finally {
    await main.stop();
  }
});

test("a heartbeat finishing after sign-out cannot emit state or restart polling", async () => {
  const h = fake();
  const time = new Clock();
  const original = h.transport.request;
  const blocked = deferred();
  h.transport.request = async (action, payload) => {
    if (action === "heartbeat") await blocked.promise;
    return original(action, payload);
  };
  const { main } = await loadDesktop(h.transport, time);
  const events = [];
  main.onEvent((event) => events.push(event));
  try {
    await main.start();
    main.heartbeatNow();
    await main.stop();
    const before = events.length;
    blocked.resolve();
    await time.advance(10000);
    assert.equal(events.length, before);
    assert.equal(time.timers.size, 0);
  } finally {
    blocked.resolve();
    await main.stop();
  }
});

test("desktop playback loads the paged queue and starts audio through the main-process transport", async () => {
  const { PlaybackSyncService } = await bundled;
  const h = fake();
  const { main } = await loadDesktop(h.transport);
  const identity = main.identity();
  const initial = await h.transport.request("get", {});
  h.setState({ ...initial.state, activeInstanceId: identity.instanceId });
  const service = new PlaybackSyncService({ request: main.request, onEvent: main.onEvent }, h.audio, h.clock);
  try {
    await main.start();
    await service.start(identity.deviceId, identity.instanceId, "PC", "win32", "1.3.0");
    await service.command("play");
    assert.equal(service.getState().phase, "connected");
    assert.equal(service.getState().error, null);
    assert.equal(h.audio.currentlyAudible, true);
    assert.deepEqual(h.audio.applied.at(-1).snapshot.queue.map((item) => item.id), [track(1).id, track(2).id]);
    assert.equal(h.calls.filter((call) => call.action === "queue").length, 1, "the validated queue is cached for later commands");
  } finally {
    await service.stop();
    await main.stop();
  }
});

test("desktop playback validates queue pages separately from state responses", async () => {
  const h = fake();
  const { main, server } = await loadDesktop(h.transport);
  try {
    await main.start();
    const payload = { queueRevision: 8, offset: 0, limit: 200 };
    const page = await main.request("queue", payload, crypto.randomUUID());
    assert.equal(page.items.length, 2);
    server.rpc = () => ({ abortSignal: async () => ({ data: { ...page, items: [] }, error: null }) });
    assert.equal((await main.request("queue", payload, crypto.randomUUID())).items.length, 0);
    await assert.rejects(main.request("get", {}, crypto.randomUUID()), /PLAYBACK_INVALID_RESPONSE/);

    server.rpc = () => ({ abortSignal: async () => ({ data: { ...page, items: [{ ...track(1), duration: null }] }, error: null }) });
    await assert.rejects(main.request("queue", payload, crypto.randomUUID()), /PLAYBACK_INVALID_RESPONSE/);
    server.rpc = () => ({ abortSignal: async () => ({ data: null, error: { message: "PLAYBACK_QUEUE_CHANGED" } }) });
    await assert.rejects(main.request("queue", payload, crypto.randomUUID()), /PLAYBACK_QUEUE_CHANGED/);
  } finally {
    await main.stop();
  }
});

test("legacy unowned device flags normalize to false without accepting malformed owned responses", async () => {
  const { assertResponse } = await validation;
  const h = fake();
  const response = await h.transport.request("get", {});
  const legacy = {
    ...response,
    state: { ...response.state, activeDeviceId: null, activeInstanceId: null, playing: false },
    devices: response.devices.map((device) => ({ ...device, active: null })),
  };
  const normalized = assertResponse(legacy);
  assert.equal(normalized.devices[0].active, false);
  assert.equal(legacy.devices[0].active, null, "validation must not mutate the transport response");
  assert.throws(() => assertResponse({ ...legacy, state: response.state }), /PLAYBACK_INVALID_RESPONSE/);
  assert.throws(() => assertResponse({ ...legacy, devices: [{ ...legacy.devices[0], online: null }] }), /PLAYBACK_INVALID_RESPONSE/);
});

test("playback receipt validation rejects embedded command payloads", async () => {
  const { validReceipt } = await validation;
  assert.equal(validReceipt(command), true);
  assert.equal(validReceipt({ ...command, payload: { track: track(1) } }), false);
  assert.equal(validReceipt({ ...command, status: "accepted" }), false, "receipt statuses match the SQL contract");
});

test("command events reconcile the authoritative queue once and acknowledge the resulting state", async () => {
  const { PlaybackSyncService } = await bundled;
  const h = fake();
  const service = new PlaybackSyncService(h.transport, h.audio, h.clock);
  await service.start(deviceId, instanceId, "PC", "win32", "1.1.2");
  assert.deepEqual(h.audio.applied[0].snapshot.queue.map((item) => item.id), [track(1).id, track(2).id]);
  assert.equal(h.audio.applied[0].audible, true);
  assert.ok(h.calls.some((call) => call.action === "queue"), "the renderer resolves the authoritative paged queue");
  assert.equal(h.calls.some((call) => call.action === "execute"), false, "the receipt is never re-executed");

  h.setReceipts([command]);
  const observedReceipts = [];
  const offReceipt = service.onReceipt((receipt) => observedReceipts.push(receipt));
  for (const listener of h.listeners) listener({ event: "command", payload: command });
  await new Promise((resolve) => setTimeout(resolve, 0));
  for (const listener of h.listeners) listener({ event: "command", payload: command });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(h.acknowledgments.length, 1);
  assert.deepEqual(h.acknowledgments[0], {
    commandId: command.commandId, epoch: command.ownerEpoch, seq: command.seq, status: "applied",
  });
  assert.ok(observedReceipts.some((receipt) => receipt.commandId === command.commandId), "selection observers receive validated core receipts");
  offReceipt();
  await service.stop();
});

test("stale responses are ignored and a stalled lease fails closed", async () => {
  const { PlaybackSyncService } = await bundled;
  const h = fake();
  const service = new PlaybackSyncService(h.transport, h.audio, h.clock);
  await service.start(deviceId, instanceId, "PC", "win32", "1.1.2");
  const before = h.audio.applied.length;
  h.setStale();
  await service.request("get");
  assert.equal(h.audio.applied.length, before, "out-of-order snapshots do not reach the player");
  assert.equal(service.getState().hasLease, true);
  h.tick(11000);
  assert.equal(service.getState().hasLease, false);
  assert.ok(h.audio.silenceCount > 0);
  await service.stop();
});

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

test("lease renewal continues while applying audio is blocked", async () => {
  const { PlaybackSyncService } = await bundled;
  const h = fake();
  const service = new PlaybackSyncService(h.transport, h.audio, h.clock);
  const blocked = deferred();
  const entering = deferred();
  let applying;
  try {
    await service.start(deviceId, instanceId, "PC", "win32", "1.3.0");
    h.audio.applyState = async () => { entering.resolve(); await blocked.promise; };
    applying = service.request("get");
    await entering.promise;
    h.tick(4000);
    await flushMicrotasks(10);
    assert.equal(h.calls.filter(({ action }) => action === "lease").length, 2, "renewal bypasses the command/audio application queue");
    assert.equal(service.getState().hasLease, true);
  } finally {
    blocked.resolve();
    await applying;
    await service.stop();
  }
});

test("stop_ack waits until the audio adapter confirms silence", async () => {
  const { PlaybackSyncService } = await bundled;
  const h = fake();
  const service = new PlaybackSyncService(h.transport, h.audio, h.clock);
  await service.start(deviceId, instanceId, "PC", "win32", "1.1.2");
  const stop = deferred();
  h.audio.stop = () => stop.promise;
  h.setState({ ...service.getState().state, activeDeviceId: "20000000-0000-4000-8000-00000000000b", activeInstanceId: "30000000-0000-4000-8000-00000000000b", ownerEpoch: 2, leaseUntilMs: null });
  const transfer = { ...command, action: "transfer", type: "transfer", targetDeviceId: "20000000-0000-4000-8000-00000000000b", targetInstanceId: "30000000-0000-4000-8000-00000000000b", ownerEpoch: 2, status: "applied" };
  h.setReceipts([transfer]);
  const reported = [];
  service.onReceipt((receipt) => reported.push(receipt));

  const update = service.request("get");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(h.calls.some((call) => call.action === "stop_ack"), false);
  assert.equal(h.calls.some((call) => call.action === "ack"), false);
  assert.equal(reported.some((receipt) => receipt.action === "transfer"), false);
  stop.resolve();
  await update;
  assert.equal(h.calls.filter((call) => call.action === "stop_ack").length, 1);
  assert.ok(reported.some((receipt) => receipt.action === "transfer"));
  await service.stop();
});

test("stop timeout reports a failed receipt and never sends stop_ack", async () => {
  const { PlaybackSyncService } = await bundled;
  const h = fake();
  const service = new PlaybackSyncService(h.transport, h.audio, h.clock);
  await service.start(deviceId, instanceId, "PC", "win32", "1.1.2");
  h.audio.stop = () => new Promise(() => {});
  h.setState({ ...service.getState().state, activeDeviceId: "20000000-0000-4000-8000-00000000000b", activeInstanceId: "30000000-0000-4000-8000-00000000000b", ownerEpoch: 2, leaseUntilMs: null });
  h.setReceipts([command]);
  const received = [];
  service.onReceipt((receipt) => received.push(receipt));

  const update = service.request("get");
  await new Promise((resolve) => setImmediate(resolve));
  h.tick(1500);
  await assert.rejects(update, /PLAYBACK_AUDIO_TIMEOUT/);
  assert.equal(h.calls.some((call) => call.action === "stop_ack"), false);
  assert.equal(service.getState().hasLease, false);
  assert.ok(received.some((receipt) => receipt.status === "failed" && receipt.errorCode === "PLAYBACK_AUDIO_TIMEOUT"));
  await assert.rejects(service.stop(), /PLAYBACK_AUDIO_TIMEOUT/);
});

test("overlapping silence calls share one stop operation", async () => {
  const { PlaybackSyncService } = await bundled;
  const h = fake();
  const service = new PlaybackSyncService(h.transport, h.audio, h.clock);
  const stop = deferred();
  h.audio.stop = () => stop.promise;
  const first = service.silence();
  const second = service.silence();
  assert.strictEqual(first, second);
  assert.equal(h.audio.silenceCount, 1);
  stop.resolve();
  await Promise.all([first, second]);
  await service.stop();
});

test("a slow old-owner stop blocks the new lease until the old audio is silent", async () => {
  const { PlaybackSyncService } = await bundled;
  const h = fake();
  const targetDevice = "20000000-0000-4000-8000-00000000000b";
  const targetInstance = "30000000-0000-4000-8000-00000000000b";
  const oldOwner = new PlaybackSyncService(h.transport, h.audio, h.clock);
  const newAudio = { ...h.audio, applied: [], silenceCount: 0, currentlyAudible: false };
  newAudio.snapshot = () => h.audio.snapshot();
  newAudio.silence = async () => { newAudio.silenceCount += 1; newAudio.currentlyAudible = false; };
  newAudio.applyState = async (next, audible, snapshot) => {
    newAudio.applied.push({ next, audible, snapshot });
    newAudio.currentlyAudible = audible && next.playing;
  };
  newAudio.publishSnapshot = () => newAudio.snapshot();
  const newOwner = new PlaybackSyncService(h.transport, newAudio, h.clock);
  await oldOwner.start(deviceId, instanceId, "old", "win32", "1.1.2");
  await newOwner.start(targetDevice, targetInstance, "new", "win32", "1.1.2");

  const stop = deferred();
  h.audio.stop = () => stop.promise;
  h.setBlocked(true);
  h.setState({ ...oldOwner.getState().state, activeDeviceId: targetDevice, activeInstanceId: targetInstance, ownerEpoch: 2, leaseUntilMs: null });
  await newOwner.request("get");
  const oldUpdate = oldOwner.request("get");
  await new Promise((resolve) => setImmediate(resolve));
  await assert.rejects(newOwner.request("lease", { epoch: 2 }), /PLAYBACK_LEASE_BLOCKED/);
  assert.equal(oldOwner.getState().hasLease, false);
  assert.equal(h.audio.currentlyAudible, true, "the delayed engine stop has not completed yet");
  assert.equal(newAudio.currentlyAudible, false, "the server blocker prevents the target from playing");
  assert.ok([h.audio.currentlyAudible, newAudio.currentlyAudible].filter(Boolean).length <= 1);

  stop.resolve();
  await oldUpdate;
  await newOwner.request("lease", { epoch: 2 });
  assert.equal(h.audio.currentlyAudible, false);
  assert.equal(newAudio.currentlyAudible, true);
  assert.ok([h.audio.currentlyAudible, newAudio.currentlyAudible].filter(Boolean).length <= 1);
  await oldOwner.stop();
  await newOwner.stop();
});
