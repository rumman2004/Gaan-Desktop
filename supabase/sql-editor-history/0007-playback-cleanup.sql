-- Migration 0007: server-side playback presence, lease and retention cleanup.
-- Run after 0006. The functions are intentionally not executable by API roles.

create or replace function public.playback_cleanup() returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
declare uid uuid; expired integer:=0; offlined integer:=0; timed_out integer:=0; c public.playback_commands;
begin
  -- A command is durable until the active renderer acknowledges or the server
  -- times it out. It must never remain pending after its target disappeared.
  for c in update public.playback_commands set status='failed',error_code='PLAYBACK_COMMAND_NOT_FOUND',acknowledged_at=clock_timestamp()
    where status='pending' and created_at<=clock_timestamp()-interval '20 seconds' returning * loop
    timed_out:=timed_out+1;
    perform public.playback_broadcast(c.user_id,'command',public.playback_receipt(c));
  end loop;

  update public.playback_devices set online=false
    where revoked_at is null and online and last_seen<=clock_timestamp()-interval '20 seconds';
  get diagnostics offlined=row_count;

  for uid in select user_id from public.playback_sessions where active_device_id is not null order by user_id loop
    if public.playback_expire(uid) then expired:=expired+1; end if;
  end loop;
  return jsonb_build_object('expiredSessions',expired,'offlineDevices',offlined,'timedOutCommands',timed_out,
    'serverMs',public.playback_now_ms());
end $$;

create or replace function public.playback_retention_cleanup() returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
declare removed_commands integer:=0; removed_devices integer:=0; removed_sessions integer:=0;
begin
  delete from public.playback_commands where created_at<clock_timestamp()-interval '7 days';
  get diagnostics removed_commands=row_count;
  delete from public.playback_devices d where d.revoked_at is not null
    and d.last_seen<clock_timestamp()-interval '30 days'
    and not exists(select 1 from public.playback_sessions s where s.user_id=d.user_id and s.active_device_id=d.device_id);
  get diagnostics removed_devices=row_count;
  -- A tombstone is no longer needed once Auth has discarded its session. Keep
  -- it while auth.sessions exists so a stale token cannot silently re-register.
  delete from public.playback_revoked_sessions r where not exists(select 1 from auth.sessions x where x.id=r.auth_session_id);
  get diagnostics removed_sessions=row_count;
  delete from public.playback_retired_instances r where not exists(
    select 1 from public.playback_devices d where d.user_id=r.user_id and d.device_id=r.device_id)
    or not exists(select 1 from auth.sessions x where x.id=r.auth_session_id);
  return jsonb_build_object('removedCommands',removed_commands,'removedDevices',removed_devices,
    'removedRevokedSessions',removed_sessions,'serverMs',public.playback_now_ms());
end $$;

revoke all on function public.playback_cleanup() from public,anon,authenticated;
revoke all on function public.playback_retention_cleanup() from public,anon,authenticated;

do $$
declare job_exists boolean:=false;
begin
  if to_regnamespace('cron') is null then
    raise warning 'Supabase pg_cron is unavailable: enable it, rerun migration 0007, and verify the gaan-playback-presence and gaan-playback-retention jobs before relying on server cleanup.';
    return;
  end if;
  execute 'select exists(select 1 from cron.job where jobname=$1)' into job_exists using 'gaan-playback-presence';
  if not job_exists then
    execute 'select cron.schedule($1,$2,$3)' using 'gaan-playback-presence','5 seconds','select public.playback_cleanup()';
  end if;
  execute 'select exists(select 1 from cron.job where jobname=$1)' into job_exists using 'gaan-playback-retention';
  if not job_exists then
    execute 'select cron.schedule($1,$2,$3)' using 'gaan-playback-retention','0 3 * * *','select public.playback_retention_cleanup()';
  end if;
end $$;
