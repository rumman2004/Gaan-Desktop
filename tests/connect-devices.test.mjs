import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import React, { act } from "react";

const bundled = build({
  entryPoints: [fileURLToPath(new URL("../src/services/playbackSync/connectDevices.ts", import.meta.url))],
  bundle: true, platform: "node", format: "esm", write: false, logLevel: "silent",
}).then((result) => import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`));

const component = build({
  stdin: {
    contents: `export { DeviceSwitchButton } from "./src/components/DeviceSwitchButton";
      export { PlayerBar } from "./src/components/PlayerBar";
      export { useConnectDevices } from "./src/services/playbackSync/useConnectDevices";
      export { usePlayback } from "./src/stores/playback";
      export { usePlayer } from "./src/stores/player";
      export { useSession } from "./src/lib/session";`,
    resolveDir: fileURLToPath(new URL("..", import.meta.url)), loader: "tsx",
  },
  bundle: true, platform: "node", format: "cjs", write: false, logLevel: "silent",
  external: ["react", "react/jsx-runtime", "react-dom", "lucide-react"],
}).then((result) => {
  const module = { exports: {} };
  new Function("require", "module", "exports", result.outputFiles[0].text)(createRequire(import.meta.url), module, module.exports);
  return module.exports;
});

const ids = {
  user: "10000000-0000-4000-8000-000000000001",
  local: "20000000-0000-4000-8000-000000000001",
  localInstance: "30000000-0000-4000-8000-000000000001",
  phone: "20000000-0000-4000-8000-000000000002",
  phoneInstance: "30000000-0000-4000-8000-000000000002",
  command: "40000000-0000-4000-8000-000000000001",
};

function state({ active = ids.local, activeInstance = active === ids.phone ? ids.phoneInstance : ids.localInstance, playing = true, seq = 4, serverMs = 1_800_000_000_000 } = {}) {
  return { userId: ids.user, activeDeviceId: active, activeInstanceId: activeInstance, ownerEpoch: 2, seq,
    transportEpoch: "50000000-0000-4000-8000-000000000001", topic: `playback:${ids.user}:50000000-0000-4000-8000-000000000001`,
    leaseUntilMs: null, blockedUntilMs: null, track: null, queueRevision: 0, queueLength: 0, queuePreview: [], index: 0,
    positionMs: 0, anchorMs: serverMs, playing, volume: 0.8, muted: false, shuffle: false, repeat: "off", playbackRate: 1,
    autoplayCount: 0, playingFrom: null, serverMs };
}

function source({ active = ids.local, onlinePhone = true, phase = "connected", transfer = async () => ({ command: null }) } = {}) {
  let current = { phase, deviceId: ids.local, instanceId: ids.localInstance, state: state({ active }), hasLease: active === ids.local,
    error: null, devices: [
      { deviceId: ids.local, instanceId: ids.localInstance, name: "Windows PC", type: "desktop", platform: "win32", appVersion: "1.1.2", lastSeenMs: 1_800_000_000_000, online: true, active: active === ids.local, volume: 0.8, muted: false },
      { deviceId: ids.phone, instanceId: ids.phoneInstance, name: "Pixel 8", type: "mobile", platform: "android", appVersion: "1.1.2", lastSeenMs: 1_800_000_000_000, online: onlinePhone, active: active === ids.phone, volume: 0.8, muted: false },
    ] };
  const stateListeners = new Set(); const receiptListeners = new Set();
  return {
    getState: () => current,
    subscribe(listener) { stateListeners.add(listener); return () => stateListeners.delete(listener); },
    onReceipt(listener) { receiptListeners.add(listener); return () => receiptListeners.delete(listener); },
    transfer,
    retry: async () => { current = { ...current, phase: "connected", error: null }; stateListeners.forEach((listener) => listener()); },
    emitReceipt(receipt) { receiptListeners.forEach((listener) => listener(receipt)); },
    set(next) { current = { ...current, ...next }; stateListeners.forEach((listener) => listener()); },
  };
}

function pendingTransfer() {
  return { state: state({ active: ids.phone, seq: 5 }), devices: [], commands: [], serverMs: 1_800_000_000_000,
    command: { commandId: ids.command, action: "transfer", type: "transfer", sourceDeviceId: ids.local,
      targetDeviceId: ids.phone, targetInstanceId: ids.phoneInstance, ownerEpoch: 3, seq: 5, status: "pending",
      errorCode: null, createdMs: 1, acknowledgedMs: null } };
}

function manualClock() {
  let now = 0; let id = 0;
  const timers = new Map();
  return {
    now: () => now,
    schedule(fn, delay) { timers.set(++id, { fn, at: now + delay }); return id; },
    cancel(timer) { timers.delete(timer); },
    advance(ms) {
      now += ms;
      for (const [key, timer] of [...timers]) if (timer.at <= now) { timers.delete(key); timer.fn(); }
    },
    timers,
  };
}

async function withDom(run) {
  const keys = ["window", "document", "Node", "ResizeObserver", "requestAnimationFrame", "cancelAnimationFrame", "IS_REACT_ACT_ENVIRONMENT"];
  const originals = keys.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost", pretendToBeVisual: true });
  Object.assign(globalThis, {
    window: dom.window, document: dom.window.document, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true,
    requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
    cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
    ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
  });
  dom.window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  const root = (await import("react-dom/client")).createRoot(document.getElementById("root"));
  try { await run(root); }
  finally {
    await act(async () => root.unmount());
    dom.window.close();
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
}

test("device list puts this device first, filters stale/offline devices and marks remote playback", async () => {
  const { connectDeviceList } = await bundled;
  const playback = source({ active: ids.phone, onlinePhone: true }).getState();
  const devices = connectDeviceList(playback, 1_800_000_000_000);
  assert.deepEqual(devices.map((device) => device.name), ["Windows PC", "Pixel 8"]);
  assert.equal(devices[0].local, true); assert.equal(devices[0].selectable, true);
  assert.equal(devices[1].active, true); assert.equal(devices[1].status, "Playing");
  const another = { ...playback.devices[1], deviceId: "20000000-0000-4000-8000-000000000003", name: "Another laptop", active: false };
  assert.deepEqual(connectDeviceList({ ...playback, devices: [another, ...playback.devices].reverse() }, 1_800_000_000_000)
    .map((device) => device.name), ["Windows PC", "Pixel 8", "Another laptop"]);
  assert.equal(connectDeviceList(source({ onlinePhone: false }).getState(), 1_800_000_000_000).length, 1);
  const staleOwner = source({ active: ids.phone, onlinePhone: false }).getState();
  const staleList = connectDeviceList(staleOwner, 1_800_000_000_000);
  assert.deepEqual(staleList.map((device) => device.deviceId), [ids.local], "offline ownership does not exempt a remote row from filtering");
  assert.equal(staleList.some((device) => device.active), false);
  assert.equal(connectDeviceList(source({ onlinePhone: true }).getState(), 1_800_000_020_001).length, 1, "20-second stale rows are hidden");
});

test("offline and expired owners cannot remain active or selectable, including this device", async () => {
  const { connectDeviceList, ConnectDevicesController } = await bundled;
  for (const active of [ids.local, ids.phone]) {
    for (const expired of [false, true]) {
      let transfers = 0;
      const backend = source({ active, transfer: async () => { transfers += 1; return pendingTransfer(); } });
      backend.set({ devices: backend.getState().devices.map((device) => device.deviceId !== active ? device :
        { ...device, online: expired, lastSeenMs: expired ? 1_799_999_980_000 : device.lastSeenMs }) });
      const devices = connectDeviceList(backend.getState(), 1_800_000_000_000);
      const owner = devices.find((device) => device.deviceId === active);
      assert.equal(devices.some((device) => device.active), false);
      assert.equal(owner?.selectable ?? false, false);
      assert.equal(owner?.status ?? "Offline", "Offline");
      assert.equal(!!owner, active === ids.local, "only the local offline row is retained");
      const controller = new ConnectDevicesController(backend, manualClock());
      assert.equal(controller.getSnapshot().activeDevice, null);
      assert.equal(controller.getSnapshot().playingElsewhere, false);
      await controller.select(active);
      assert.equal(transfers, 0);
      assert.equal(controller.getSnapshot().selection.phase, "error");
    }
  }
});

test("useConnectDevices clears offline owner state on presence updates and freshness expiry", async () => {
  const { useConnectDevices } = await component;
  const { ConnectDevicesController } = await bundled;
  const backend = source({ active: ids.phone });
  const clock = manualClock(); const controller = new ConnectDevicesController(backend, clock);
  let current;
  function Probe() { current = useConnectDevices(controller); return null; }
  await withDom(async (root) => {
    await act(async () => root.render(React.createElement(Probe)));
    assert.equal(current.activeDevice.deviceId, ids.phone);
    assert.equal(current.playingElsewhere, true);
    await act(async () => backend.set({ devices: backend.getState().devices.map((device) =>
      device.deviceId === ids.phone ? { ...device, online: false } : device) }));
    assert.deepEqual(current.devices.map((device) => device.deviceId), [ids.local]);
    assert.equal(current.activeDevice, null); assert.equal(current.playingElsewhere, false);
    await act(async () => backend.set({ devices: backend.getState().devices.map((device) => ({ ...device, online: true })) }));
    assert.equal(current.playingElsewhere, true);
    await act(async () => clock.advance(20001));
    assert.equal(current.activeDevice, null); assert.equal(current.playingElsewhere, false);
    assert.equal(current.devices.some((device) => device.active), false);
  });
  assert.equal(clock.timers.size, 0, "hook unmount removes the freshness subscription");
});

test("player bar and open picker remove Playing on and active highlights when the owner goes offline", async () => {
  const { PlayerBar, usePlayback, useSession } = await component;
  const originalPlayback = usePlayback.getState(); const originalSession = useSession.getState();
  const backend = source({ active: ids.phone });
  try {
    usePlayback.setState(backend.getState()); useSession.setState({ mode: "account" });
    await withDom(async (root) => {
      await act(async () => root.render(React.createElement(PlayerBar)));
      await act(async () => document.querySelector("[aria-label='Connect to a device']").click());
      assert.equal(document.querySelector("[title='Playing on Pixel 8']")?.textContent.trim(), "Playing on Pixel 8");
      assert.match(document.querySelector(".connect-device-row.is-active")?.getAttribute("aria-label"), /Pixel 8, Listening remotely/);
      assert.equal(document.querySelector(".device-switch-button").classList.contains("is-remote"), true);
      await act(async () => usePlayback.setState({ devices: backend.getState().devices.map((device) =>
        device.deviceId === ids.phone ? { ...device, online: false } : device) }));
      assert.equal(document.querySelector("[title='Playing on Pixel 8']"), null);
      assert.equal(document.body.textContent.includes("Playing on Pixel 8"), false);
      assert.equal(document.querySelector("button[aria-label*='Pixel 8']"), null);
      assert.equal(document.querySelector(".connect-device-row.is-active, .connect-device-row[aria-current='true']"), null);
      assert.equal(document.querySelector(".device-switch-button").classList.contains("is-remote"), false);
      assert.equal(document.querySelector(".connect-online-dot"), null);
      assert.match(document.body.textContent, /No other devices found/);
    });
  } finally { usePlayback.setState(originalPlayback, true); useSession.setState(originalSession, true); }
});

test("transfer success waits for the applied receipt and leaves ownership authoritative", async () => {
  const { ConnectDevicesController } = await bundled;
  const backend = source({ transfer: async () => pendingTransfer() });
  const controller = new ConnectDevicesController(backend, manualClock());
  const off = controller.subscribe(() => {});
  await controller.select(ids.phone);
  assert.equal(controller.getSnapshot().selection.phase, "connecting");
  backend.emitReceipt({ ...pendingTransfer().command, status: "applied", acknowledgedMs: 2 });
  assert.equal(controller.getSnapshot().selection.phase, "success");
  assert.equal(controller.getSnapshot().activeDevice.deviceId, ids.local,
    "display remains server-driven until the service state update arrives");
  off();
});

test("transfer failure and timeout stay inline and do not invent an active device", async () => {
  const { ConnectDevicesController } = await bundled;
  const failureBackend = source({ transfer: async () => ({ ...pendingTransfer(), command: { ...pendingTransfer().command, status: "failed", errorCode: "PLAYBACK_DEVICE_OFFLINE" } }) });
  const failure = new ConnectDevicesController(failureBackend, manualClock());
  const offFailure = failure.subscribe(() => {});
  await failure.select(ids.phone);
  assert.equal(failure.getSnapshot().selection.phase, "error"); assert.match(failure.getSnapshot().selection.error, /no longer online/);
  offFailure();
  let resolveTransfer;
  const timeoutBackend = source({ transfer: () => new Promise((resolve) => { resolveTransfer = resolve; }) });
  const timers = []; const timeout = new ConnectDevicesController(timeoutBackend, { now: () => 0, schedule: (fn, delay) => { timers.push({ fn, delay }); return fn; }, cancel: () => {} }, 1000);
  const offTimeout = timeout.subscribe(() => {});
  const request = timeout.select(ids.phone); timers.find((timer) => timer.delay === 1000).fn();
  resolveTransfer(pendingTransfer()); await request;
  assert.equal(timeout.getSnapshot().selection.phase, "error"); assert.match(timeout.getSnapshot().selection.error, /respond in time/);
  offTimeout();
});

test("live list updates and the freshness timer remove stale targets without transport calls", async () => {
  const { ConnectDevicesController } = await bundled;
  let transfers = 0;
  const backend = source({ transfer: async () => { transfers += 1; return pendingTransfer(); } });
  const clock = manualClock(); const controller = new ConnectDevicesController(backend, clock);
  const off = controller.subscribe(() => {});
  assert.equal(controller.getSnapshot().otherOnline, 1);
  clock.advance(20001);
  assert.equal(controller.getSnapshot().otherOnline, 0);
  await controller.select(ids.phone);
  assert.equal(transfers, 0, "a stale device is never passed to transfer");
  backend.set({ devices: backend.getState().devices.map((device) => ({ ...device, lastSeenMs: 1_800_000_020_001 })),
    state: { ...backend.getState().state, serverMs: 1_800_000_020_001 } });
  assert.equal(controller.getSnapshot().otherOnline, 1);
  off(); assert.equal(clock.timers.size, 0, "unmount clears freshness timers");
});

test("early acknowledgements succeed but a third-device takeover clears stale success", async () => {
  const { ConnectDevicesController } = await bundled;
  const backend = source({ transfer: async () => {
    backend.emitReceipt({ ...pendingTransfer().command, status: "applied", acknowledgedMs: 2 });
    return pendingTransfer();
  } });
  const controller = new ConnectDevicesController(backend, manualClock()); const off = controller.subscribe(() => {});
  await controller.select(ids.phone);
  assert.equal(controller.getSnapshot().selection.phase, "success");
  backend.set({ state: { ...backend.getState().state, ownerEpoch: 4, seq: 6, activeDeviceId: ids.local } });
  assert.equal(controller.getSnapshot().selection, null);
  assert.equal(controller.getSnapshot().activeDevice.deviceId, ids.local);
  off();
});

test("RPC rejection and timed-out pending receipts do not show successful transfer", async () => {
  const { ConnectDevicesController } = await bundled;
  const backend = source({ transfer: async () => { throw new Error("PLAYBACK_TRACK_UNAVAILABLE"); } });
  const clock = manualClock(); const controller = new ConnectDevicesController(backend, clock, 1000);
  const off = controller.subscribe(() => {});
  await controller.select(ids.phone);
  assert.match(controller.getSnapshot().selection.error, /not available/);
  backend.transfer = async () => pendingTransfer();
  await controller.select(ids.phone);
  clock.advance(1000);
  assert.match(controller.getSnapshot().selection.error, /respond in time/);
  backend.emitReceipt({ ...pendingTransfer().command, status: "applied", acknowledgedMs: 2 });
  assert.equal(controller.getSnapshot().selection.phase, "error", "late receipts cannot rewrite a timed-out result");
  off();
});

test("picker shows the own computer once, hides the active remote owner from targets and transfers devices", async () => {
  const { DeviceSwitchButton } = await component;
  const { ConnectDevicesController } = await bundled;
  const backend = source({ transfer: async () => pendingTransfer() });
  const controller = new ConnectDevicesController(backend);
  await withDom(async (root) => {
    await act(async () => root.render(React.createElement(DeviceSwitchButton, { controller })));
    await act(async () => document.querySelector("[aria-label='Connect to a device']").click());
    assert.equal(document.body.textContent.includes("Pixel 8"), true);
    assert.equal(document.body.textContent.includes("Windows PC"), true);
    assert.equal(document.querySelectorAll("button[aria-label*='Pixel 8']").length, 1, "the active owner appears only in the featured row");
    assert.match(document.body.textContent, /Current device/);
    assert.match(document.body.textContent, /Select another device/);
    assert.match(document.body.textContent, /Audio output/);
    await act(async () => document.querySelector("button[aria-label*='Pixel 8']").click());
    assert.equal(controller.getSnapshot().selection.phase, "connecting");
    await act(async () => backend.emitReceipt({ ...pendingTransfer().command, status: "applied", acknowledgedMs: 2 }));
    assert.equal(controller.getSnapshot().selection.phase, "success");
    assert.match(document.body.textContent, /Connected/);
    await act(async () => window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    assert.equal(document.querySelector("[role='dialog']"), null);
    assert.equal(document.activeElement.getAttribute("aria-label"), "Connect to a device");
  });
  const emptyBackend = source({ onlinePhone: false }); const emptyController = new ConnectDevicesController(emptyBackend);
  await withDom(async (root) => {
    await act(async () => root.render(React.createElement(DeviceSwitchButton, { controller: emptyController })));
    await act(async () => document.querySelector("[aria-label='Connect to a device']").click());
    assert.match(document.body.textContent, /No other devices found/);
    assert.match(document.body.textContent, /Current device/);
    assert.match(document.body.textContent, /Windows PC/);
  });
});

test("signed-out picker still shows the local desktop and a sign-in prompt", async () => {
  const { DeviceSwitchButton } = await component;
  const { ConnectDevicesController } = await bundled;
  const backend = source({ phase: "signed-out" });
  backend.set({ deviceId: null, instanceId: null, devices: [], state: null });
  const controller = new ConnectDevicesController(backend);
  await withDom(async (root) => {
    await act(async () => root.render(React.createElement(DeviceSwitchButton, { controller })));
    await act(async () => document.querySelector("[aria-label='Connect to a device']").click());
    assert.match(document.body.textContent, /Current device/);
    assert.match(document.body.textContent, /Windows PC|Linux PC|Mac|This computer/);
    assert.match(document.body.textContent, /Sign in to connect your other devices/);
    assert.equal(document.querySelectorAll(".connect-device-row.is-active").length, 0,
      "an idle local computer is shown without inventing playback ownership");
  });
});
