import test from "node:test";
import assert from "node:assert/strict";
import { boot, flushMicrotasks, track } from "./automix-harness.mjs";

test("a revoked playback gate cancels a delayed stream resolution before it can reach an audio deck", async () => {
  const h = await boot({ fadeSeconds: 0 });
  try {
    h.setDuration("waiting", 180);
    globalThis.__resolveDelay = { waiting: 100 };
    h.engine.usePlayer.getState().playTrack(track("waiting", 180));
    await flushMicrotasks(4);
    assert.deepEqual(globalThis.__loads, [], "the stream is still resolving");

    h.setPlaybackAudioAllowed(false);
    h.engine.silenceAudio();
    await h.advance(200);
    await flushMicrotasks(4);
    assert.deepEqual(globalThis.__loads, [], "the invalidated resolver never assigns its URL");
    assert.ok(h.elements.every((deck) => deck.paused), "neither deck starts after the lease is revoked");
  } finally {
    h.restore();
  }
});
