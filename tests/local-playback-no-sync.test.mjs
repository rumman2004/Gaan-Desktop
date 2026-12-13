import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

const ROOT = path.resolve(import.meta.dirname, "..");

function walkFiles(dir, exts) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full, exts));
    else if (exts.some((ext) => entry.name.endsWith(ext))) out.push(full);
  }
  return out;
}

async function bundleTemp(entryRel, name) {
  const outfile = path.join(ROOT, ".test-build", `${name}.mjs`);
  await build({
    entryPoints: [path.join(ROOT, entryRel)],
    bundle: true,
    format: "esm",
    platform: "node",
    outfile,
  });
  return import(pathToFileURL(outfile).href);
}

test("no playback_* RPC calls, playbackSync modules, or multi-device playback IPC channels remain in Desktop source", () => {
  const files = [
    ...walkFiles(path.join(ROOT, "src"), [".ts", ".tsx"]),
    ...walkFiles(path.join(ROOT, "electron"), [".ts", ".tsx"]),
  ];
  assert.ok(files.length > 10);
  for (const file of files) {
    const src = fs.readFileSync(file, "utf8");
    assert.doesNotMatch(
      src,
      /playback_request|playbackSync|playback-audio-gate|playback_devices|playback_sessions|playback_commands|playback:request|playback:start|playback:disconnect|playback:identity|playback:heartbeat/,
      `unexpected sync reference in ${path.relative(ROOT, file)}`
    );
    assert.doesNotMatch(
      src,
      /playback:\$\{/,
      `unexpected private playback topic string in ${path.relative(ROOT, file)}`
    );
  }
});

test("player store starts and controls local playback offline and signed out with zero sync gates", async () => {
  const playerMod = await bundleTemp("src/stores/player.ts", "local-player-store");
  const { usePlayer } = playerMod;
  const t1 = { id: "vid-1", title: "Local One", artist: "Artist A", duration: 180, thumb: "" };
  const t2 = { id: "vid-2", title: "Local Two", artist: "Artist B", duration: 200, thumb: "" };

  usePlayer.getState().playQueue([t1, t2], 0);
  const s = usePlayer.getState();
  assert.equal(s.playing, true);
  assert.equal(s.queue[s.index]?.id, "vid-1");

  s.setPlaying(false);
  assert.equal(usePlayer.getState().playing, false);

  s.next(true);
  assert.equal(usePlayer.getState().queue[usePlayer.getState().index]?.id, "vid-2");
  assert.equal(usePlayer.getState().playing, true);
});

test("recommendation play outcome rules (<5s ignored, <30s skipped_early, >=80% completed) and clientEventId idempotency work independently", async () => {
  const eventsMod = await bundleTemp("src/lib/playEvents.ts", "play-events-outcome");
  const {
    classifyPlayOutcome,
    emitPlayOutcome,
    onPlayOutcome,
    resetPlayOutcomeDedupeForTests,
  } = eventsMod;

  resetPlayOutcomeDedupeForTests();
  assert.equal(classifyPlayOutcome(4.9, 200), null);
  assert.equal(classifyPlayOutcome(12, 200), "skipped_early");
  assert.equal(classifyPlayOutcome(45, 200), null);
  assert.equal(classifyPlayOutcome(160, 200), "completed");
  assert.equal(classifyPlayOutcome(17, 20), "completed");

  const captured = [];
  const off = onPlayOutcome((ev) => captured.push(ev));
  try {
    const trackA = { id: "trk-a", title: "Track A", artist: "Art", duration: 100, thumb: "" };
    const trackB = { id: "trk-b", title: "Track B", artist: "Art", duration: 100, thumb: "" };

    assert.equal(emitPlayOutcome(trackA, 3, "evt-short"), null);
    const first = emitPlayOutcome(trackA, 85, "evt-dup");
    assert.equal(first?.outcome, "completed");
    assert.equal(first?.clientEventId, "evt-dup");
    // Same clientEventId must not emit twice
    assert.equal(emitPlayOutcome(trackA, 85, "evt-dup"), null);
    // Distinct concurrent track event emits independently
    const second = emitPlayOutcome(trackB, 14, "evt-2");
    assert.equal(second?.outcome, "skipped_early");
    assert.equal(captured.length, 2);
  } finally {
    off();
  }
});

test("Rooms transport and store remain intact after sync removal", () => {
  const roomsElectron = fs.readFileSync(path.join(ROOT, "electron", "rooms.ts"), "utf8");
  assert.match(roomsElectron, /room_clock/);
  assert.match(roomsElectron, /room:\$\{roomId\}/);
  const roomsClient = fs.readFileSync(path.join(ROOT, "src", "lib", "rooms.ts"), "utf8");
  assert.doesNotMatch(roomsClient, /isPlaybackInternal|playbackSync/);
});
