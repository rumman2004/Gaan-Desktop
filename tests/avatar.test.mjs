import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import vm from "node:vm";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { build } from "esbuild";

const ROOT = path.resolve(import.meta.dirname, "..");
const require = createRequire(import.meta.url);
const UID_A = "11111111-1111-4111-8111-111111111111";
const UID_B = "22222222-2222-4222-8222-222222222222";

async function loadAvatarHelpers() {
  const outfile = path.join(ROOT, ".test-build", "avatar-helpers.mjs");
  await build({
    entryPoints: [path.join(ROOT, "src", "lib", "avatar.ts")],
    bundle: true,
    format: "esm",
    platform: "node",
    outfile,
  });
  return import(pathToFileURL(outfile).href);
}

async function loadAvatarImageHelpers() {
  const outfile = path.join(ROOT, ".test-build", "avatar-image-helpers.mjs");
  await build({
    entryPoints: [path.join(ROOT, "src", "lib", "avatarImage.ts")],
    bundle: true,
    format: "esm",
    platform: "node",
    outfile,
  });
  return import(pathToFileURL(outfile).href);
}

test("avatar path building, validation, URL cache-busting, and fallback initials", async () => {
  const av = await loadAvatarHelpers();

  assert.equal(av.avatarObjectPath(UID_A, "jpg"), `${UID_A}/avatar.jpg`);
  assert.equal(av.avatarObjectPath(UID_A, "webp"), `${UID_A}/avatar.webp`);
  assert.throws(() => av.avatarObjectPath("not-a-uuid", "jpg"));

  assert.equal(av.isValidAvatarPath(`${UID_A}/avatar.webp`, UID_A), true);
  assert.equal(av.isValidAvatarPath(`${UID_B}/avatar.webp`, UID_A), false);
  assert.equal(av.isValidAvatarPath(`${UID_A}/../${UID_B}/avatar.jpg`, UID_A), false);

  assert.equal(av.validateAvatarInput({ mimeType: "image/jpeg", fileName: "me.jpg", fileSize: 1024 }), null);
  assert.equal(av.validateAvatarInput({ mimeType: "image/png", fileName: "me.png", fileSize: 500_000 }), null);
  assert.equal(av.validateAvatarInput({ mimeType: "image/webp", fileName: "me.webp", fileSize: 1024 }), null);
  assert.match(av.validateAvatarInput({ mimeType: "image/gif", fileName: "anim.gif", fileSize: 1024 }) ?? "", /JPEG, PNG, or WebP/i);
  assert.match(av.validateAvatarInput({ mimeType: "image/jpeg", fileName: "huge.jpg", fileSize: 20 * 1024 * 1024 }) ?? "", /too large/i);
  assert.match(av.validateAvatarInput({ mimeType: "image/jpeg", fileName: "empty.jpg", fileSize: 0 }) ?? "", /empty/i);

  assert.equal(av.validateAvatarOutputSize(512 * 1024), null);
  assert.match(av.validateAvatarOutputSize(2 * 1024 * 1024 + 1) ?? "", /exceeds 2 MB/i);

  const url = av.avatarPublicUrl("https://hbzwisaftgjkcnnknhou.supabase.co", `${UID_A}/avatar.webp`, "2026-12-13T10:00:00Z");
  assert.equal(
    url,
    `https://hbzwisaftgjkcnnknhou.supabase.co/storage/v1/object/public/avatars/${UID_A}/avatar.webp?v=${Date.parse("2026-12-13T10:00:00Z")}`
  );
  assert.equal(av.avatarPublicUrl("https://hbzwisaftgjkcnnknhou.supabase.co", null, null), null);

  const fallback = av.avatarFor("account", "alice", "Alice");
  assert.equal(fallback.letter, "A");
  assert.match(fallback.color, /^#[0-9a-f]{6}$/i);
  assert.equal(av.avatarFor("guest", null, null).letter, "G");
});

test("avatarImage resizes crop to 512x512 and compresses under 2 MB", async () => {
  const imgMod = await loadAvatarImageHelpers();
  const prevDoc = globalThis.document;
  const prevUrl = globalThis.URL;
  const drawCalls = [];
  let createdCanvas = null;

  globalThis.URL = {
    ...prevUrl,
    createObjectURL: () => "blob:mock-preview",
    revokeObjectURL: () => {},
  };
  globalThis.document = {
    createElement: (tag) => {
      assert.equal(tag, "canvas");
      createdCanvas = {
        width: 0,
        height: 0,
        getContext: () => ({
          imageSmoothingEnabled: false,
          imageSmoothingQuality: "",
          drawImage: (...args) => drawCalls.push(args),
        }),
        toBlob: (cb, mime) => {
          cb({
            size: 42_000,
            type: mime,
            arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
          });
        },
      };
      return createdCanvas;
    },
  };

  try {
    const out = await imgMod.processAvatarCrop(
      { image: { id: "img" }, objectUrl: "blob:src", width: 1200, height: 800 },
      { originX: 200, originY: 0, size: 800 }
    );
    assert.equal(createdCanvas.width, 512);
    assert.equal(createdCanvas.height, 512);
    assert.equal(out.contentType, "image/webp");
    assert.equal(out.bytes.byteLength, 4);
    assert.deepEqual(drawCalls[0].slice(1), [200, 0, 800, 800, 0, 0, 512, 512]);
  } finally {
    globalThis.document = prevDoc;
    globalThis.URL = prevUrl;
  }
});

test("main-process avatar upload/remove handles success and failure without service role keys", async () => {
  const result = await build({
    entryPoints: [path.join(ROOT, "electron", "supabase.ts")],
    bundle: true,
    platform: "node",
    format: "cjs",
    write: false,
    logLevel: "silent",
    define: {
      "process.env.GAAN_SUPABASE_URL": JSON.stringify("https://hbzwisaftgjkcnnknhou.supabase.co"),
      "process.env.GAAN_SUPABASE_KEY": JSON.stringify("sb_publishable_test_key"),
    },
    plugins: [
      {
        name: "stub-electron-persist",
        setup(b) {
          b.onResolve({ filter: /^electron$|^\.\/persist$|^@supabase\/supabase-js$/ }, (a) => ({ path: a.path, namespace: "stub" }));
          b.onLoad({ filter: /.*/, namespace: "stub" }, (a) => ({
            contents:
              a.path === "electron"
                ? "module.exports = globalThis.__electronAvStub;"
                : a.path === "./persist"
                  ? "module.exports = globalThis.__persistAvStub;"
                  : "module.exports = globalThis.__supabaseAvStub;",
            loader: "js",
          }));
        },
      },
    ],
  });

  const dataStore = new Map();
  let uploadError = null;
  let removeError = null;
  const uploadedPaths = [];
  const removedPaths = [];
  const rpcCalls = [];

  const mockSupabaseClient = {
    auth: {
      onAuthStateChange: () => {},
      signInWithPassword: async () => ({
        data: {
          user: { id: UID_A },
          session: { user: { id: UID_A }, access_token: "tok", refresh_token: "ref", expires_at: Math.floor(Date.now() / 1000) + 3600 },
        },
        error: null,
      }),
    },
    storage: {
      from: (bucket) => {
        assert.equal(bucket, "avatars");
        return {
          upload: async (objectPath) => {
            if (uploadError) return { data: null, error: uploadError };
            uploadedPaths.push(objectPath);
            return { data: { path: objectPath }, error: null };
          },
          remove: async (paths) => {
            if (removeError) return { data: null, error: removeError };
            removedPaths.push(...paths);
            return { data: [], error: null };
          },
        };
      },
    },
    rpc: async (fn, args) => {
      rpcCalls.push({ fn, args });
      if (fn === "set_my_avatar") {
        return { data: { avatarPath: args.path, avatarUpdatedAt: "2026-12-13T10:15:00Z" }, error: null };
      }
      if (fn === "clear_my_avatar") {
        return { data: { avatarPath: null, avatarUpdatedAt: "2026-12-13T10:20:00Z" }, error: null };
      }
      return { data: null, error: null };
    },
  };

  const sandbox = {
    module: { exports: {} },
    exports: {},
    require,
    process: { env: { GAAN_SUPABASE_URL: "https://hbzwisaftgjkcnnknhou.supabase.co", GAAN_SUPABASE_KEY: "sb_publishable_test_key" } },
    console,
    Buffer,
    URL,
    setTimeout,
    clearTimeout,
    Uint8Array,
    ArrayBuffer,
    __electronAvStub: { app: { getPath: () => os.tmpdir() }, shell: { openExternal: async () => {} }, safeStorage: { isEncryptionAvailable: () => false } },
    __supabaseAvStub: { createClient: () => mockSupabaseClient },
    __persistAvStub: {
      readData: (k) => dataStore.get(k) ?? null,
      writeData: async (k, v) => {
        if (v == null) dataStore.delete(k);
        else dataStore.set(k, v);
      },
      dataDir: () => os.tmpdir(),
    },
  };
  sandbox.exports = sandbox.module.exports;
  vm.runInNewContext(result.outputFiles[0].text, sandbox);
  const auth = sandbox.module.exports;

  await auth.signIn("alice", "password123");

  // Upload failure
  uploadError = { message: "Bucket write failed" };
  await assert.rejects(() => auth.setAvatar(new Uint8Array([1, 2, 3]), "image/webp"), /Bucket write failed/);
  uploadError = null;

  // Upload success
  const afterSet = await auth.setAvatar(new Uint8Array([1, 2, 3, 4]), "image/webp");
  assert.equal(afterSet.avatarPath, `${UID_A}/avatar.webp`);
  assert.deepEqual(uploadedPaths, [`${UID_A}/avatar.webp`]);
  assert.equal(rpcCalls[0].fn, "set_my_avatar");
  assert.equal(rpcCalls[0].args?.path, `${UID_A}/avatar.webp`);

  // Remove failure
  removeError = { message: "Storage delete denied" };
  await assert.rejects(() => auth.removeAvatar(), /Storage delete denied/);
  removeError = null;

  // Remove success
  const afterRemove = await auth.removeAvatar();
  assert.equal(afterRemove.avatarPath, null);
  assert.ok(removedPaths.includes(`${UID_A}/avatar.webp`));
  assert.equal(rpcCalls[1].fn, "clear_my_avatar");
});

test("no service_role or Supabase secret key exists anywhere in Desktop client code", () => {
  const scanDirs = [path.join(ROOT, "src"), path.join(ROOT, "electron")];
  for (const dir of scanDirs) {
    const stack = [dir];
    while (stack.length) {
      const cur = stack.pop();
      for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
        if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
        const full = path.join(cur, entry.name);
        if (entry.isDirectory()) stack.push(full);
        else if (/\.(ts|tsx|js|mjs)$/.test(entry.name)) {
          const text = fs.readFileSync(full, "utf8");
          assert.doesNotMatch(text, /service_role/i, `unexpected service_role in ${path.relative(ROOT, full)}`);
          // Ignore the guard string check inside config.ts (startsWith("sb_secret_"))
          if (path.relative(ROOT, full) !== path.join("src", "lib", "config.ts")) {
            assert.doesNotMatch(text, /sb_secret_/, `unexpected sb_secret_ in ${path.relative(ROOT, full)}`);
          }
        }
      }
    }
  }
});
