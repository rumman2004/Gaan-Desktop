import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const bundled = build({
  entryPoints: [fileURLToPath(new URL("../src/services/playbackSync/service.ts", import.meta.url))],
  bundle: true, platform: "node", format: "esm", write: false, logLevel: "silent",
}).then((result) => import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`));
const validation = build({
  entryPoints: [fileURLToPath(new URL("../src/services/playbackSync/validation.ts", import.meta.url))],
  bundle: true, platform: "node", format: "esm", write: false, logLevel: "silent",
}).then((result) => import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`));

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
  const transport = {
    onEvent(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    async request(action, payload) {
      calls.push({ action, payload });
      if (action === "queue") return {
        queueRevision: state.queueRevision, offset: payload.offset, items: pages[0].slice(payload.offset, payload.offset + 200),
        unshuffled: null, unshuffledLength: 0, serverMs: now,
      };
      if (action === "lease") state = { ...state, leaseUntilMs: now + 12000 };
      if (action === "ack") { acknowledgments.push(payload); receipts = []; }
      const responseState = staleNext && action === "get" ? { ...state, seq: state.seq - 1 } : state;
      staleNext = false;
      return {
        state: responseState, devices: [{ deviceId, instanceId, name: "PC", type: "desktop", platform: "win32", appVersion: "1.1.2", lastSeenMs: now, online: true, active: true, volume: 0.8, muted: false }],
        commands: receipts, ...(receipts[0] ? { command: receipts[0] } : {}), serverMs: now,
      };
    },
  };
  const audio = {
    applied: [], silenceCount: 0,
    snapshot: () => ({ queue: pages[0], index: 0, positionMs: 0, playing: false, volume: 0.8, muted: false, shuffle: false, repeat: "off", playbackRate: 1 }),
    applyState: async (next, audible, snapshot) => audio.applied.push({ next, audible, snapshot }),
    silence: () => { audio.silenceCount += 1; }, publishSnapshot: () => audio.snapshot(),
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
    tick(milliseconds) {
      now += milliseconds;
      for (const [id, timer] of [...scheduled]) if (timer.delay <= milliseconds) { scheduled.delete(id); timer.callback(); }
    },
  };
}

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
  service.stop();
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
  service.stop();
});
