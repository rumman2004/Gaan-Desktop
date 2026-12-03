import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const bundled = build({
  stdin: {
    contents: `export { extractJsonPayload, queryAiJson } from "./src/lib/aiRecs";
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

test("NVIDIA model failures cascade to the next model and OpenRouter fallback uses its required headers", async () => {
  const { queryAiJson, useSettings } = await bundled;
  const originalSettings = useSettings.getState();
  const originalFetch = globalThis.fetch;
  useSettings.setState({
    aiProvider: "nvidia", nvidiaApiKey: "nvidia-test-key", nvidiaModel: "meta/llama-3.3-70b-instruct",
    openrouterApiKey: "openrouter-test-key", openrouterModel: "openrouter/free",
    geminiApiKey: "", groqApiKey: "", cohereApiKey: "", openaiApiKey: "",
  });
  try {
    const calls = [];
    globalThis.fetch = async (url, options) => {
      const request = JSON.parse(options.body);
      calls.push({ url: String(url), headers: options.headers, model: request.model });
      if (String(url).includes("integrate.api.nvidia.com")) {
        return new Response("rate limited", { status: 429 });
      }
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }), { status: 200 });
    };
    const result = await queryAiJson("Return JSON.", "Test.");
    assert.deepEqual(result, { ok: true });
    assert.deepEqual(calls.map((call) => call.model), [
      "meta/llama-3.3-70b-instruct",
      "qwen/qwen2.5-72b-instruct",
      "nvidia/llama-3.1-nemotron-70b-instruct",
      "openrouter/free",
    ]);
    assert.equal(calls.at(-1).headers["HTTP-Referer"], "https://gaan.app");
    assert.equal(calls.at(-1).headers["X-Title"], "GAAN Music");
  } finally {
    globalThis.fetch = originalFetch;
    useSettings.setState(originalSettings, true);
  }
});
