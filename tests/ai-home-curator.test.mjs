import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const bundled = build({
  stdin: {
    contents: `export { curateHomePicks, useAIHomePicks } from "./src/lib/recs/aiHomeCurator";
      export { useSettings } from "./src/stores/settings";
      export { useHomeEngagement } from "./src/stores/homeEngagement";`,
    resolveDir: fileURLToPath(new URL("..", import.meta.url)),
    loader: "ts",
  },
  bundle: true, platform: "node", format: "esm", write: false, logLevel: "silent",
}).then((result) => import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`));

test("Home curation deduplicates requests, caches per profile and excludes hidden/repeated songs", async () => {
  const { curateHomePicks, useAIHomePicks, useSettings, useHomeEngagement } = await bundled;
  const originalSettings = useSettings.getState();
  const originalFetch = globalThis.fetch;
  const originalWindow = globalThis.window;
  useAIHomePicks.setState({ entries: {}, version: 0 });
  useHomeEngagement.setState({ hiddenTracks: { "hidden-id": Date.now() } });
  useSettings.setState({
    aiHomeRecs: true, aiProvider: "nvidia", nvidiaApiKey: "test-key", nvidiaModel: "meta/llama-3.3-70b-instruct",
    openrouterApiKey: "", groqApiKey: "", geminiApiKey: "", cohereApiKey: "", openaiApiKey: "",
    dontRepeatSuggestions: true, matchLanguage: "en",
  });
  let requests = 0;
  let sentPrompt = "";
  globalThis.window = {
    GAAN: {
      search: async (query) => {
        const title = ["Hidden tune", "Played tune", "Fresh tune"].find((name) => query.startsWith(`${name} `));
        const id = title === "Hidden tune" ? "hidden-id" : title === "Played tune" ? "played-id" : "fresh-id";
        return { songs: [{ id, title, artist: "Example Artist", thumb: `https://img/${id}`, duration: 180 }] };
      },
    },
  };
  try {
    globalThis.fetch = async (_url, options) => {
      requests++;
      sentPrompt = JSON.parse(options.body).messages[1].content;
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
        headline: "Your mix", subtitle: "Because of your listening", songs: [
          { title: "Hidden tune", artist: "Example Artist", reason: "hidden" },
          { title: "Played tune", artist: "Example Artist", mood: "familiar" },
          { title: "Fresh tune", artist: "Example Artist", mood: "discovery" },
        ],
      }) } }] }), { status: 200 });
    };
    const profile = {
      signature: "curator-test", artists: [{ name: "Example Artist" }],
      recentlyPlayed: [{ title: "Recently heard", artist: "Example Artist" }],
      liked: [{ title: "Liked song", artist: "Another Artist" }],
      playedTrackIds: new Set(["played-id"]),
    };
    const [first, concurrent] = await Promise.all([curateHomePicks(profile), curateHomePicks(profile)]);
    assert.equal(requests, 1, "same-bucket calls share the in-flight provider request");
    assert.equal(first, concurrent);
    assert.equal(first.headline, "Your mix");
    assert.deepEqual(first.songs.map((song) => song.id), ["fresh-id"]);
    assert.match(sentPrompt, /Example Artist/);
    assert.match(sentPrompt, /Recently heard/);
    assert.match(sentPrompt, /Liked song/);
    assert.match(sentPrompt, /hidden-id/);
    assert.match(sentPrompt, /played-id/);
    assert.equal((await curateHomePicks(profile)).cachedAt, first.cachedAt);
    assert.equal(requests, 1, "fresh picks are returned from the four-hour cache");
    const refreshed = await curateHomePicks(profile, { force: true });
    assert.equal(requests, 2, "manual refresh bypasses the fresh cache");
    assert.equal((await curateHomePicks(profile, { force: true })).cachedAt, refreshed.cachedAt);
    assert.equal(requests, 2, "manual refresh is throttled for 45 seconds");
  } finally {
    globalThis.fetch = originalFetch;
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
    useSettings.setState(originalSettings, true);
  }
});
