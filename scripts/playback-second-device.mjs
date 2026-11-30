import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const required = ["SUPABASE_URL", "SUPABASE_ANON_KEY", "PLAYBACK_TEST_ACCESS_TOKEN"];
const missing = required.filter((key) => !process.env[key]);
if (missing.length) {
  console.error(`Set ${missing.join(", ")} to run the authenticated two-device playback simulation.`);
  process.exitCode = 2;
} else {
  const makeDevice = () => {
    const client = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${process.env.PLAYBACK_TEST_ACCESS_TOKEN}` } },
    });
    return { client, deviceId: randomUUID(), instanceId: randomUUID() };
  };
  const first = makeDevice();
  const second = makeDevice();
  const call = async (device, action, payload = {}) => {
    const { data, error } = await device.client.rpc("playback_request", {
      p_device_id: device.deviceId,
      p_instance_id: device.instanceId,
      p_action: action,
      p_payload: payload,
      p_request_id: randomUUID(),
    });
    if (error) throw new Error(error.message);
    if (!data || typeof data !== "object" || !data.state) throw new Error("PLAYBACK_INVALID_RESPONSE");
    return data;
  };
  const song = (id) => ({ id, title: `Simulation ${id}`, artist: "Test", duration: 180, thumb: "" });

  try {
    await call(first, "register", { name: "Playback simulation A", type: "desktop", platform: process.platform, appVersion: "test" });
    await call(second, "register", { name: "Playback simulation B", type: "desktop", platform: process.platform, appVersion: "test" });
    const claimed = await call(first, "claim", {
      snapshot: { queue: [song("sim00000001"), song("sim00000002")], index: 0, positionMs: 0, playing: false,
        volume: 0.8, muted: false, shuffle: false, repeat: "off", playbackRate: 1 },
    });
    const epoch = claimed.state.ownerEpoch;
    await call(first, "lease", { epoch });
    const handover = await call(first, "transfer", { deviceId: second.deviceId });
    assert.equal(handover.state.activeDeviceId, second.deviceId);
    await call(first, "stop_ack", { epoch });
    const leased = await call(second, "lease", { epoch: handover.state.ownerEpoch });
    assert.equal(leased.state.activeDeviceId, second.deviceId);

    const queued = await call(first, "command", { type: "volume", value: 0.65 });
    assert.equal(queued.command.status, "pending");
    assert.equal("payload" in queued.command, false);
    const delivered = await call(second, "get");
    const receipt = delivered.commands.find((command) => command.commandId === queued.command.commandId);
    assert.ok(receipt, "the active instance receives the pending acknowledgment");
    const acknowledged = await call(second, "ack", {
      commandId: receipt.commandId, epoch: receipt.ownerEpoch, seq: receipt.seq, status: "applied",
    });
    assert.equal(acknowledged.command.status, "applied");
    console.log("Two-device claim, stop acknowledgment, lease transfer, command delivery, and acknowledgment passed.");
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Playback simulation failed");
    process.exitCode = 1;
  } finally {
    await Promise.all([call(first, "disconnect").catch(() => undefined), call(second, "disconnect").catch(() => undefined)]);
  }
}
