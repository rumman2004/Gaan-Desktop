-- ============================================================
-- Migration 0012 — Realtime sync for public.user_data & private sync pings
-- ============================================================
-- Additive migration: enables Postgres Changes on public.user_data and allows
-- authenticated users to subscribe/broadcast sync_ping messages on their own
-- private topic 'gaan-sync:<auth.uid()>'. Never modifies "room members hear their room".
--
-- Rollback note:
--   drop policy if exists "user sync receives own ping" on realtime.messages;
--   drop policy if exists "user sync sends own ping" on realtime.messages;
--   do $$
--   begin
--     if exists (
--       select 1 from pg_publication_tables
--       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'user_data'
--     ) then
--       execute 'alter publication supabase_realtime drop table public.user_data';
--     end if;
--   end $$;

begin;

-- ---------------------------------------------------------------
-- 1. Add public.user_data to supabase_realtime publication idempotently
--    (graceful no-op under PGlite / local harnesses without supabase_realtime)
-- ---------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'user_data'
     ) then
    execute 'alter publication supabase_realtime add table public.user_data';
  end if;
end
$$;

-- Primary key (user_id, store_name) already satisfies RLS auth.uid() = user_id.
alter table public.user_data replica identity default;

-- ---------------------------------------------------------------
-- 2. Private broadcast policies for gaan-sync:<userId>
--    Matches 0002-rooms.sql conventions; leaves room policies untouched.
-- ---------------------------------------------------------------
drop policy if exists "user sync receives own ping" on realtime.messages;
create policy "user sync receives own ping" on realtime.messages
  for select to authenticated
  using (
    realtime.messages.extension = 'broadcast'
    and realtime.topic() = ('gaan-sync:' || (select auth.uid())::text)
  );

drop policy if exists "user sync sends own ping" on realtime.messages;
create policy "user sync sends own ping" on realtime.messages
  for insert to authenticated
  with check (
    realtime.messages.extension = 'broadcast'
    and realtime.topic() = ('gaan-sync:' || (select auth.uid())::text)
  );

commit;

-- ---------------------------------------------------------------
-- Post-apply verification queries (run in Supabase SQL Editor):
-- ---------------------------------------------------------------
-- 1. Expect 1 row for public.user_data in supabase_realtime:
-- select schemaname, tablename
-- from pg_publication_tables
-- where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'user_data';
--
-- 2. Expect 'd' (default) replica identity on public.user_data:
-- select relreplident from pg_class
-- where relnamespace = 'public'::regnamespace and relname = 'user_data';
--
-- 3. Expect both "user sync receives own ping" and "user sync sends own ping"
--    alongside "room members hear their room":
-- select policyname, cmd, roles
-- from pg_policies
-- where schemaname = 'realtime' and tablename = 'messages'
-- order by policyname;
