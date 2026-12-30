-- ============================================================
-- ByTune cloud schema — paste into Supabase → SQL Editor → Run
-- ============================================================
-- Historical bootstrap reference only. Supabase CLI migrations and
-- BACKEND.md are now the source of truth for schema changes.
-- Previous SQL Editor scripts are archived in sql-editor-history/.

-- One row per user. The UNIQUE constraint is what guarantees no two
-- accounts can ever claim the same username (the app checks availability
-- first, but the database is the real gate). Usernames are stored lowercase
-- (case-insensitive uniqueness) and may contain a-z, 0-9, underscore and @.
-- Keep this in sync with USERNAME_RE in src/lib/account-validators.ts.
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text unique not null,
  created_at timestamptz not null default now(),
  constraint username_format check (username ~ '^[a-z0-9_@]{3,20}$')
);

create table if not exists public.user_data (
  user_id uuid not null references auth.users(id) on delete cascade,
  store_name text not null,
  payload jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, store_name)
);

alter table public.profiles enable row level security;
alter table public.user_data enable row level security;
alter table public.user_data replica identity default;

-- Note: migration 0012 adds public.user_data to the supabase_realtime publication
-- and creates private Realtime broadcast policies on realtime.messages for
-- topic 'gaan-sync:<auth.uid()>'.

create policy "username lookup is public"
  on public.profiles for select using (true);

create policy "insert own profile"
  on public.profiles for insert with check (auth.uid() = id);

-- One-time username claim / rename: a user may only ever edit their own row
-- (and cannot re-point the row at another user id). Username uniqueness is
-- still enforced by the UNIQUE constraint, not here.
create policy "update own profile"
  on public.profiles for update
  using (auth.uid() = id)
  with check (auth.uid() = id);

create policy "read own data"
  on public.user_data for select using (auth.uid() = user_id);

create policy "insert own data"
  on public.user_data for insert with check (auth.uid() = user_id);

create policy "update own data"
  on public.user_data for update using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
