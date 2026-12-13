import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const MIG_0002 = readFileSync(new URL("../supabase/sql-editor-history/0002-rooms.sql", import.meta.url), "utf8");
const MIG_0003 = readFileSync(new URL("../supabase/sql-editor-history/0003-display-names.sql", import.meta.url), "utf8");
const MIG_0006 = readFileSync(new URL("../supabase/archive/0006-playback-devices.sql", import.meta.url), "utf8");
const MIG_0007 = readFileSync(new URL("../supabase/archive/0007-playback-cleanup.sql", import.meta.url), "utf8");
const MIG_0009 = readFileSync(new URL("../supabase/archive/0009-playback-device-flags.sql", import.meta.url), "utf8");
const MIG_0010 = readFileSync(new URL("../supabase/migrations/0010-profile-avatars.sql", import.meta.url), "utf8");
const MIG_0011 = readFileSync(new URL("../supabase/migrations/0011-remove-playback-sync.sql", import.meta.url), "utf8");

const SUPABASE_PRELUDE = `
  create role anon nologin;
  create role authenticated nologin;
  grant usage on schema public to anon, authenticated;
  alter default privileges in schema public grant all on tables to anon, authenticated;

  create schema auth;
  create table auth.users (id uuid primary key);
  create table auth.sessions (id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create function auth.jwt() returns jsonb language sql stable as
    $$ select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb) $$;
  grant usage on schema auth to anon, authenticated;

  create schema realtime;
  create table realtime.messages (
    id bigserial primary key, topic text not null, extension text not null,
    payload jsonb, event text, private boolean
  );
  alter table realtime.messages enable row level security;
  grant usage on schema realtime to authenticated;
  grant select on realtime.messages to authenticated;
  create function realtime.topic() returns text language sql stable as
    $$ select current_setting('realtime.topic', true) $$;
  create function realtime.send(payload jsonb, event text, topic text, private boolean default true) returns void
    language sql as $$
      insert into realtime.messages (topic, extension, payload, event, private)
      values (topic, 'broadcast', payload, event, private)
    $$;

  create schema storage;
  create table storage.buckets (
    id text primary key,
    name text not null,
    public boolean default false,
    file_size_limit bigint,
    allowed_mime_types text[]
  );
  create table storage.objects (
    id uuid primary key default gen_random_uuid(),
    bucket_id text not null references storage.buckets(id),
    name text not null
  );
  alter table storage.objects enable row level security;
  grant usage on schema storage to anon, authenticated;
  grant select on storage.buckets to anon, authenticated;
  grant select, insert, update, delete on storage.objects to authenticated;
  grant select on storage.objects to anon;
  create function storage.foldername(name text) returns text[] language sql immutable as
    $$ select string_to_array(trim(both '/' from name), '/') $$;

  create table public.profiles (
    id uuid primary key references auth.users(id) on delete cascade,
    username text unique not null,
    created_at timestamptz not null default now()
  );
  alter table public.profiles enable row level security;
  create policy "username lookup is public" on public.profiles for select using (true);
  create policy "insert own profile" on public.profiles for insert with check (auth.uid() = id);
  create policy "update own profile" on public.profiles for update using (auth.uid() = id) with check (auth.uid() = id);

  create table public.user_data (
    user_id uuid not null references auth.users(id) on delete cascade,
    store_name text not null,
    payload jsonb not null,
    updated_at timestamptz not null default now(),
    primary key (user_id, store_name)
  );
`;

const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";

async function asUser(db, userId, fn) {
  await db.exec("begin");
  try {
    if (userId) {
      await db.exec(`set local role authenticated; select set_config('request.jwt.claim.sub', '${userId}', true);`);
    } else {
      await db.exec(`set local role anon; select set_config('request.jwt.claim.sub', '', true);`);
    }
    const res = await fn();
    await db.exec("commit");
    return res;
  } catch (err) {
    await db.exec("rollback");
    throw err;
  }
}

test("0010-profile-avatars installs cleanly, enforces owner storage & RPC checks, and feeds Rooms without exposing emails", async () => {
  const db = new PGlite();
  await db.exec(SUPABASE_PRELUDE);
  await db.query("insert into auth.users (id) values ($1), ($2)", [ALICE, BOB]);
  await db.query("insert into public.profiles (id, username) values ($1, 'alice'), ($2, 'bob')", [ALICE, BOB]);
  await db.exec(MIG_0002);
  await db.exec(MIG_0003);
  await db.exec(MIG_0010);
  // Idempotent re-run
  await db.exec(MIG_0010);

  const bucketRes = await db.query("select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'avatars'");
  assert.equal(bucketRes.rows.length, 1);
  assert.equal(bucketRes.rows[0].public, true);
  assert.equal(Number(bucketRes.rows[0].file_size_limit), 2097152);
  assert.deepEqual(bucketRes.rows[0].allowed_mime_types, ["image/jpeg", "image/png", "image/webp"]);

  // Owner upload allowed; cross-user upload & overwrite denied
  await asUser(db, ALICE, async () => {
    await db.query("insert into storage.objects (bucket_id, name) values ('avatars', $1)", [`${ALICE}/avatar.webp`]);
    const res = await db.query("select public.set_my_avatar($1) as info", [`${ALICE}/avatar.webp`]);
    assert.equal(res.rows[0].info.avatarPath, `${ALICE}/avatar.webp`);
  });

  await assert.rejects(
    asUser(db, BOB, () =>
      db.query("insert into storage.objects (bucket_id, name) values ('avatars', $1)", [`${ALICE}/avatar.jpg`])
    )
  );
  await assert.rejects(
    asUser(db, BOB, () => db.query("select public.set_my_avatar($1)", [`${ALICE}/avatar.webp`]))
  );
  await assert.rejects(
    asUser(db, null, () => db.query("select public.set_my_avatar($1)", [`${ALICE}/avatar.webp`]))
  );
  await assert.rejects(
    asUser(db, ALICE, () => db.query("select public.set_my_avatar($1)", [`${ALICE}/../other/avatar.jpg`]))
  );

  // Room members receive avatarPath & avatarUpdatedAt, with no emails
  const room = await asUser(db, ALICE, async () => {
    const r = await db.query("select public.room_create() as state");
    return r.rows[0].state;
  });
  assert.equal(room.members[0].avatarPath, `${ALICE}/avatar.webp`);
  assert.equal(typeof room.members[0].avatarUpdatedAt, "number");
  assert.equal("email" in room.members[0], false);

  // Clearing clears avatar_path & broadcasts to room
  await asUser(db, ALICE, async () => {
    const cleared = await db.query("select public.clear_my_avatar() as info");
    assert.equal(cleared.rows[0].info.avatarPath, null);
  });
  const prof = await db.query("select avatar_path from public.profiles where id = $1", [ALICE]);
  assert.equal(prof.rows[0].avatar_path, null);
});

test("0011-remove-playback-sync drops all 27 playback_* functions, 5 tables, and playback Realtime policy while keeping Rooms & user tables untouched", async () => {
  const db = new PGlite();
  await db.exec(SUPABASE_PRELUDE);
  await db.exec(MIG_0002);
  await db.exec(MIG_0003);
  await db.exec(MIG_0006);
  await db.exec(MIG_0007);
  await db.exec(MIG_0009);
  await db.exec(MIG_0010);

  await db.exec(MIG_0011);
  // Idempotent re-run
  await db.exec(MIG_0011);

  const tablesLeft = await db.query(
    "select tablename from pg_tables where schemaname = 'public' and tablename like 'playback\\_%' escape '\\'"
  );
  assert.equal(tablesLeft.rows.length, 0);

  const funcsLeft = await db.query(
    "select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and proname like 'playback\\_%' escape '\\'"
  );
  assert.equal(funcsLeft.rows.length, 0);

  const policiesLeft = await db.query(
    "select policyname from pg_policies where schemaname = 'realtime' and tablename = 'messages' order by policyname"
  );
  assert.deepEqual(
    policiesLeft.rows.map((r) => r.policyname),
    ["room members hear their room"]
  );

  const keptTables = await db.query(
    "select tablename from pg_tables where schemaname = 'public' and tablename in ('profiles','user_data','rooms','room_members','display_names') order by tablename"
  );
  assert.equal(keptTables.rows.length, 5);
});
