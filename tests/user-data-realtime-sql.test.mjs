import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const MIG_0002 = readFileSync(new URL("../supabase/sql-editor-history/0002-rooms.sql", import.meta.url), "utf8");
const MIG_0010 = readFileSync(new URL("../supabase/migrations/0010-profile-avatars.sql", import.meta.url), "utf8");
const MIG_0012 = readFileSync(new URL("../supabase/migrations/0012-user-data-realtime.sql", import.meta.url), "utf8");

const PRELUDE = `
  create role anon nologin;
  create role authenticated nologin;
  grant usage on schema public to anon, authenticated;
  alter default privileges in schema public grant all on tables to anon, authenticated;

  create schema auth;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated;

  create schema realtime;
  create table realtime.messages (
    id bigserial primary key, topic text not null, extension text not null,
    payload jsonb, event text, private boolean
  );
  alter table realtime.messages enable row level security;
  grant usage on schema realtime to authenticated;
  grant select, insert on realtime.messages to authenticated;
  grant usage, select on sequence realtime.messages_id_seq to authenticated;
  create function realtime.topic() returns text language sql stable as
    $$ select current_setting('realtime.topic', true) $$;
  create function realtime.send(payload jsonb, event text, topic text, private boolean default true) returns void
    language sql as $$
      insert into realtime.messages (topic, extension, payload, event, private)
      values (topic, 'broadcast', payload, event, private)
    $$;

  create schema storage;
  create table storage.buckets (
    id text primary key, name text not null, public boolean default false,
    file_size_limit bigint, allowed_mime_types text[]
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
  alter table public.user_data enable row level security;
  create policy "read own data" on public.user_data for select using (auth.uid() = user_id);
  create policy "insert own data" on public.user_data for insert with check (auth.uid() = user_id);
  create policy "update own data" on public.user_data for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
`;

const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";

async function asUser(db, userId, topic, fn) {
  await db.exec("begin");
  try {
    if (userId) {
      await db.exec(
        `set local role authenticated;
         select set_config('request.jwt.claim.sub', '${userId}', true),
                set_config('realtime.topic', '${topic}', true);`
      );
    } else {
      await db.exec(
        `set local role anon;
         select set_config('request.jwt.claim.sub', '', true),
                set_config('realtime.topic', '${topic}', true);`
      );
    }
    const res = await fn();
    await db.exec("commit");
    return res;
  } catch (err) {
    await db.exec("rollback");
    throw err;
  }
}

test("0012-user-data-realtime installs idempotently, gates gaan-sync:<uid> by owner, and leaves Rooms & tables intact", async () => {
  const db = new PGlite();
  try {
    await db.exec(PRELUDE);
    await db.query("insert into auth.users (id) values ($1), ($2)", [ALICE, BOB]);
    await db.query("insert into public.profiles (id, username) values ($1, 'alice'), ($2, 'bob')", [ALICE, BOB]);
    await db.exec(MIG_0002);
    await db.exec(MIG_0010);

    // PGlite has no supabase_realtime publication by default: 0012 must succeed cleanly.
    await db.exec(MIG_0012);
    // Re-running 0012 must be idempotent.
    await db.exec(MIG_0012);

    // Also verify publication branch when supabase_realtime exists.
    await db.exec("create publication supabase_realtime;");
    await db.exec(MIG_0012);
    await db.exec(MIG_0012);

    const pubRows = await db.query(
      "select schemaname, tablename from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'user_data'"
    );
    assert.equal(pubRows.rows.length, 1);

    const repl = await db.query(
      "select relreplident from pg_class where relnamespace = 'public'::regnamespace and relname = 'user_data'"
    );
    assert.equal(repl.rows[0].relreplident, "d");

    const aliceTopic = `gaan-sync:${ALICE}`;
    const bobTopic = `gaan-sync:${BOB}`;

    // Alice can send and read her own private sync_ping topic.
    await asUser(db, ALICE, aliceTopic, async () => {
      await db.query(
        "insert into realtime.messages (topic, extension, payload, event, private) values ($1, 'broadcast', '{\"store\":\"library\"}', 'sync_ping', true)",
        [aliceTopic]
      );
      const readOwn = await db.query("select topic, event from realtime.messages where topic = $1", [aliceTopic]);
      assert.equal(readOwn.rows.length, 1);
      assert.equal(readOwn.rows[0].event, "sync_ping");
    });

    // Bob cannot read or send to Alice's topic.
    await asUser(db, BOB, aliceTopic, async () => {
      const readAlice = await db.query("select topic from realtime.messages where topic = $1", [aliceTopic]);
      assert.equal(readAlice.rows.length, 0);
    });
    await assert.rejects(
      asUser(db, BOB, aliceTopic, () =>
        db.query(
          "insert into realtime.messages (topic, extension, payload, event, private) values ($1, 'broadcast', '{}', 'sync_ping', true)",
          [aliceTopic]
        )
      ),
      /row-level security/i
    );

    // Anon cannot read or send to Alice's or Bob's topic.
    await assert.rejects(
      asUser(db, null, aliceTopic, () => db.query("select topic from realtime.messages where topic = $1", [aliceTopic])),
      /permission denied/i
    );
    await assert.rejects(
      asUser(db, null, bobTopic, () =>
        db.query(
          "insert into realtime.messages (topic, extension, payload, event, private) values ($1, 'broadcast', '{}', 'sync_ping', true)",
          [bobTopic]
        )
      ),
      /permission denied/i
    );

    // Existing room policy and tables remain intact.
    const policies = await db.query(
      "select policyname from pg_policies where schemaname = 'realtime' and tablename = 'messages' order by policyname"
    );
    assert.deepEqual(
      policies.rows.map((r) => r.policyname),
      ["room members hear their room", "user sync receives own ping", "user sync sends own ping"]
    );

    const tables = await db.query(
      "select tablename from pg_tables where schemaname = 'public' and tablename in ('profiles','user_data','rooms','room_members') order by tablename"
    );
    assert.equal(tables.rows.length, 4);
  } finally {
    await db.close();
  }
});
