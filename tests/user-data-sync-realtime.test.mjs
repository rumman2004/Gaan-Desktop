import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const require = createRequire(import.meta.url);
const USER_ID = "11111111-1111-4111-8111-111111111111";

async function loadSyncHarness() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "GAAN-rtsync-"));
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL("../electron/sync.ts", import.meta.url))],
    bundle: true,
    platform: "node",
    format: "cjs",
    external: ["electron", "./persist", "./data-transition", "./supabase", "./stats"],
    write: false,
  });

  const storeFiles = new Map();
  const cloudRows = new Map();
  const channels = new Map();
  const sentPings = [];
  const setAuthTokens = [];
  const restoredEvents = [];
  let mode = "account";
  let authed = true;
  let token = "tok-1";

  const mockSupabase = {
    realtime: {
      setAuth: async (t) => {
        setAuthTokens.push(t);
      },
    },
    channel(topic, opts) {
      const ch = {
        topic,
        opts,
        handlers: [],
        on(type, filter, cb) {
          this.handlers.push({ type, filter, cb });
          return this;
        },
        subscribe(cb) {
          cb?.("SUBSCRIBED");
          return this;
        },
        async send(msg) {
          sentPings.push({ topic, msg });
          return "ok";
        },
      };
      channels.set(topic, ch);
      return ch;
    },
    async removeChannel(ch) {
      channels.delete(ch.topic);
      return "ok";
    },
    from(table) {
      assert.equal(table, "user_data");
      return {
        select(cols) {
          return {
            eq: async () => ({
              data: [...cloudRows.values()].map((r) =>
                cols === "store_name,updated_at"
                  ? { store_name: r.store_name, updated_at: r.updated_at }
                  : { ...r, payload: JSON.parse(JSON.stringify(r.payload)) }
              ),
              error: null,
            }),
          };
        },
        upsert(row) {
          const saved = { ...row, updated_at: "2026-12-30T15:00:01.250+00:00" };
          cloudRows.set(row.store_name, saved);
          return {
            select() {
              return {
                maybeSingle: async () => ({ data: { updated_at: saved.updated_at }, error: null }),
              };
            },
          };
        },
      };
    },
  };

  const module = { exports: {} };
  vm.runInNewContext(outputFiles[0].text, {
    module,
    exports: module.exports,
    console,
    Buffer,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    require(name) {
      if (name === "electron") return { app: { getPath: () => dir } };
      if (name.endsWith("/persist") || name === "./persist") {
        return {
          readData: (k) => (storeFiles.has(k) ? JSON.parse(JSON.stringify(storeFiles.get(k))) : null),
          writeData: async (k, v) => {
            if (v == null) storeFiles.delete(k);
            else storeFiles.set(k, JSON.parse(JSON.stringify(v)));
          },
          writeDataSync: (k, v) => {
            if (v == null) storeFiles.delete(k);
            else storeFiles.set(k, JSON.parse(JSON.stringify(v)));
          },
        };
      }
      if (name.endsWith("/data-transition") || name === "./data-transition") {
        return { serializeData: (fn) => Promise.resolve().then(fn) };
      }
      if (name.endsWith("/supabase") || name === "./supabase") {
        return {
          authenticatedUserId: () => (mode === "account" && authed ? USER_ID : null),
          getAccessToken: () => (mode === "account" && authed ? token : null),
          readProfile: () => ({ mode, userId: USER_ID }),
          sessionInfo: () => ({ mode, userId: mode === "account" ? USER_ID : null, username: "rumman", freshInstall: false }),
        };
      }
      if (name.endsWith("/stats") || name === "./stats") {
        return {
          HISTORY_STORE: "listening-history",
          flushSync() {},
          reloadStore() {},
          fitForSync: (p) => p,
        };
      }
      return require(name);
    },
  });

  const sync = module.exports;
  sync.bindClient(() => mockSupabase, () => (mode === "account" ? token : null));
  sync.bindRestoredNotifier((stores, seq) => restoredEvents.push({ stores, seq }));

  return {
    sync,
    storeFiles,
    cloudRows,
    channels,
    sentPings,
    setAuthTokens,
    restoredEvents,
    setMode: (next) => { mode = next; },
    setAuthed: (next) => { authed = next; },
    setToken: (next) => { token = next; },
    close: async () => {
      await sync.stopRealtimeSync();
      sync.stopLiveSync();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test("Realtime sync subscribes to user_data + private gaan-sync, suppresses own echo, and pulls remote sync_ping", async () => {
  const h = await loadSyncHarness();
  try {
    await h.sync.startRealtimeSync();
    assert.ok(h.channels.has(`user-data:${USER_ID}`), "postgres_changes channel created");
    const pingCh = h.channels.get(`gaan-sync:${USER_ID}`);
    assert.ok(pingCh, "sync_ping channel created");
    assert.equal(pingCh.opts?.config?.private, true);
    assert.equal(pingCh.opts?.config?.broadcast?.self, false);
    assert.deepEqual(h.setAuthTokens, ["tok-1"]);
    await new Promise((r) => setTimeout(r, 50));

    // Local write pushes after 1s debounce, stores server updated_at, and emits sync_ping
    h.storeFiles.set("library", { version: 1, state: { liked: [{ id: "song1", title: "S", artist: "A", duration: 180, thumb: "" }], playlists: [], history: [] } });
    h.sync.noteLocalWrite("library");
    await new Promise((r) => setTimeout(r, 1250));

    assert.equal(h.sentPings.length, 1);
    assert.equal(h.sentPings[0].topic, `gaan-sync:${USER_ID}`);
    assert.equal(h.sentPings[0].msg.event, "sync_ping");
    assert.equal(h.sentPings[0].msg.payload.store, "library");

    // Own postgres_changes echo with matching updated_at must NOT re-pull
    const dbCh = h.channels.get(`user-data:${USER_ID}`);
    const pgHandler = dbCh.handlers.find((x) => x.type === "postgres_changes").cb;
    pgHandler({ new: { store_name: "library", updated_at: "2026-12-30T15:00:01.250+00:00" } });
    await new Promise((r) => setTimeout(r, 350));
    assert.equal(h.restoredEvents.length, 0, "echo write did not trigger spurious restore");

    // Simulate Android pushing listening-history + sending sync_ping
    h.cloudRows.set("listening-history", {
      store_name: "listening-history",
      updated_at: "2026-12-30T15:00:05.000+00:00",
      payload: {
        version: 1,
        state: {
          buckets: [
            {
              month: "2026-12",
              tracks: { and1: { title: "From Android", artist: "Anirudh", thumb: "", ms: 120_000, plays: 1, lastAt: Date.now() } },
              artists: { anirudh: { name: "Anirudh", ms: 120_000, plays: 1 } },
              albums: {},
              hours: new Array(24).fill(0),
              days: { "2026-12-30": 120_000 },
            },
          ],
        },
      },
    });
    const pingHandler = pingCh.handlers.find((x) => x.type === "broadcast").cb;
    pingHandler({ payload: { store: "listening-history", at: Date.now() } });
    await new Promise((r) => setTimeout(r, 400));

    assert.equal(h.restoredEvents.length, 1);
    assert.deepEqual([...h.restoredEvents[0].stores], ["listening-history"]);
    assert.equal(h.storeFiles.get("listening-history").state.buckets[0].days["2026-12-30"], 120_000);

    // Token refresh updates realtime auth
    h.setToken("tok-2");
    await h.sync.refreshRealtimeAuth("tok-2");
    assert.equal(h.setAuthTokens.at(-1), "tok-2");

    // Sign out / guest mode stops channels cleanly
    h.setMode("guest");
    h.sync.resetSyncState();
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(h.channels.size, 0);
  } finally {
    await h.close();
  }
});

test("Background stats writes wait for the 30s cadence instead of pushing immediately", async () => {
  const h = await loadSyncHarness();
  try {
    await h.sync.startRealtimeSync();
    await new Promise((r) => setTimeout(r, 50));
    h.storeFiles.set("listening-history", { version: 1, state: { buckets: [] } });
    h.sync.noteLocalWrite("listening-history", h.sync.STATS_BACKGROUND_DEBOUNCE_MS);
    await new Promise((r) => setTimeout(r, 1250));
    assert.equal(h.sentPings.length, 0, "30s background stats write did not push early");
    assert.equal(h.sync.syncStatus().pending, 1, "background push remains scheduled");

    // Explicit flush/stop (no delay override) pulls deadline in to 1s and pushes
    h.sync.noteLocalWrite("listening-history");
    await new Promise((r) => setTimeout(r, 1250));
    assert.equal(h.sentPings.length, 1, "explicit stats write pushed promptly");
  } finally {
    await h.close();
  }
});

test("flushMetaSync preserves on-disk sync-meta and syncStatus reports expired sessions", async () => {
  const h = await loadSyncHarness();
  try {
    h.storeFiles.set("sync-meta", {
      lastUserId: USER_ID,
      stores: { "listening-history": { syncedAt: 1000, changedAt: 1000, remoteUpdatedAt: 900 } },
    });
    h.setAuthed(false);
    h.sync.markAuthBootSettled();
    const st = h.sync.syncStatus();
    assert.equal(st.state, "error");
    assert.match(st.lastError, /Session expired/i);

    h.sync.flushMetaSync();
    const saved = h.storeFiles.get("sync-meta");
    assert.equal(saved.lastUserId, USER_ID);
    assert.equal(saved.stores["listening-history"].remoteUpdatedAt, 900);
  } finally {
    await h.close();
  }
});
