-- ============================================================
-- Migration 0011 — Remove multi-device playback sync backend objects
-- ============================================================
-- DESTRUCTIVE MIGRATION — APPLY ONLY AFTER BOTH UPDATED DESKTOP AND MOBILE
-- BUILDS ARE RELEASED AND INSTALLED.
--
-- Pre-drop export / backup note (run manually BEFORE applying if audit archival
-- of existing playback registrations/sessions is desired):
--   \copy (select * from public.playback_devices) to 'playback_devices_backup.csv' csv header;
--   \copy (select * from public.playback_sessions) to 'playback_sessions_backup.csv' csv header;
--   \copy (select * from public.playback_commands) to 'playback_commands_backup.csv' csv header;
--   \copy (select * from public.playback_revoked_sessions) to 'playback_revoked_sessions_backup.csv' csv header;
--   \copy (select * from public.playback_retired_instances) to 'playback_retired_instances_backup.csv' csv header;
-- Also take an encrypted Supabase database backup snapshot before running.
--
-- Rollback note:
-- To restore multi-device playback sync if ever needed, re-apply the preserved
-- archive scripts in order:
--   1. supabase/archive/0006-playback-devices.sql
--   2. supabase/archive/0007-playback-cleanup.sql
--   3. supabase/archive/0009-playback-device-flags.sql

begin;

-- ---------------------------------------------------------------
-- 1. Unschedule playback cron jobs by name (leave pg_cron & other jobs intact)
-- ---------------------------------------------------------------
do $$
declare
  v_job_id bigint;
begin
  if to_regclass('cron.job') is not null then
    for v_job_id in
      select jobid from cron.job
      where jobname in ('gaan-playback-presence', 'gaan-playback-retention')
    loop
      perform cron.unschedule(v_job_id);
    end loop;
  end if;
end
$$;

-- ---------------------------------------------------------------
-- 2. Drop the playback Realtime broadcast policy ONLY
--    (never touch "room members hear their room")
-- ---------------------------------------------------------------
drop policy if exists "playback devices receive own state" on realtime.messages;

-- ---------------------------------------------------------------
-- 3. Drop all 27 playback_* functions (explicit signatures, RESTRICT, no CASCADE)
-- ---------------------------------------------------------------
do $$
begin
  if to_regclass('public.playback_commands') is not null then
    drop function if exists public.playback_receipt(public.playback_commands) restrict;
  end if;
  if to_regclass('public.playback_sessions') is not null then
    drop function if exists public.playback_position(public.playback_sessions, bigint) restrict;
  end if;
end
$$;
drop function if exists public.playback_request(uuid, uuid, text, jsonb, uuid) restrict;
drop function if exists public.playback_topic_ok(text) restrict;
drop function if exists public.playback_cleanup() restrict;
drop function if exists public.playback_retention_cleanup() restrict;
drop function if exists public.playback_reduce(uuid, jsonb) restrict;
drop function if exists public.playback_store_snapshot(uuid, jsonb) restrict;
drop function if exists public.playback_expire(uuid) restrict;
drop function if exists public.playback_release(uuid) restrict;
drop function if exists public.playback_finish_pending(uuid, text, text) restrict;
drop function if exists public.playback_broadcast(uuid, text, jsonb) restrict;
drop function if exists public.playback_response(uuid) restrict;
drop function if exists public.playback_devices_json(uuid) restrict;
drop function if exists public.playback_state(uuid) restrict;
drop function if exists public.playback_slice(jsonb, integer, integer) restrict;
drop function if exists public.playback_now_ms() restrict;
drop function if exists public.playback_auth_live(uuid, uuid) restrict;
drop function if exists public.playback_session_id() restrict;
drop function if exists public.playback_snapshot_ok(jsonb) restrict;
drop function if exists public.playback_queue_ok(jsonb) restrict;
drop function if exists public.playback_track_ok(jsonb) restrict;
drop function if exists public.playback_uuid_ok(jsonb) restrict;
drop function if exists public.playback_text_ok(jsonb, integer, integer) restrict;
drop function if exists public.playback_number_ok(jsonb, numeric, numeric, boolean) restrict;
drop function if exists public.playback_keys_ok(jsonb, text[]) restrict;
drop function if exists public.playback_fail(text) restrict;

-- ---------------------------------------------------------------
-- 4. Drop the 5 playback_* tables in dependency order (RESTRICT, no CASCADE)
-- ---------------------------------------------------------------
drop table if exists public.playback_retired_instances restrict;
drop table if exists public.playback_revoked_sessions restrict;
drop table if exists public.playback_commands restrict;
drop table if exists public.playback_sessions restrict;
drop table if exists public.playback_devices restrict;

commit;

-- ---------------------------------------------------------------
-- Post-drop verification queries (run after applying 0011):
-- ---------------------------------------------------------------
-- Expect 0 rows:
-- select tablename from pg_tables
-- where schemaname = 'public' and tablename like 'playback\_%' escape '\';
--
-- select proname from pg_proc p
-- join pg_namespace n on n.oid = p.pronamespace
-- where n.nspname = 'public' and proname like 'playback\_%' escape '\';
--
-- select policyname from pg_policies
-- where schemaname = 'realtime' and tablename = 'messages'
--   and policyname = 'playback devices receive own state';
--
-- Expect all remaining tables/policies intact (rooms, room_members, profiles,
-- display_names, user_data, ai_pool_config, ai_providers, "room members hear their room"):
-- select tablename from pg_tables
-- where schemaname = 'public'
--   and tablename in ('profiles', 'display_names', 'user_data', 'rooms', 'room_members', 'ai_pool_config', 'ai_providers')
-- order by tablename;
--
-- select proname from pg_proc p
-- join pg_namespace n on n.oid = p.pronamespace
-- where n.nspname = 'public' and proname = 'room_topic_ok';
