import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readConfig, tokenClaims, assertReceipt, BroadcastInbox, withBackoff, queueFor, verifyCommands, redact, Device } from "../scripts/playback-second-device.mjs";

const id = "20000000-0000-4000-8000-000000000001";
const jwt = (claims) => `e30.${Buffer.from(JSON.stringify({ sub: id, session_id: id, exp: 1, ...claims })).toString("base64url")}.signature`;
const tracks = [1, 2, 3, 4].map((n) => ({ id: `yt${String(n).padStart(9, "0")}`, title: `Track ${n}`, artist: "Test", duration: 180, thumb: "" }));
const base = { GAAN_SUPABASE_URL: "https://hbzwisaftgjkcnnknhou.supabase.co", GAAN_SUPABASE_KEY: "sb_publishable_test" };
const env = { ...base, PLAYBACK_TEST_EMAIL: "a@example.invalid", PLAYBACK_TEST_PASSWORD: "test-password",
  PLAYBACK_TEST_OTHER_EMAIL: "b@example.invalid", PLAYBACK_TEST_OTHER_PASSWORD: "other-password",
  PLAYBACK_TEST_TRACKS_JSON: JSON.stringify(tracks), PLAYBACK_TEST_EXPIRED_ACCESS_TOKEN: jwt({}), PLAYBACK_TEST_EXPIRED_REFRESH_TOKEN: "expired-session-refresh" };
const receipt = { commandId: id, action: "command", type: "pause", sourceDeviceId: id, targetDeviceId: id, targetInstanceId: id,
  ownerEpoch: 1, seq: 2, status: "pending", errorCode: null, createdMs: 1, acknowledgedMs: null };

test("simulator lists all missing variables and preserves the original token smoke interface", () => {
  assert.throws(() => readConfig({}, ["--full"]), (error) => {
    for (const key of [...Object.keys(env)]) assert.ok(error.message.includes(key), key);
    return true;
  });
  const config = readConfig({ ...base, PLAYBACK_TEST_ACCESS_TOKEN: "token-from-environment" });
  assert.equal(config.mode, "smoke"); assert.equal(config.accessToken, "token-from-environment");
  assert.equal(readConfig(env, ["--full"]).mode, "full");
  assert.throws(() => readConfig(env, ["--full", "--desktop"]), /Usage/);
  assert.throws(() => readConfig({ ...env, PLAYBACK_TEST_OTHER_EMAIL: env.PLAYBACK_TEST_EMAIL }, ["--full"]), /different account B/);
  assert.throws(() => readConfig({ ...env, PLAYBACK_TEST_EXPIRED_ACCESS_TOKEN: jwt({ exp: 9999999999 }) }, ["--full"]), /already be expired/);
  assert.throws(() => tokenClaims("bad-token"), /Supabase user JWT/);
});

test("simulator validates real catalogue input and desktop identity before networking", () => {
  assert.throws(() => readConfig({ ...env, PLAYBACK_TEST_TRACKS_JSON: "[" }, ["--full"]), /JSON array/);
  assert.throws(() => readConfig({ ...env, PLAYBACK_TEST_TRACKS_JSON: JSON.stringify([...tracks.slice(0, 3), tracks[0]]) }, ["--full"]), /distinct/);
  assert.throws(() => readConfig({ ...env, PLAYBACK_TEST_TRACKS_JSON: JSON.stringify(tracks.map((track) => ({ ...track, localPath: "private" }))) }, ["--full"]), /no paths/);
  assert.throws(() => readConfig({ ...env, GAAN_SUPABASE_URL: "http://example.invalid" }, ["--full"]), /HTTPS/);
  assert.throws(() => readConfig({ ...env, GAAN_SUPABASE_URL: "https://another-project.supabase.co" }, ["--full"]), /project hbzwisaftgjkcnnknhou/);
  assert.throws(() => readConfig({ ...env, PLAYBACK_TEST_DESKTOP_DEVICE_ID: "invalid" }, ["--desktop"]), /UUID/);
  assert.equal(readConfig({ ...env, PLAYBACK_TEST_DESKTOP_DEVICE_ID: id }, ["--desktop"]).mode, "desktop");
});

test("CLI missing credentials and config-check mode exit without making a network request", () => {
  const script = fileURLToPath(new URL("../scripts/playback-second-device.mjs", import.meta.url));
  const clean = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("PLAYBACK_TEST_") && !key.startsWith("GAAN_SUPABASE_")));
  const missing = spawnSync(process.execPath, [script, "--full"], { env: clean, encoding: "utf8", timeout: 5000 });
  assert.equal(missing.status, 2, missing.stderr);
  assert.match(missing.stderr, /Missing environment variables for full: GAAN_SUPABASE_URL, GAAN_SUPABASE_KEY/);
  const checked = spawnSync(process.execPath, [script, "--full", "--check-config"], { env: { ...clean, ...env }, encoding: "utf8", timeout: 5000 });
  assert.equal(checked.status, 0, checked.stderr);
  assert.match(checked.stdout, /no network requests made/);
});

test("Realtime inbox retains early delivery and distinguishes pending/applied receipts", async () => {
  const inbox = new BroadcastInbox();
  inbox.push("command", receipt);
  const pending = await inbox.wait((event) => event.payload.status === "pending", 50);
  assert.equal(pending.payload.commandId, id);
  const waiting = inbox.wait((event) => event.payload.status === "applied", 50);
  inbox.push("command", { ...receipt, status: "applied", acknowledgedMs: 2 });
  assert.equal((await waiting).payload.status, "applied");
  await assert.rejects(inbox.wait((event) => event.event === "unknown", 5), /not proof of authorization denial/);
  assert.equal(inbox.waiters.size, 0);
  assert.throws(() => assertReceipt({ ...receipt, payload: {} }), /Receipt contract/);
  inbox.push("command", { ...receipt, payload: {} });
  await assert.rejects(inbox.wait(() => true), /Receipt contract/);
});

test("backoff uses bounded exponential delays and propagates exhaustion", async () => {
  const delays = [];
  const result = await withBackoff(async (attempt) => { if (attempt < 2) throw new Error("offline"); return "resynced"; },
    { wait: async (delay) => delays.push(delay), random: () => 0.5 });
  assert.equal(result, "resynced"); assert.deepEqual(delays, [1100, 2200]);
  let attempts = 0;
  await assert.rejects(withBackoff(async () => { attempts += 1; throw new Error("still offline"); },
    { wait: async () => {}, random: () => 0, attempts: 3 }), /still offline/);
  assert.equal(attempts, 3);
});

test("queue hydration verifies page sizes and does not hide truncated backend results", async () => {
  const queue = Array.from({ length: 401 }, (_, index) => index);
  const device = { async call(action, payload) {
    assert.equal(action, "queue");
    return { queueRevision: 9, offset: payload.offset, items: queue.slice(payload.offset, payload.offset + payload.limit) };
  } };
  assert.deepEqual(await queueFor(device, { queueLength: 401, queueRevision: 9 }), queue);
  await assert.rejects(queueFor({ call: async () => ({ queueRevision: 9, offset: 0, items: [] }) }, { queueLength: 1, queueRevision: 9 }), /Truncated/);
});

test("session restoration keeps installation identity while a new process gets a new instance", async () => {
  const calls = [];
  const session = { access_token: jwt({}), refresh_token: "refresh" };
  const client = { auth: { setSession: async (value) => { calls.push(value); return { data: { session }, error: null }; } },
    rpc: async (_name, value) => { calls.push(value); return { data: { state: {}, devices: [], commands: [] }, error: null }; } };
  const first = new Device(client, "first", id);
  const restarted = new Device(client, "restarted", id);
  assert.notEqual(first.instanceId, restarted.instanceId);
  await restarted.restore(session);
  assert.equal(calls[1].p_device_id, id); assert.equal(calls[1].p_action, "register");
  assert.equal(calls.some((call) => call.p_action === "claim"), false, "restore never claims audio");
  assert.equal(restarted.claims.sub, id);
});

test("command scenario suite fails when the backend returns the wrong desired state", async () => {
  const seen = new Set();
  const run = async (_name, operation) => operation();
  await assert.rejects(verifyCommands(async (payload) => { seen.add(payload.type); return { state: { index: 0, playing: false }, queue: [] }; }, tracks, run), /Expected values/);
  assert.ok(seen.has("play_queue"));
});

test("diagnostics redact environment credentials", () => {
  assert.equal(redact(`test-password ${env.GAAN_SUPABASE_KEY} a@example.invalid safe`, env), "[REDACTED] [REDACTED] [REDACTED] safe");
});
