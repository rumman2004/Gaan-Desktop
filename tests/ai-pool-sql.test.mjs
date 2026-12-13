import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const migration = readFileSync(
  new URL("../supabase/sql-editor-history/0008-ai-provider-pool.sql", import.meta.url),
  "utf8",
);
const ALICE = "00000000-0000-4000-8000-00000000000a";

async function database({ seedLegacySettings = false } = {}) {
  const db = new PGlite();
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create role service_role nologin bypassrls;
    grant usage on schema public to anon, authenticated, service_role;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create function auth.role() returns text language sql stable as
      $$ select current_setting('request.jwt.claim.role', true) $$;
    create schema vault;
    create table vault.secrets (
      id uuid primary key default gen_random_uuid(),
      name text not null,
      description text,
      secret text not null
    );
    create view vault.decrypted_secrets as
      select id, name, description, secret as decrypted_secret from vault.secrets;
    create function vault.create_secret(text, text, text, uuid default null) returns uuid
      language plpgsql as $$
      declare result uuid;
      begin
        insert into vault.secrets (secret, name, description)
        values ($1, $2, $3) returning id into result;
        return result;
      end
      $$;
    create table public.user_data (
      user_id uuid not null,
      store_name text not null,
      payload jsonb not null
    );
    insert into auth.users values ('${ALICE}');
  `);
  if (seedLegacySettings) {
    await db.query(
      `insert into public.user_data (user_id, store_name, payload)
       values ($1, 'settings', $2::jsonb), ($1, 'library', $2::jsonb)`,
      [
        ALICE,
        JSON.stringify({
          state: {
            theme: "dark",
            geminiApiKey: "test-secret",
            groqApiKey: "test-secret",
            nvidiaApiKey: "test-secret",
            openrouterApiKey: "test-secret",
            cohereApiKey: "test-secret",
            openaiApiKey: "test-secret",
          },
          version: 1,
        }),
      ],
    );
  }
  await db.exec(migration);
  return db;
}

test("migration removes only legacy keys from settings and protects later uploads", async () => {
  const db = await database({ seedLegacySettings: true });

  const [settings, library] = (
    await db.query(
      "select store_name, payload from public.user_data order by store_name desc",
    )
  ).rows;
  assert.deepEqual(settings.payload, { state: { theme: "dark" }, version: 1 });
  assert.equal(library.payload.state.geminiApiKey, "test-secret");

  await db.query(
    `insert into public.user_data (user_id, store_name, payload)
     values ($1, 'settings', $2::jsonb)`,
    [ALICE, JSON.stringify({ state: { theme: "light", openaiApiKey: "new-secret" } })],
  );
  const [futureSettings] = (
    await db.query(
      "select payload from public.user_data where store_name = 'settings' order by ctid desc limit 1",
    )
  ).rows;
  assert.deepEqual(futureSettings.payload, { state: { theme: "light" } });

  await db.exec(migration);
  const [rerunSettings] = (
    await db.query("select payload from public.user_data where store_name = 'settings' limit 1")
  ).rows;
  assert.deepEqual(rerunSettings.payload, { state: { theme: "dark" }, version: 1 });
});

test("ordinary API roles cannot read the pool and only authenticated users can reserve their own quota", async () => {
  const db = await database();
  const tables = [
    "admin_users",
    "ai_pool_config",
    "provider_defaults",
    "provider_free_models",
    "ai_quota_groups",
    "ai_providers",
    "ai_user_usage",
    "track_tags",
    "tag_queue",
  ];
  for (const table of tables) {
    const [{ relrowsecurity }] = (
      await db.query(
        "select relrowsecurity from pg_class where oid = $1::regclass",
        [`public.${table}`],
      )
    ).rows;
    assert.equal(relrowsecurity, true, `${table} has RLS`);
    await assert.rejects(db.exec(`set role anon; select * from public.${table}; reset role;`));
  }

  await db.exec(`insert into public.admin_users (user_id) values ('${ALICE}')`);
  await db.query(
    "select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claim.role', 'authenticated', false)",
    [ALICE],
  );
  await db.exec("set role authenticated");
  try {
    assert.equal((await db.query("select public.is_admin() as allowed")).rows[0].allowed, true);
    assert.equal((await db.query("select public.reserve_ai_user_request() as reserved")).rows[0].reserved, false);
    await assert.rejects(db.query("select * from public.pool_pick()"));
    await assert.rejects(db.query("select public.tag_queue_claim(1, 1000)"));
  } finally {
    await db.exec("reset role");
  }

  await db.exec("update public.ai_pool_config set enabled = true");
  await db.exec("set role authenticated");
  try {
    assert.equal((await db.query("select public.reserve_ai_user_request() as reserved")).rows[0].reserved, true);
    assert.equal((await db.query("select public.reserve_ai_user_request() as reserved")).rows[0].reserved, true);
  } finally {
    await db.exec("reset role");
  }
});

test("provider secrets stay in Vault and pool selection enforces the reviewed catalog", async () => {
  const db = await database();
  await db.exec(`
    insert into public.provider_defaults
      (provider_kind, base_url, request_format, starting_rpm, starting_rpd, source_url, verified_on)
    values ('openai', 'https://api.example.test/v1', 'openai_chat', 10, 100, 'https://docs.example.test', current_date);
    insert into public.provider_free_models
      (provider_kind, model, source_url, verified_on)
    values ('openai', 'example-free-model', 'https://docs.example.test', current_date);
    update public.ai_pool_config set enabled = true;
  `);
  await db.query(
    "select set_config('request.jwt.claim.role', 'service_role', false)",
  );
  await db.exec("set role service_role");
  let providerId;
  let secretId;
  try {
    await assert.rejects(
      db.query(
        `select public.ai_pool_add_provider(
          'Unapproved provider', 'openai', 'https://api.example.test/v1',
          'not-in-catalog', 'non-production-test-key'
        )`,
      ),
      /not approved/,
    );
    providerId = (
      await db.query(
        `select public.ai_pool_add_provider(
          'QA provider', 'openai', 'https://api.example.test/v1',
          'example-free-model', 'non-production-test-key'
        ) as id`,
      )
    ).rows[0].id;

    const [storedProvider] = (
      await db.query("select vault_secret_id, validation_status, enabled from public.ai_providers where id = $1", [providerId])
    ).rows;
    secretId = storedProvider.vault_secret_id;
    assert.equal(storedProvider.validation_status, "pending");
    assert.equal(storedProvider.enabled, false);
    assert.equal(
      (await db.query("select count(*)::int as count from public.ai_providers where to_jsonb(ai_providers)::text like '%non-production-test-key%'")).rows[0].count,
      0,
    );

    await db.query(
      "update public.ai_providers set enabled = true, validation_status = 'valid' where id = $1",
      [providerId],
    );
    const picked = await db.query("select * from public.pool_pick()");
    assert.equal(picked.rows.length, 1);
    assert.equal(picked.rows[0].provider_id, providerId);
    assert.equal(picked.rows[0].api_key, "non-production-test-key");

    assert.equal(
      (await db.query("select public.ai_pool_remove_provider($1) as removed", [providerId])).rows[0].removed,
      true,
    );
  } finally {
    await db.exec("reset role");
  }
  assert.equal(
    (await db.query("select count(*)::int as count from vault.secrets where id = $1", [secretId])).rows[0].count,
    0,
  );
});

test("tag queue claims are idempotent, lease-reclaimable, and token-budget bounded", async () => {
  const db = await database();
  await db.exec(`
    update public.ai_pool_config set enabled = true;
    insert into public.track_tags (track_ref, schema_version, tags, confidence, provenance)
      values ('yt:AAAAAAAAAAA', 1, '["mood:calm"]', 0.6, 'ai');
    insert into public.tag_queue (track_ref, schema_version, estimated_tokens)
      values ('yt:AAAAAAAAAAA', 1, 8000), ('yt:BBBBBBBBBBB', 1, 7000), ('yt:CCCCCCCCCCC', 1, 6000)
      on conflict (track_ref, schema_version) do nothing;
    insert into public.tag_queue (track_ref, schema_version, estimated_tokens)
      values ('yt:AAAAAAAAAAA', 1, 20000)
      on conflict (track_ref, schema_version) do nothing;
  `);
  assert.equal(
    (await db.query("select jsonb_array_length(tags) as count from public.track_tags where track_ref = 'yt:AAAAAAAAAAA'")).rows[0].count,
    1,
  );
  assert.equal(
    (await db.query("select count(*)::int as count from public.tag_queue where track_ref = 'yt:AAAAAAAAAAA'")).rows[0].count,
    1,
  );

  await db.query("select set_config('request.jwt.claim.role', 'service_role', false)");
  await db.exec("set role service_role");
  try {
    const claimed = await db.query("select track_ref, attempt_count, estimated_tokens from public.tag_queue_claim(10, 15000)");
    assert.deepEqual(claimed.rows.map((row) => row.track_ref), ["yt:AAAAAAAAAAA", "yt:BBBBBBBBBBB"]);
    assert.deepEqual(claimed.rows.map((row) => row.attempt_count), [1, 1]);

    await db.exec(`
      update public.tag_queue
      set lease_expires_at = now() - interval '1 second'
      where track_ref = 'yt:AAAAAAAAAAA'
    `);
    const reclaimed = await db.query("select track_ref, attempt_count from public.tag_queue_claim(1, 8000)");
    assert.deepEqual(reclaimed.rows, [{ track_ref: "yt:AAAAAAAAAAA", attempt_count: 2 }]);
  } finally {
    await db.exec("reset role");
  }
});

test("retention cleanup expires old quota and terminal queue rows only", async () => {
  const db = await database();
  await db.exec(`
    insert into public.ai_user_usage (user_id, usage_day)
      values ('${ALICE}', (now() at time zone 'UTC')::date - 40),
             ('${ALICE}', (now() at time zone 'UTC')::date);
    insert into public.tag_queue (track_ref, schema_version, status, updated_at)
      values ('yt:AAAAAAAAAAA', 1, 'completed', now() - interval '100 days'),
             ('yt:BBBBBBBBBBB', 1, 'pending', now() - interval '100 days');
  `);
  const [result] = (
    await db.query("select public.ai_pool_retention_cleanup() as cleanup")
  ).rows;
  assert.deepEqual(result.cleanup, { removedUsageRows: 1, removedQueueRows: 1 });
  assert.equal((await db.query("select count(*)::int as count from public.ai_user_usage")).rows[0].count, 1);
  assert.equal((await db.query("select count(*)::int as count from public.tag_queue")).rows[0].count, 1);
});
