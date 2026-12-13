import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { verifyCommands, queueFor } from "../scripts/playback-second-device.mjs";
import { srcModule } from "./helpers/src-module.mjs";

const { assertResponse } = srcModule("../src/services/playbackSync/validation");
const { PlaybackSyncService } = srcModule("../src/services/playbackSync/service");

const CORE = await readFile(new URL("../supabase/sql-editor-history/0006-playback-devices.sql", import.meta.url), "utf8");
const CLEANUP = await readFile(new URL("../supabase/sql-editor-history/0007-playback-cleanup.sql", import.meta.url), "utf8");
const DEVICE_FLAGS = await readFile(new URL("../supabase/sql-editor-history/0009-playback-device-flags.sql", import.meta.url), "utf8");
const FIXTURE = `
create role anon nologin;
create role authenticated nologin;
grant usage on schema public to anon, authenticated;
alter default privileges in schema public grant all on tables to anon, authenticated;
create schema auth;
create table auth.users(id uuid primary key);
create table auth.sessions(id uuid primary key,user_id uuid not null references auth.users(id));
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
grant usage on schema auth to anon,authenticated;
create schema realtime;
create table realtime.messages(topic text not null,extension text not null,payload jsonb,event text,private boolean);
alter table realtime.messages enable row level security;
grant usage on schema realtime to authenticated;
grant select on realtime.messages to authenticated;
create function realtime.topic() returns text language sql stable as
  $$ select current_setting('realtime.topic',true) $$;
create function realtime.send(payload jsonb,event text,topic text,private boolean default true) returns void
  language sql as $$ insert into realtime.messages values(topic,'broadcast',payload,event,private) $$;
`;
const users = {
  alice: "00000000-0000-4000-8000-00000000000a",
  bob: "00000000-0000-4000-8000-00000000000b",
  outsider: "00000000-0000-4000-8000-00000000000c",
};
const sessions = {
  alice: "10000000-0000-4000-8000-00000000000a",
  alice2: "10000000-0000-4000-8000-00000000000d",
  bob: "10000000-0000-4000-8000-00000000000b",
  outsider: "10000000-0000-4000-8000-00000000000c",
};
const devices = {
  alice: "20000000-0000-4000-8000-00000000000a",
  alice2: "20000000-0000-4000-8000-00000000000d",
  bob: "20000000-0000-4000-8000-00000000000b",
  outsider: "20000000-0000-4000-8000-00000000000c",
};
const instances = {
  alice: "30000000-0000-4000-8000-00000000000a",
  alice2: "30000000-0000-4000-8000-00000000000d",
  bob: "30000000-0000-4000-8000-00000000000b",
  outsider: "30000000-0000-4000-8000-00000000000c",
};
const track = (n) => ({ id: `yt${String(n).padStart(9, "0")}`, title: `Song ${n}`, artist: "Artist", duration: 200, thumb: "" });
const uuid = (n) => `40000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const snapshot = (queue, index = 0, positionMs = 0, playing = false, volume = 0.8, shuffle = false, repeat = "off") => ({
  queue, index, positionMs, playing, volume, muted: false, shuffle, repeat, playbackRate: 1,
  autoplayCount: 0, unshuffled: null, playingFrom: null,
});

test("live simulator assertions cover all 18 commands against the offline production SQL reducer", async () => {
  const { db, call, register } = await setup();
  const checked = [];
  try {
    await register("alice"); await register("alice2");
    const claimed = await call("alice", "claim", { snapshot: snapshot([track(1), track(2), track(3), track(4)]) });
    const send = async (payload) => {
      await call("alice", "heartbeat"); await call("alice2", "heartbeat");
      await call("alice", "lease", { epoch: claimed.state.ownerEpoch });
      const current = (await call("alice2", "get")).state;
      if (["queue_move", "queue_remove", "queue_clear"].includes(payload.type)) payload = { ...payload, expectedSeq: current.seq };
      const response = await call("alice2", "command", payload);
      const queue = await queueFor({ call: (action, values) => call("alice", action, values) }, response.state);
      await call("alice", "ack", { commandId: response.command.commandId, epoch: response.command.ownerEpoch, seq: response.command.seq, status: "applied" });
      return { ...response, queue };
    };
    await verifyCommands(send, [track(1), track(2), track(3), track(4)], async (name, operation) => {
      await operation(); checked.push(name.replace("command: ", ""));
    });
    assert.deepEqual(checked.sort(), ["play", "pause", "resume", "next", "previous", "seek", "volume", "volume_up", "volume_down", "mute", "shuffle", "repeat", "play_track", "play_queue", "queue_add", "queue_move", "queue_remove", "queue_clear"].sort());
  } finally { await db.close(); }
});

async function setup({ legacyDeviceFlags = false } = {}) {
  const db = new PGlite();
  await db.exec(FIXTURE);
  for (const key of Object.keys(users)) {
    await db.query("insert into auth.users values($1)", [users[key]]);
    await db.query("insert into auth.sessions values($1,$2)", [sessions[key], users[key]]);
  }
  await db.query("insert into auth.sessions values($1,$2)", [sessions.alice2, users.alice]);
  await db.exec(CORE);
  await db.exec(CLEANUP);
  if (!legacyDeviceFlags) await db.exec(DEVICE_FLAGS);
  const as = async (who, sql, params = [], topic = "") => {
    const account = who?.startsWith("alice") ? "alice" : who;
    await db.query(
      "select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claims',$2,false),set_config('realtime.topic',$3,false)",
      [who ? users[account] : "", who ? JSON.stringify({ sub: users[account], session_id: sessions[who] }) : "", topic]
    );
    await db.exec(`set role ${who ? "authenticated" : "anon"}`);
    try {
      return await db.query(sql, params);
    } finally {
      await db.exec("reset role");
    }
  };
  const call = async (who, action, payload = {}, device = devices[who], instance = instances[who], request = uuid(Math.floor(Math.random() * 1e9))) => {
    const account = who?.startsWith("alice") ? "alice" : who;
    const { rows: [row] } = await as(who,
      "select public.playback_request($1::uuid,$2::uuid,$3::text,$4::jsonb,$5::uuid) as result",
      [device, instance, action, JSON.stringify(payload), request]
    );
    return row.result;
  };
  const register = (who, name = who) => call(who, "register", {
    name, type: "desktop", platform: "Windows", appVersion: "1.1.2",
  }, devices[who], instances[who], uuid(Object.keys(users).indexOf(who) + 10));
  return { db, as, call, register };
}

test("unowned SQL playback responses allow volume changes and starting a song", async () => {
  const { db, call, register } = await setup();
  let applied = null;
  const localSnapshot = snapshot([], 0, 0, false, 0.3);
  const service = new PlaybackSyncService({
    request: (action, payload, requestId) => call("alice", action, payload, devices.alice, instances.alice, requestId),
    onEvent: () => () => {},
  }, {
    snapshot: () => localSnapshot, publishSnapshot: () => localSnapshot,
    silence: async () => {},
    applyState: async (_state, audible, desired) => { applied = { audible, ...desired }; },
  });
  try {
    const registered = await register("alice");
    assert.equal(registered.state.activeDeviceId, null);
    assertResponse(registered);
    assert.equal(registered.devices[0].active, false, "an idle device has a boolean active flag");

    await service.start(devices.alice, instances.alice, "PC", "win32", "1.3.0");
    const claimed = await service.claim();
    assert.equal(claimed.state.volume, 0.3);
    assert.equal(claimed.devices[0].active, true);
    const volume = await service.command("volume", { value: 0.6 });
    assert.equal(volume.state.volume, 0.6);
    assert.equal(applied.volume, 0.6, "the changed volume reaches the audio adapter");
    const playing = await service.command("play_track", { track: track(1) });
    assert.equal(playing.state.track.id, track(1).id);
    assert.equal(playing.state.playing, true);
    assert.equal(applied.queue[applied.index].id, track(1).id);
    assert.equal(applied.playing && applied.audible, true, "the selected song reaches the leased audio adapter");

    await service.disconnect();
    const disconnected = await call("alice", "get");
    assertResponse(disconnected);
    assert.equal(disconnected.state.activeDeviceId, null);
    assert.equal(disconnected.devices[0].active, false);
  } finally {
    await service.stop();
    await db.close();
  }
});

test("overlapping volume commands and a publish keep SQL acknowledgements and snapshots current", async () => {
  const { db, call } = await setup();
  let release;
  let entered;
  const blocked = new Promise((resolve) => { release = resolve; });
  const applying = new Promise((resolve) => { entered = resolve; });
  let local = snapshot([track(1)], 0, 0, false);
  let hold = false;
  const issued = [];
  const service = new PlaybackSyncService({
    request: (action, payload, requestId) => {
      issued.push({ action, payload });
      return call("alice", action, payload, devices.alice, instances.alice, requestId);
    },
    onEvent: () => () => {},
  }, {
    snapshot: () => local, publishSnapshot: () => local, silence: async () => {},
    applyState: async (_state, _audible, desired) => {
      if (hold) { hold = false; entered(); await blocked; }
      local = desired;
    },
  });
  const pending = [];
  try {
    await service.start(devices.alice, instances.alice, "PC", "win32", "1.3.0");
    await service.claim();
    hold = true;
    pending.push(service.command("volume", { value: 0.4 }));
    await applying;
    pending.push(service.command("volume", { value: 0.6 }), service.publish());
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(issued.filter(({ action }) => action === "command").length, 1, "the second command waits until the first is applied and acknowledged");
    assert.equal(issued.some(({ action }) => action === "publish"), false, "publishing waits for both controls");
    release();
    await Promise.all(pending);
    assert.equal(local.volume, 0.6);
    assert.equal((await call("alice", "get")).state.volume, 0.6, "the queued publish cannot restore the previous volume");
    assert.equal(service.getState().phase, "connected");
    assert.equal(service.getState().hasLease, true);
  } finally {
    release();
    await Promise.allSettled(pending);
    await service.stop();
    await db.close();
  }
});

test("a remote command superseding an audio acknowledgement refreshes state without stopping the owner", async () => {
  const { db, call, register } = await setup();
  let release;
  let entered;
  const blocked = new Promise((resolve) => { release = resolve; });
  const applying = new Promise((resolve) => { entered = resolve; });
  let local = snapshot([track(1)], 0, 0, false);
  let hold = false;
  let stops = 0;
  const service = new PlaybackSyncService({
    request: (action, payload, requestId) => call("alice", action, payload, devices.alice, instances.alice, requestId),
    onEvent: () => () => {},
  }, {
    snapshot: () => local, publishSnapshot: () => local,
    silence: async () => { stops += 1; },
    applyState: async (_state, _audible, desired) => {
      if (hold) { hold = false; entered(); await blocked; }
      local = desired;
    },
  });
  let pending;
  try {
    await service.start(devices.alice, instances.alice, "PC", "win32", "1.3.0");
    await register("alice2");
    await service.claim();
    const stopped = stops;
    hold = true;
    pending = service.command("volume", { value: 0.4 });
    await applying;
    const remote = await call("alice2", "command", { type: "volume", value: 0.7 });
    release();
    await pending;
    assert.equal(local.volume, 0.7, "reconcile the remote command instead of replaying the older control");
    assert.equal(stops, stopped, "a superseded acknowledgement is not an audio or connection failure");
    assert.equal(service.getState().phase, "connected");
    assert.equal(service.getState().hasLease, true);
    assert.equal(service.getState().error, null);
    const receipts = (await db.query("select status from public.playback_commands where command_id=$1", [remote.command.commandId])).rows;
    assert.equal(receipts[0].status, "applied");
  } finally {
    release();
    await Promise.allSettled(pending ? [pending] : []);
    await service.stop();
    await db.close();
  }
});

test("legacy SQL responses with no playback owner remain compatible", async () => {
  const { db, register } = await setup({ legacyDeviceFlags: true });
  try {
    const response = await register("alice");
    assert.equal(response.devices[0].active, null, "reproduce the deployed SQL NULL comparison");
    assert.equal(assertResponse(response).devices[0].active, false);
  } finally {
    await db.close();
  }
});

test("playback migrations install idempotently and private tables have no direct client access", async () => {
  const { db, as, register } = await setup();
  try {
    await register("alice");
    await db.exec(CORE);
    await db.exec(CLEANUP);
    await db.exec(DEVICE_FLAGS);
    await db.exec(DEVICE_FLAGS);
    assert.equal((await db.query("select public.playback_devices_json($1) as devices", [users.alice])).rows[0].devices[0].active, false);
    await assert.rejects(as("alice", "select * from public.playback_devices"), /row-level security|permission denied/i);
    await assert.rejects(as("alice", "select * from public.playback_sessions"), /row-level security|permission denied/i);
    await assert.rejects(as("alice", "select * from public.playback_commands"), /row-level security|permission denied/i);
    await assert.rejects(as("outsider", "select public.playback_request($1::uuid,$2::uuid,'get','{}'::jsonb,$3::uuid)",
      [devices.outsider, instances.outsider, uuid(40)]), /DEVICE_REQUIRED/);
    await assert.rejects(as(null, "select public.playback_request($1::uuid,$2::uuid,'register','{}'::jsonb,$3::uuid)",
      [uuid(1), uuid(2), uuid(3)]), /permission denied/);
  } finally {
    await db.close();
  }
});

test("last device claim wins and the previous player blocks target audio until it acknowledges stop", async () => {
  const { db, call, register } = await setup();
  try {
    await register("alice", "Alice PC");
    await register("alice2", "Alice phone");
    const claimed = await call("alice", "claim", { snapshot: snapshot([track(1), track(2)], 0, 5000, true) });
    const firstEpoch = claimed.state.ownerEpoch;
    await call("alice", "lease", { epoch: firstEpoch });
    const transfer = await call("alice2", "transfer", { deviceId: devices.alice2 });
    assert.equal(transfer.state.activeDeviceId, devices.alice2);
    assert.equal(transfer.state.track.id, track(1).id);
    assert.deepEqual(transfer.state.queuePreview.map((t) => t.id), [track(2).id]);
    assert.equal(transfer.state.playing, true);
    await assert.rejects(call("alice2", "lease", { epoch: transfer.state.ownerEpoch }), /LEASE_BLOCKED/);
    await call("alice", "stop_ack", { epoch: firstEpoch });
    await call("alice2", "lease", { epoch: transfer.state.ownerEpoch });
    const second = await call("alice", "claim", { snapshot: snapshot([track(9)], 0, 0, true, 0.6, false, "all") });
    assert.equal(second.state.activeDeviceId, devices.alice, "newer serialized claim is authoritative");
    assert.ok(second.state.ownerEpoch > transfer.state.ownerEpoch);
    await assert.rejects(call("alice2", "publish", {
      epoch: transfer.state.ownerEpoch, expectedSeq: transfer.state.seq, queueRevision: transfer.state.queueRevision,
      snapshot: snapshot([track(2)], 0, 0, true, 1),
    }), /NOT_OWNER/);
  } finally {
    await db.close();
  }
});

test("remote commands are idempotent, acknowledged by the active instance, and validate queue edits", async () => {
  const { db, call, register } = await setup();
  try {
    await register("alice");
    await register("alice2", "Alice phone");
    const started = await call("alice", "claim", { snapshot: snapshot([track(1), track(2), track(3)], 0, 0, true) });
    await call("alice", "lease", { epoch: started.state.ownerEpoch });
    const commandId = uuid(99);
    const queued = await call("alice2", "command", { type: "queue_move", from: 2, to: 1, expectedSeq: started.state.seq }, devices.alice2, instances.alice2, commandId);
    assert.equal(queued.command.status, "pending");
    assert.equal("payload" in queued.command, false, "receipts carry status and version, not a second command to execute");
    assert.equal(queued.command.seq, queued.state.seq, "receipt identifies its resulting state version");
    const eventReceipts = (await db.query("select payload from realtime.messages where event='command'")).rows
      .map((row) => row.payload).filter((body) => body.commandId === commandId);
    assert.ok(eventReceipts.length > 0, "the command is announced to subscribed players");
    assert.equal("payload" in eventReceipts[0], false, "Realtime uses the same compact receipt contract");
    const replay = await call("alice2", "command", { type: "queue_move", from: 2, to: 1, expectedSeq: started.state.seq }, devices.alice2, instances.alice2, commandId);
    assert.equal(replay.command.commandId, commandId);
    await assert.rejects(call("alice2", "command", { type: "pause" }, devices.alice2, instances.alice2, commandId), /REQUEST_ID_REUSED/);
    const result = await call("alice", "get");
    assert.equal(result.commands.length, 1);
    const acknowledged = await call("alice", "ack", { commandId, epoch: started.state.ownerEpoch, seq: queued.state.seq, status: "applied" });
    assert.equal(acknowledged.command.status, "applied");
    assert.equal("payload" in acknowledged.command, false);
    assert.equal(result.commands[0].commandId, commandId);
    const changed = [track(1), track(3), track(2)];
    const accepted = await call("alice", "publish", {
      epoch: started.state.ownerEpoch, expectedSeq: queued.state.seq, queueRevision: queued.state.queueRevision,
      snapshot: snapshot(changed, 0, 2500, true, 0.7),
    });
    assert.equal(accepted.state.queueRevision, 2);
    await assert.rejects(call("alice2", "queue", { queueRevision: 1, offset: 0, limit: 10 }), /QUEUE_CHANGED/);
    const page = await call("alice2", "queue", { queueRevision: 2, offset: 0, limit: 10 });
    assert.deepEqual(page.items.map((t) => t.id), changed.map((t) => t.id));
    await assert.rejects(call("alice2", "command", { type: "queue_remove", index: 0, expectedSeq: accepted.state.seq }), /INVALID_PAYLOAD/);
  } finally {
    await db.close();
  }
});

test("all playback commands reduce authoritative state and enforce the session binding", async () => {
  const { db, call, register } = await setup();
  try {
    await register("alice");
    await register("alice2", "Alice phone");
    const claimed = await call("alice", "claim", { snapshot: snapshot([track(1), track(2), track(3)], 0, 0, true) });
    await call("alice", "lease", { epoch: claimed.state.ownerEpoch });
    const send = async (type, values = {}) => {
      const response = await call("alice2", "command", { type, ...values }, devices.alice2, instances.alice2);
      assert.equal(response.command.status, "pending", type);
      await call("alice", "ack", {
        commandId: response.command.commandId, epoch: response.command.ownerEpoch,
        seq: response.command.seq, status: "applied",
      });
      return response;
    };
    await send("play");
    await send("pause");
    await send("resume");
    await send("seek", { positionMs: 9000 });
    await send("volume", { value: 0.5 });
    await send("volume_up", { step: 0.1 });
    await send("volume_down", { step: 0.1 });
    await send("mute", { value: true });
    await send("shuffle", { value: true });
    await send("repeat", { value: "all" });
    await send("next");
    await send("previous");
    await send("play_track", { track: track(3) });
    await send("play_queue", { queue: [track(4), track(5)], index: 1, playingFrom: null });
    await send("queue_add", { tracks: [track(6)], next: true });
    let state = (await call("alice", "get")).state;
    await send("queue_move", { from: state.index + 1, to: state.index + 2, expectedSeq: state.seq });
    state = (await call("alice", "get")).state;
    await send("queue_remove", { index: state.index + 1, expectedSeq: state.seq });
    await send("queue_clear", { expectedSeq: (await call("alice", "get")).state.seq });
    assert.equal((await call("alice", "get")).state.queueLength, 1);
    await assert.rejects(call("alice2", "command", { type: "play_track", track: { id: "local:0123456789abcdef", originDeviceId: devices.alice2, title: "Local", artist: "A", duration: 1, thumb: "" } }), /TRACK_UNAVAILABLE/);
    await assert.rejects(call("alice2", "get", {}, devices.alice, instances.alice), /SESSION_EXPIRED/);
    await db.query("update public.playback_devices set last_seen=clock_timestamp()-interval '21 seconds', online=true where user_id=$1 and device_id=$2", [users.alice, devices.alice]);
    const recovered = await call("alice", "heartbeat");
    assert.equal(recovered.devices.find((d) => d.deviceId === devices.alice).online, true);
  } finally {
    await db.close();
  }
});

test("scheduled cleanup expires leases, marks presence offline and retains tombstones", async () => {
  const { db, call, register } = await setup();
  try {
    await register("alice");
    const claim = await call("alice", "claim", { snapshot: snapshot([track(1)], 0, 0, true) });
    await call("alice", "lease", { epoch: claim.state.ownerEpoch });
    await db.query("update public.playback_devices set last_seen=clock_timestamp()-interval '21 seconds' where user_id=$1", [users.alice]);
    await db.query("update public.playback_sessions set lease_until=clock_timestamp()-interval '1 second' where user_id=$1", [users.alice]);
    const result = (await db.query("select public.playback_cleanup() as result")).rows[0].result;
    assert.equal(result.expiredSessions, 1);
    const state = (await call("alice", "get")).state;
    assert.equal(state.activeDeviceId, null);
    assert.equal(state.playing, false);
    const device = (await db.query("select online from public.playback_devices where user_id=$1", [users.alice])).rows[0];
    assert.equal(device.online, false);
    await db.query("update public.playback_devices set online=true, last_seen=clock_timestamp() where user_id=$1", [users.alice]);
    await call("alice", "remove", { deviceId: devices.alice });
    await db.query("update public.playback_devices set revoked_at=clock_timestamp()-interval '31 days', last_seen=clock_timestamp()-interval '31 days' where user_id=$1", [users.alice]);
    const retention = (await db.query("select public.playback_retention_cleanup() as result")).rows[0].result;
    assert.equal(retention.removedDevices, 1);
    assert.equal((await db.query("select count(*)::int as n from public.playback_revoked_sessions where user_id=$1", [users.alice])).rows[0].n, 1);
    await db.query("delete from auth.sessions where id=$1", [sessions.alice]);
    await db.query("select public.playback_retention_cleanup() as result");
    assert.equal((await db.query("select count(*)::int as n from public.playback_revoked_sessions where user_id=$1", [users.alice])).rows[0].n, 0);
  } finally {
    await db.close();
  }
});

test("private Realtime authorization and remove-others fence sessions and expire the active lease", async () => {
  const { db, as, call, register } = await setup();
  try {
    const account = await register("alice");
    await register("alice2", "Alice phone");
    const claim = await call("alice", "claim", { snapshot: snapshot([track(1)], 0, 0, true) });
    await call("alice", "lease", { epoch: claim.state.ownerEpoch });
    const oldTopic = `playback:${users.alice}:${account.state.transportEpoch}`;
    const heard = async (who, topic) => (await as(who, "select topic from realtime.messages where topic=$1", [topic], topic)).rows.length;
    assert.ok(await heard("alice2", oldTopic));
    assert.equal(await heard("outsider", oldTopic), 0);
    await call("alice", "remove_others");
    assert.equal(await heard("alice2", oldTopic), 0, "a removed Auth session cannot join the rotated topic");
    await assert.rejects(call("alice2", "get"), /DEVICE_REVOKED|SESSION_EXPIRED/);
    const current = await call("alice", "get");
    assert.notEqual(current.state.transportEpoch, account.state.transportEpoch);
    assert.equal(current.state.activeDeviceId, devices.alice);
    assert.equal(current.state.playing, true);
    const [phone] = (await db.query("select revoked_at from public.playback_devices where user_id=$1 and device_id=$2", [users.alice, devices.alice2])).rows;
    assert.ok(phone.revoked_at, "remove-others revokes this account's other live session");
    await assert.rejects(call("alice2", "register", { name: "Alice phone", type: "mobile", platform: "iOS", appVersion: "1.1.2" }), /DEVICE_REVOKED/);
  } finally {
    await db.close();
  }
});
