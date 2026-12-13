-- Run after 0006. An unowned playback session must return active=false, not NULL.
create or replace function public.playback_devices_json(p_user uuid) returns jsonb
language sql volatile security definer set search_path=pg_catalog,public as $$
  select coalesce(jsonb_agg(jsonb_build_object('deviceId',d.device_id,'instanceId',d.instance_id,'name',d.name,
    'type',d.device_type,'platform',d.platform,'appVersion',d.app_version,
    'lastSeenMs',(extract(epoch from d.last_seen)*1000)::bigint,
    'online',d.online and d.last_seen>clock_timestamp()-interval '20 seconds' and public.playback_auth_live(d.user_id,d.auth_session_id),
    'active',coalesce(d.device_id=s.active_device_id and d.instance_id=s.active_instance_id,false),'volume',d.volume,'muted',d.muted)
    order by d.created_at,d.device_id),'[]'::jsonb)
  from public.playback_devices d join public.playback_sessions s on s.user_id=d.user_id
  where d.user_id=p_user and d.revoked_at is null
$$;
