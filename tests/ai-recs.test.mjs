import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const bundled = build({
  stdin: {
    contents: `    export { extractJsonPayload, queryAiJson, hasConfiguredAiProvider } from "./src/lib/aiRecs";
      export { useSettings } from "./src/stores/settings";`,
    resolveDir: fileURLToPath(new URL("..", import.meta.url)),
    loader: "ts",
  },
  bundle: true, platform: "node", format: "esm", write: false, logLevel: "silent",
}).then((result) => import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`));

test("JSON extraction strips reasoning and fences, then finds embedded objects or arrays", async () => {
  const { extractJsonPayload } = await bundled;
  assert.deepEqual(extractJsonPayload('<think>reasoning {not json}</think>\n```json\n{"songs":[{"title":"Song"}]}\n```'),
    { songs: [{ title: "Song" }] });
  assert.deepEqual(extractJsonPayload("Analysis: {not valid} Final answer: [1, 2, 3]"), [1, 2, 3]);
  assert.throws(() => extractJsonPayload("No structured response"), /valid JSON/);
});

test("client AI requests stay disabled even when stale provider keys exist in memory", async () => {
  const { queryAiJson, hasConfiguredAiProvider, useSettings } = await bundled;
  const originalSettings = useSettings.getState();
  const originalFetch = globalThis.fetch;
  let requests = 0;
  useSettings.setState({ geminiApiKey: "legacy-test-key", groqApiKey: "legacy-test-key" });
  try {
    globalThis.fetch = async () => {
      requests++;
      throw new Error("unexpected provider request");
    };
    const result = await queryAiJson("Return JSON.", "Test.");
    assert.equal(result, null);
    assert.equal(hasConfiguredAiProvider(), false);
    assert.equal(requests, 0);
  } finally {
    globalThis.fetch = originalFetch;
    useSettings.setState(originalSettings, true);
  }
});
