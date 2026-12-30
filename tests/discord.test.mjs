import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { transformSync } from "esbuild";

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL("..", import.meta.url));

function loadDiscordModule() {
  const source = fs.readFileSync(path.join(root, "electron", "discord.ts"), "utf8");
  const { code } = transformSync(source, { loader: "ts", format: "cjs" });
  const mod = { exports: {} };
  const electronStub = {
    BrowserWindow: class {},
    session: { fromPartition: () => ({ clearStorageData: async () => undefined }) },
    safeStorage: { isEncryptionAvailable: () => false },
  };
  const customRequire = (id) => {
    if (id === "electron") return electronStub;
    if (id === "./persist") return { readData: async (_k, fb) => fb, writeData: async () => undefined, writeDataSync: () => undefined };
    if (id === "./secrets") return { openSecret: (v) => v || "", sealSecret: (v) => v || "" };
    return require(id);
  };
  const fn = new Function("require", "module", "exports", code);
  fn(customRequire, mod, mod.exports);
  return mod.exports;
}

const d = loadDiscordModule();

test("encodeIpcFrame and decodeIpcFrames round-trip multiple frames and preserve partial tail", () => {
  const f1 = d.encodeIpcFrame(d.IPC_OP.HANDSHAKE, { v: 1, client_id: d.DISCORD_APP_ID });
  const f2 = d.encodeIpcFrame(d.IPC_OP.FRAME, { cmd: "SET_ACTIVITY", args: { pid: 42 } });
  const combined = Buffer.concat([f1, f2, f1.subarray(0, 10)]);
  const { frames, rest } = d.decodeIpcFrames(combined);
  assert.equal(frames.length, 2);
  assert.equal(frames[0].op, d.IPC_OP.HANDSHAKE);
  assert.equal(frames[0].data.client_id, d.DISCORD_APP_ID);
  assert.equal(frames[1].op, d.IPC_OP.FRAME);
  assert.equal(frames[1].data.cmd, "SET_ACTIVITY");
  assert.equal(rest.length, 10);
});

test("buildIpcActivityPayload uses Gaan branding, song art, timestamps, and buttons", () => {
  const track = {
    id: "dQw4w9WgXcQ",
    title: "Never Gonna Give You Up",
    artist: "Rick Astley",
    album: "Whenever You Need Somebody",
    thumb: "https://lh3.googleusercontent.com/cover.jpg",
    duration: 213,
  };
  const cfg = d.normalizeDiscordConfig();
  const payload = d.buildIpcActivityPayload(
    { track, playing: true, positionSec: 30, updatedAtMs: 1_700_000_030_000 },
    cfg,
  );
  assert.equal(payload.type, 2);
  assert.equal(payload.details, "Never Gonna Give You Up");
  assert.equal(payload.state, "Rick Astley");
  assert.equal(payload.assets.large_image, "https://lh3.googleusercontent.com/cover.jpg");
  assert.equal(payload.assets.small_image, d.GAAN_ICON_URL);
  assert.equal(payload.assets.small_text, "Gaan");
  assert.deepEqual(payload.buttons, [
    { label: "Listen on YouTube Music", url: "https://music.youtube.com/watch?v=dQw4w9WgXcQ" },
    { label: "Go to Gaan", url: "https://gaan.website" },
  ]);
  assert.deepEqual(payload.timestamps, { start: 1_700_000_000, end: 1_700_000_213 });
});

test("buildGatewayPresencePayload uses string application_id, resolved mp assets, and clears when paused & hidden", () => {
  const track = {
    id: "local:abc123",
    title: "My Local Track",
    artists: [{ id: "a1", name: "Indie Artist" }],
    thumb: "",
    durationSec: 180,
  };
  const assets = new Map([[d.GAAN_ICON_URL, "mp:external/abc/gaan.png"]]);
  const playingFrame = d.buildGatewayPresencePayload(
    { track, playing: true, positionSec: 10, updatedAtMs: 1_700_000_010_000 },
    d.normalizeDiscordConfig({ button2Enabled: true }),
    assets,
  );
  const act = playingFrame.d.activities[0];
  assert.equal(typeof act.application_id, "string");
  assert.equal(act.application_id, "1518210534070292541");
  assert.equal(act.name, "Gaan");
  assert.equal(act.type, 2);
  assert.equal(act.assets.large_image, "mp:external/abc/gaan.png");
  assert.deepEqual(act.buttons, ["Go to Gaan"]);
  assert.deepEqual(act.metadata.button_urls, ["https://gaan.website"]);

  const hiddenPause = d.buildGatewayPresencePayload(
    { track, playing: false, positionSec: 10, updatedAtMs: 1_700_000_010_000 },
    d.normalizeDiscordConfig({ showWhenPaused: false }),
    assets,
  );
  assert.deepEqual(hiddenPause.d.activities, []);
});

test("buildGatewayIdentifyPayload uses user capabilities and omits intents", () => {
  const identify = d.buildGatewayIdentifyPayload("test-user-token");
  assert.equal(identify.op, 2);
  assert.equal(identify.d.token, "test-user-token");
  assert.equal(identify.d.intents, undefined);
  assert.equal(identify.d.capabilities, 69680);
});

test("sanitizeHttpUrl rejects javascript and data URIs", () => {
  assert.equal(d.sanitizeHttpUrl("javascript:alert(1)"), "");
  assert.equal(d.sanitizeHttpUrl("data:image/png;base64,AAA"), "");
  assert.equal(d.sanitizeHttpUrl("https://gaan.website/logo.png"), "https://gaan.website/logo.png");
});
