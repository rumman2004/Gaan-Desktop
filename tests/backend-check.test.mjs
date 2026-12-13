import test from "node:test";
import assert from "node:assert/strict";
import { expectedConfig, isPlaybackResponse, PROJECT_REF, REQUIRED_ENV } from "../scripts/check-backend.mjs";

const userId = "10000000-0000-4000-8000-000000000001";
const deviceId = "20000000-0000-4000-8000-000000000001";
const instanceId = "30000000-0000-4000-8000-000000000001";
const epoch = "50000000-0000-4000-8000-000000000001";
const config = {
  GAAN_SUPABASE_URL: `https://${PROJECT_REF}.supabase.co`,
  GAAN_SUPABASE_KEY: "sb_publishable_test",
  BACKEND_CHECK_EMAIL: "backend-check@example.invalid",
  BACKEND_CHECK_PASSWORD: "test-password",
};
const response = {
  state: {
    userId, transportEpoch: epoch, topic: `playback:${userId}:${epoch}`, activeDeviceId: null, activeInstanceId: null,
    ownerEpoch: 0, seq: 1, leaseUntilMs: null, blockedUntilMs: null, track: null, queueRevision: 0,
    queueLength: 0, queuePreview: [], index: 0, positionMs: 0, anchorMs: 0, playing: false, volume: 1,
    muted: false, shuffle: false, repeat: "off", playbackRate: 1, autoplayCount: 0, playingFrom: null, serverMs: 1,
  },
  devices: [{ deviceId, instanceId, name: "QA device", type: "desktop", platform: "node", appVersion: "test",
    lastSeenMs: 1, online: true, active: false, volume: 1, muted: false }],
  commands: [], serverMs: 1,
};
const legacyKey = (role, ref) => `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ role, ref })).toString("base64url")}.signature`;

test("backend preflight requires the shared project and exactly the shared app variables", () => {
  assert.deepEqual(REQUIRED_ENV, ["GAAN_SUPABASE_URL", "GAAN_SUPABASE_KEY", "BACKEND_CHECK_EMAIL", "BACKEND_CHECK_PASSWORD"]);
  assert.equal(expectedConfig(config), true);
  assert.equal(expectedConfig({ ...config, GAAN_SUPABASE_URL: "https://other.supabase.co" }), false);
  assert.equal(expectedConfig({ ...config, GAAN_SUPABASE_URL: "http://hbzwisaftgjkcnnknhou.supabase.co" }), false);
  assert.equal(expectedConfig({ ...config, GAAN_SUPABASE_KEY: "sb_secret_test" }), false);
  assert.equal(expectedConfig({ ...config, GAAN_SUPABASE_KEY: "" }), false);
  assert.equal(expectedConfig({ ...config, GAAN_SUPABASE_KEY: legacyKey("anon", PROJECT_REF) }), true);
  assert.equal(expectedConfig({ ...config, GAAN_SUPABASE_KEY: legacyKey("service_role", PROJECT_REF) }), false);
  assert.equal(expectedConfig({ ...config, GAAN_SUPABASE_KEY: legacyKey("anon", "another-project") }), false);
});

test("contract checker validates current registered device and disconnect presence", () => {
  const identity = { deviceId, instanceId };
  assert.equal(isPlaybackResponse(response, userId, identity, true), true);
  assert.equal(isPlaybackResponse(response, userId, identity, false), false);
  assert.equal(isPlaybackResponse({ ...response, state: { ...response.state, userId: deviceId } }, userId, identity, true), false);
  assert.equal(isPlaybackResponse({ ...response, devices: [{ ...response.devices[0], online: false }] }, userId, identity, true), false);
  assert.equal(isPlaybackResponse({ ...response, commands: [{ payload: "not allowed" }] }, userId, identity, true), false);
});
