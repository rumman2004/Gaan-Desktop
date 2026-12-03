import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const bundled = build({
  stdin: {
    contents: `export { compactTasteSummary, currentHomePicks, curateHomePicks, useAIHomePicks } from "./src/lib/recs/aiHomeCurator";
      export { useSettings } from "./src/stores/settings";
      export { useHomeEngagement } from "./src/stores/homeEngagement";`,
    resolveDir: fileURLToPath(new URL("..", import.meta.url)),
    loader: "ts",
  },
  bundle: true, platform: "node", format: "esm", write: false, logLevel: "silent",
}).then((result) => import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`));

test("Home taste payload is bounded and excludes track history, IDs, and exact counts", async () => {
  const { compactTasteSummary } = await bundled;
  const profile = {
    artists: Array.from({ length: 15 }, (_, index) => ({
      name: `Artist ${index + 1}`,
      score: 100 - index,
      playsAll: index + 10,
    })),
  };
  const summary = compactTasteSummary(profile);
  assert.deepEqual(Object.keys(summary), ["genres", "artists"]);
  assert.equal(summary.genres.length, 0);
  assert.equal(summary.artists.length, 12);
  assert.deepEqual([...new Set(summary.artists.map((artist) => artist.affinity))], ["strong", "medium", "light"]);
  assert.equal(JSON.stringify(summary).includes("playsAll"), false);
  assert.equal(JSON.stringify(summary).includes("Artist 13"), false);
});

test("Home curation remains on the non-AI feed until the shared service exists", async () => {
  const { currentHomePicks, curateHomePicks, useAIHomePicks, useSettings } = await bundled;
  const originalSettings = useSettings.getState();
  const originalFetch = globalThis.fetch;
  useSettings.setState({ aiHomeRecs: true });
  useAIHomePicks.setState({
    entries: {
      stale: { bucketKey: "stale", headline: "Old AI picks", subtitle: "", songs: [], cachedAt: Date.now() },
    },
    version: 1,
  });
  let requests = 0;
  try {
    globalThis.fetch = async () => {
      requests++;
      throw new Error("unexpected provider request");
    };
    const profile = {
      signature: "curator-test",
      artists: [{ name: "Example Artist" }],
    };
    assert.equal(await curateHomePicks(profile), null);
    assert.equal(currentHomePicks(profile), null);
    assert.equal(requests, 0);
  } finally {
    globalThis.fetch = originalFetch;
    useSettings.setState(originalSettings, true);
  }
});
