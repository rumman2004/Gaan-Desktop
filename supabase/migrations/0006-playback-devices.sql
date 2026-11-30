-- Migration 0006: account playback. Run after 0001-0005, then run 0007.
-- Auth, backup and Rooms retain their existing contracts. Only playback_request
-- and the boolean Realtime policy predicate are callable by authenticated users.

create table if not exists public.playback_devices (
  user_id uuid not null references auth.users(id) on delete cascade,
  device_id uuid not null,
  instance_id uuid not null,
  auth_session_id uuid not null,
  name text not null check (length(name) between 1 and 64 and name=btrim(name) and name !~ '[[:cntrl:]]'),
  device_type text not null check (device_type in ('desktop','mobile','web')),
  platform text not null,
  app_version text not null,
  volume double precision not null default 0.8 check (volume between 0 and 1),
  muted boolean not null default false,
  online boolean not null default true,
  last_seen timestamptz not null default clock_timestamp(),
  revoked_at timestamptz,
  rate_window timestamptz not null default clock_timestamp(),
  rate_count integer not null default 0,
  created_at timestamptz not null default clock_timestamp(),
  primary key (user_id,device_id)
);
create index if not exists playback_devices_session_idx on public.playback_devices(user_id,auth_session_id);

create table if not exists public.playback_sessions (
  user_id uuid primary key references auth.users(id) on delete cascade,
  active_device_id uuid,
  active_instance_id uuid,
  owner_epoch bigint not null default 0 check (owner_epoch>=0),
  seq bigint not null default 0 check (seq>=0),
  lease_until timestamptz,
  lease_acquired boolean not null default false,
  ownership_changed_at timestamptz not null default clock_timestamp(),
  blocked_device_id uuid,
  blocked_instance_id uuid,
  blocked_epoch bigint,
  blocked_until timestamptz,
  transport_epoch uuid not null default gen_random_uuid(),
  queue jsonb not null default '[]'::jsonb,
  queue_revision bigint not null default 0,
  track_index integer not null default 0,
  position_ms bigint not null default 0,
  anchor_ms bigint not null default 0,
  playing boolean not null default false,
  volume double precision not null default 0.8,
  muted boolean not null default false,
  shuffle boolean not null default false,
  repeat_mode text not null default 'off',
  playback_rate double precision not null default 1,
  autoplay_count integer not null default 0,
  unshuffled jsonb,
  playing_from text,
  updated_at timestamptz not null default clock_timestamp()
);

create table if not exists public.playback_commands (
  user_id uuid not null references auth.users(id) on delete cascade,
  command_id uuid not null,
  source_device_id uuid not null,
  source_instance_id uuid not null,
  target_device_id uuid,
  target_instance_id uuid,
  request_action text not null,
  command_type text,
  payload jsonb not null,
  owner_epoch bigint not null,
  issued_seq bigint not null,
  status text not null check (status in ('pending','applied','failed','superseded')),
  error_code text,
  created_at timestamptz not null default clock_timestamp(),
  acknowledged_at timestamptz,
  primary key (user_id,command_id)
);
create index if not exists playback_commands_pending_idx on public.playback_commands(user_id,issued_seq) where status='pending';
create index if not exists playback_commands_retention_idx on public.playback_commands(created_at);

-- Tombstones outlive receipt retention while the associated Auth session is live.
create table if not exists public.playback_revoked_sessions (
  user_id uuid not null references auth.users(id) on delete cascade,
  auth_session_id uuid not null,
  revoked_at timestamptz not null default clock_timestamp(),
  primary key (user_id,auth_session_id)
);
create table if not exists public.playback_retired_instances (
  user_id uuid not null,
  device_id uuid not null,
  instance_id uuid not null,
  auth_session_id uuid not null,
  primary key (user_id,device_id,instance_id),
  foreign key (user_id,device_id) references public.playback_devices(user_id,device_id) on delete cascade
);

do $$
declare t text;
begin
  foreach t in array array['playback_devices','playback_sessions','playback_commands','playback_revoked_sessions','playback_retired_instances'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public,anon,authenticated',t);
    execute format('drop policy if exists "only through playback functions" on public.%I',t);
    execute format('create policy "only through playback functions" on public.%I for all to anon,authenticated using (false) with check (false)',t);
  end loop;
end $$;

create or replace function public.playback_fail(p_code text) returns void
language plpgsql set search_path=pg_catalog,public as $$
begin
  raise exception using message='PLAYBACK_'||p_code,errcode='P0001';
end $$;

create or replace function public.playback_keys_ok(p_value jsonb,p_keys text[]) returns boolean
language sql immutable set search_path=pg_catalog,public as $$
  select coalesce(jsonb_typeof(p_value)='object' and p_value-p_keys='{}'::jsonb,false)
$$;

create or replace function public.playback_number_ok(p_value jsonb,p_min numeric,p_max numeric,p_integer boolean default false) returns boolean
language plpgsql immutable set search_path=pg_catalog,public as $$
declare n numeric;
begin
  if jsonb_typeof(p_value) is distinct from 'number' then return false; end if;
  n:=(p_value#>>'{}')::numeric;
  return n between p_min and p_max and (not p_integer or n=trunc(n));
end $$;

create or replace function public.playback_text_ok(p_value jsonb,p_min integer,p_max integer) returns boolean
language sql immutable set search_path=pg_catalog,public as $$
  select coalesce(jsonb_typeof(p_value)='string' and length(p_value#>>'{}') between p_min and p_max
    and (p_value#>>'{}') !~ '[[:cntrl:]]',false)
$$;

create or replace function public.playback_uuid_ok(p_value jsonb) returns boolean
language sql immutable set search_path=pg_catalog,public as $$
  select coalesce(jsonb_typeof(p_value)='string' and (p_value#>>'{}') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',false)
$$;

create or replace function public.playback_track_ok(p_track jsonb) returns boolean
language plpgsql immutable set search_path=pg_catalog,public as $$
declare k text;
begin
  if not public.playback_keys_ok(p_track,array['id','title','artist','duration','thumb','artistId','album','albumId','artistImage','explicit','episode','originDeviceId'])
    or octet_length(p_track::text)>8192 or not public.playback_text_ok(p_track->'id',1,100)
    or not public.playback_text_ok(p_track->'title',1,300) or not public.playback_text_ok(p_track->'artist',0,300)
    or not public.playback_number_ok(p_track->'duration',0,86400) then return false; end if;
  if p_track->>'id' ~ '^local:[0-9a-f]{16}$' then
    if not public.playback_uuid_ok(p_track->'originDeviceId') then return false; end if;
  elsif p_track->>'id' !~ '^[A-Za-z0-9_-]{11}$' or p_track ? 'originDeviceId' then return false;
  end if;
  foreach k in array array['thumb','artistImage'] loop
    if p_track ? k and (not public.playback_text_ok(p_track->k,0,2048) or
      (p_track->>k<>'' and p_track->>k !~ '^https://[^/[:space:]]+')) then return false; end if;
  end loop;
  foreach k in array array['artistId','albumId','album'] loop
    if p_track ? k and not public.playback_text_ok(p_track->k,0,300) then return false; end if;
  end loop;
  foreach k in array array['explicit','episode'] loop
    if p_track ? k and jsonb_typeof(p_track->k)<>'boolean' then return false; end if;
  end loop;
  return true;
end $$;

create or replace function public.playback_queue_ok(p_queue jsonb) returns boolean
language plpgsql immutable set search_path=pg_catalog,public as $$
begin
  if jsonb_typeof(p_queue) is distinct from 'array' then return false; end if;
  return jsonb_array_length(p_queue)<=5000 and octet_length(p_queue::text)<=5242880
    and not exists(select 1 from jsonb_array_elements(p_queue) t where not public.playback_track_ok(t));
end $$;

create or replace function public.playback_snapshot_ok(p_value jsonb) returns boolean
language plpgsql immutable set search_path=pg_catalog,public as $$
declare n integer; idx integer; k text;
begin
  if not public.playback_keys_ok(p_value,array['queue','index','positionMs','playing','volume','muted','shuffle','repeat','playbackRate','autoplayCount','unshuffled','playingFrom'])
    or not public.playback_queue_ok(p_value->'queue') or not public.playback_number_ok(p_value->'index',0,4999,true)
    or not public.playback_number_ok(p_value->'positionMs',0,86400000,true)
    or not public.playback_number_ok(p_value->'volume',0,1) or not public.playback_number_ok(p_value->'playbackRate',0.5,2)
    or jsonb_typeof(p_value->'repeat') is distinct from 'string' or p_value->>'repeat' not in ('off','all','one') then return false; end if;
  foreach k in array array['playing','muted','shuffle'] loop
    if jsonb_typeof(p_value->k) is distinct from 'boolean' then return false; end if;
  end loop;
  n:=jsonb_array_length(p_value->'queue'); idx:=(p_value->>'index')::integer;
  if (n=0 and (idx<>0 or (p_value->>'playing')::boolean)) or (n>0 and idx>=n) then return false; end if;
  if p_value ? 'autoplayCount' and not public.playback_number_ok(p_value->'autoplayCount',0,greatest(0,n-idx-1),true) then return false; end if;
  if p_value ? 'unshuffled' and p_value->'unshuffled'<>'null'::jsonb then
    if jsonb_typeof(p_value->'unshuffled')<>'array' then return false; end if;
    if jsonb_array_length(p_value->'unshuffled')>5000 or exists(select 1 from jsonb_array_elements(p_value->'unshuffled') v
      where jsonb_typeof(v)<>'string' or (v#>>'{}') !~ '^(local:[0-9a-f]{16}|[A-Za-z0-9_-]{11})$') then return false; end if;
  end if;
  if p_value ? 'playingFrom' and p_value->'playingFrom'<>'null'::jsonb and
    (not public.playback_text_ok(p_value->'playingFrom',1,200) or p_value->>'playingFrom' !~ '^[A-Za-z0-9_:-]+$') then return false; end if;
  return true;
end $$;

create or replace function public.playback_session_id() returns uuid
language plpgsql stable set search_path=pg_catalog,public as $$
declare claims text; sid jsonb;
begin
  claims:=current_setting('request.jwt.claims',true);
  if claims is null or claims='' then return null; end if;
  begin sid:=claims::jsonb->'session_id';
  exception when invalid_text_representation then return null; end;
  if not public.playback_uuid_ok(sid) then return null; end if;
  return (sid#>>'{}')::uuid;
end $$;

create or replace function public.playback_auth_live(p_user uuid,p_session uuid) returns boolean
language sql stable security definer set search_path=pg_catalog,public as $$
  select exists(select 1 from auth.sessions x where x.user_id=p_user and x.id=p_session)
    and not exists(select 1 from public.playback_revoked_sessions r where r.user_id=p_user and r.auth_session_id=p_session)
$$;

create or replace function public.playback_now_ms() returns bigint
language sql volatile set search_path=pg_catalog,public as $$
  select (extract(epoch from clock_timestamp())*1000)::bigint
$$;

create or replace function public.playback_slice(p_queue jsonb,p_from integer,p_to integer) returns jsonb
language sql immutable set search_path=pg_catalog,public as $$
  select coalesce(jsonb_agg(v order by n),'[]'::jsonb) from jsonb_array_elements(p_queue) with ordinality t(v,n)
    where n>p_from and n<=p_to
$$;

create or replace function public.playback_position(p_state public.playback_sessions,p_now bigint) returns bigint
language sql immutable set search_path=pg_catalog,public as $$
  select least(case when coalesce((p_state.queue->p_state.track_index->>'duration')::numeric,0)>0
    then ((p_state.queue->p_state.track_index->>'duration')::numeric*1000)::bigint else 86400000 end,
    p_state.position_ms+case when p_state.playing then greatest(0,p_now-p_state.anchor_ms)*p_state.playback_rate else 0 end)::bigint
$$;

create or replace function public.playback_state(p_user uuid) returns jsonb
language sql volatile security definer set search_path=pg_catalog,public as $$
  select jsonb_build_object('userId',s.user_id,'activeDeviceId',s.active_device_id,'activeInstanceId',s.active_instance_id,
    'ownerEpoch',s.owner_epoch,'seq',s.seq,'transportEpoch',s.transport_epoch,
    'topic','playback:'||s.user_id::text||':'||s.transport_epoch::text,
    'leaseUntilMs',(extract(epoch from s.lease_until)*1000)::bigint,
    'blockedUntilMs',(extract(epoch from s.blocked_until)*1000)::bigint,
    'track',s.queue->s.track_index,'queueRevision',s.queue_revision,'queueLength',jsonb_array_length(s.queue),
    'queuePreview',public.playback_slice(s.queue,s.track_index+1,s.track_index+27),
    'index',s.track_index,'positionMs',s.position_ms,'anchorMs',s.anchor_ms,'playing',s.playing,
    'volume',s.volume,'muted',s.muted,'shuffle',s.shuffle,'repeat',s.repeat_mode,'playbackRate',s.playback_rate,
    'autoplayCount',s.autoplay_count,'playingFrom',s.playing_from,'serverMs',public.playback_now_ms())
  from public.playback_sessions s where s.user_id=p_user
$$;

create or replace function public.playback_devices_json(p_user uuid) returns jsonb
language sql volatile security definer set search_path=pg_catalog,public as $$
  select coalesce(jsonb_agg(jsonb_build_object('deviceId',d.device_id,'instanceId',d.instance_id,'name',d.name,
    'type',d.device_type,'platform',d.platform,'appVersion',d.app_version,
    'lastSeenMs',(extract(epoch from d.last_seen)*1000)::bigint,
    'online',d.online and d.last_seen>clock_timestamp()-interval '20 seconds' and public.playback_auth_live(d.user_id,d.auth_session_id),
    'active',d.device_id=s.active_device_id and d.instance_id=s.active_instance_id,'volume',d.volume,'muted',d.muted)
    order by d.created_at,d.device_id),'[]'::jsonb)
  from public.playback_devices d join public.playback_sessions s on s.user_id=d.user_id
  where d.user_id=p_user and d.revoked_at is null
$$;

create or replace function public.playback_receipt(p_command public.playback_commands) returns jsonb
language sql immutable set search_path=pg_catalog,public as $$
  select jsonb_build_object('commandId',p_command.command_id,'action',p_command.request_action,'type',p_command.command_type,
    'sourceDeviceId',p_command.source_device_id,'targetDeviceId',p_command.target_device_id,'targetInstanceId',p_command.target_instance_id,
    'ownerEpoch',p_command.owner_epoch,'seq',p_command.issued_seq,'status',p_command.status,'errorCode',p_command.error_code,
    'createdMs',(extract(epoch from p_command.created_at)*1000)::bigint,
    'acknowledgedMs',(extract(epoch from p_command.acknowledged_at)*1000)::bigint)
$$;

create or replace function public.playback_response(p_user uuid) returns jsonb
language sql volatile security definer set search_path=pg_catalog,public as $$
  select jsonb_build_object('state',public.playback_state(p_user),'devices',public.playback_devices_json(p_user),
    'commands',(select coalesce(jsonb_agg(public.playback_receipt(c) order by c.issued_seq),'[]'::jsonb)
      from public.playback_commands c join public.playback_sessions ps on ps.user_id=c.user_id
      where c.user_id=p_user and c.status='pending' and c.target_device_id=ps.active_device_id and c.target_instance_id=ps.active_instance_id),
    'serverMs',public.playback_now_ms())
$$;

create or replace function public.playback_broadcast(p_user uuid,p_event text,p_payload jsonb) returns void
language plpgsql security definer set search_path=pg_catalog,public as $$
declare topic text;
begin
  select 'playback:'||user_id::text||':'||transport_epoch::text into topic from public.playback_sessions where user_id=p_user;
  if topic is not null then perform realtime.send(p_payload,p_event,topic,true); end if;
end $$;

create or replace function public.playback_finish_pending(p_user uuid,p_status text,p_error text default null) returns void
language plpgsql security definer set search_path=pg_catalog,public as $$
declare c public.playback_commands;
begin
  for c in update public.playback_commands set status=p_status,error_code=p_error,acknowledged_at=clock_timestamp()
    where user_id=p_user and status='pending' returning * loop
    perform public.playback_broadcast(p_user,'command',public.playback_receipt(c));
  end loop;
end $$;

create or replace function public.playback_release(p_user uuid) returns void
language plpgsql security definer set search_path=pg_catalog,public as $$
declare s public.playback_sessions; now_ms bigint:=public.playback_now_ms();
begin
  select * into s from public.playback_sessions where user_id=p_user for update;
  if s.active_device_id is null then return; end if;
  update public.playback_sessions set position_ms=public.playback_position(s,now_ms),anchor_ms=now_ms,playing=false,
    blocked_device_id=case when s.lease_until>clock_timestamp() then s.active_device_id else s.blocked_device_id end,
    blocked_instance_id=case when s.lease_until>clock_timestamp() then s.active_instance_id else s.blocked_instance_id end,
    blocked_epoch=case when s.lease_until>clock_timestamp() then s.owner_epoch else s.blocked_epoch end,
    blocked_until=case when s.lease_until>clock_timestamp() then s.lease_until else s.blocked_until end,
    active_device_id=null,active_instance_id=null,lease_until=null,lease_acquired=false,
    owner_epoch=owner_epoch+1,seq=seq+1,updated_at=clock_timestamp() where user_id=p_user;
  perform public.playback_finish_pending(p_user,'superseded');
end $$;

create or replace function public.playback_expire(p_user uuid) returns boolean
language plpgsql security definer set search_path=pg_catalog,public as $$
declare s public.playback_sessions;
begin
  select * into s from public.playback_sessions where user_id=p_user for update;
  if not found or s.active_device_id is null then return false; end if;
  if ((s.lease_acquired and s.lease_until>clock_timestamp()) or
    (not s.lease_acquired and s.ownership_changed_at>clock_timestamp()-interval '12 seconds')) and exists(
      select 1 from public.playback_devices d where d.user_id=p_user and d.device_id=s.active_device_id
      and d.instance_id=s.active_instance_id and d.revoked_at is null and d.online
      and d.last_seen>clock_timestamp()-interval '20 seconds' and public.playback_auth_live(d.user_id,d.auth_session_id)) then return false; end if;
  perform public.playback_release(p_user);
  perform public.playback_broadcast(p_user,'state',public.playback_state(p_user));
  return true;
end $$;

create or replace function public.playback_store_snapshot(p_user uuid,p_snapshot jsonb) returns void
language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  if not public.playback_snapshot_ok(p_snapshot) then perform public.playback_fail('INVALID_PAYLOAD'); end if;
  update public.playback_sessions set queue=p_snapshot->'queue',
    queue_revision=queue_revision+case when queue is distinct from p_snapshot->'queue' then 1 else 0 end,
    track_index=(p_snapshot->>'index')::integer,position_ms=(p_snapshot->>'positionMs')::bigint,anchor_ms=public.playback_now_ms(),
    playing=(p_snapshot->>'playing')::boolean,volume=(p_snapshot->>'volume')::double precision,muted=(p_snapshot->>'muted')::boolean,
    shuffle=(p_snapshot->>'shuffle')::boolean,repeat_mode=p_snapshot->>'repeat',playback_rate=(p_snapshot->>'playbackRate')::double precision,
    autoplay_count=coalesce((p_snapshot->>'autoplayCount')::integer,0),unshuffled=nullif(p_snapshot->'unshuffled','null'::jsonb),
    playing_from=p_snapshot->>'playingFrom' where user_id=p_user;
end $$;

-- Desired state is reduced under the account lock before any player is notified.
create or replace function public.playback_reduce(p_user uuid,p_command jsonb) returns void
language plpgsql security definer set search_path=pg_catalog,public as $$
declare s public.playback_sessions; typ text:=p_command->>'type'; keys text[]:=array['type','expectedSeq'];
  q jsonb; tr jsonb; added jsonb; order_ids jsonb; idx integer; n integer; at integer; dest integer;
  tail integer; own_end integer; pos bigint; now_ms bigint:=public.playback_now_ms(); value boolean;
begin
  select * into s from public.playback_sessions where user_id=p_user for update;
  case typ
    when 'seek' then keys:=keys||array['positionMs'];
    when 'volume','mute','shuffle','repeat' then keys:=keys||array['value'];
    when 'volume_up','volume_down' then keys:=keys||array['step'];
    when 'play_track' then keys:=keys||array['track'];
    when 'play_queue' then keys:=keys||array['queue','index','playingFrom'];
    when 'queue_add' then keys:=keys||array['tracks','next'];
    when 'queue_move' then keys:=keys||array['from','to'];
    when 'queue_remove' then keys:=keys||array['index'];
    when 'play','pause','resume','next','previous','queue_clear' then null;
    else perform public.playback_fail('INVALID_PAYLOAD');
  end case;
  if not public.playback_keys_ok(p_command,keys) then perform public.playback_fail('INVALID_PAYLOAD'); end if;
  if p_command ? 'expectedSeq' then
    if not public.playback_number_ok(p_command->'expectedSeq',0,9007199254740991,true) then perform public.playback_fail('INVALID_PAYLOAD'); end if;
    if (p_command->>'expectedSeq')::bigint<>s.seq then perform public.playback_fail('STALE_STATE'); end if;
  elsif typ in ('queue_move','queue_remove','queue_clear') then perform public.playback_fail('STALE_STATE'); end if;
  q:=s.queue; idx:=s.track_index; n:=jsonb_array_length(q); pos:=public.playback_position(s,now_ms);
  tail:=least(s.autoplay_count,greatest(0,n-idx-1)); own_end:=n-tail; order_ids:=s.unshuffled;
  if typ in ('play','resume','next','previous') and n=0 then perform public.playback_fail('TRACK_UNAVAILABLE'); end if;
  case typ
    when 'play','resume' then s.playing:=true;
    when 'pause' then s.playing:=false;
    when 'next' then
      idx:=(idx+1)%n; pos:=0; s.playing:=true;
      if idx=0 and s.shuffle and n>1 then
        tr:=q->(n-1);
        select jsonb_agg(v order by random()) into q from jsonb_array_elements(q) v;
        if q->0->>'id'=tr->>'id' then
          select (i-1)::integer into at from jsonb_array_elements(q) with ordinality t(v,i) where v->>'id'<>tr->>'id' order by i limit 1;
          if at is not null then q:=jsonb_build_array(q->at)||public.playback_slice(q,0,at)||public.playback_slice(q,at+1,n); end if;
        end if;
      end if;
    when 'previous' then
      if pos<=3000 then idx:=case when idx>0 then idx-1 else greatest(0,own_end-1) end; s.playing:=true; end if;
      pos:=0;
    when 'seek' then
      if not public.playback_number_ok(p_command->'positionMs',0,86400000,true) then perform public.playback_fail('INVALID_PAYLOAD'); end if;
      pos:=(p_command->>'positionMs')::bigint;
    when 'volume','volume_up','volume_down' then
      if typ='volume' then
        if not public.playback_number_ok(p_command->'value',0,1) then perform public.playback_fail('INVALID_PAYLOAD'); end if;
        s.volume:=(p_command->>'value')::double precision;
      else
        if p_command ? 'step' and not public.playback_number_ok(p_command->'step',0,1) then perform public.playback_fail('INVALID_PAYLOAD'); end if;
        s.volume:=greatest(0,least(1,s.volume+coalesce((p_command->>'step')::double precision,0.05)*case when typ='volume_up' then 1 else -1 end));
      end if;
      s.muted:=false;
    when 'mute' then
      if jsonb_typeof(p_command->'value') is distinct from 'boolean' then perform public.playback_fail('INVALID_PAYLOAD'); end if;
      s.muted:=(p_command->>'value')::boolean;
    when 'repeat' then
      if jsonb_typeof(p_command->'value') is distinct from 'string' or p_command->>'value' not in ('off','all','one') then perform public.playback_fail('INVALID_PAYLOAD'); end if;
      s.repeat_mode:=p_command->>'value';
    when 'shuffle' then
      if jsonb_typeof(p_command->'value') is distinct from 'boolean' then perform public.playback_fail('INVALID_PAYLOAD'); end if;
      value:=(p_command->>'value')::boolean;
      if value and not s.shuffle and own_end>0 then
        select jsonb_agg(q->((idx+k)%own_end)->'id' order by k) into order_ids from generate_series(0,own_end-1) k;
        select coalesce(jsonb_agg(v order by random()),'[]'::jsonb) into added
          from jsonb_array_elements(public.playback_slice(q,idx+1,own_end)) v;
        q:=public.playback_slice(q,0,idx+1)||added||public.playback_slice(q,own_end,n);
      elsif not value and s.shuffle and order_ids is not null then
        -- Rank repeated IDs by occurrence, preserving duplicates and the AutoPlay tail.
        select (i-1)::integer into at from jsonb_array_elements(order_ids) with ordinality t(v,i)
          where v=q->idx->'id' order by i limit 1;
        at:=coalesce(at,-1);
        with cyclic as (
          select order_ids->((at+k)%jsonb_array_length(order_ids)) as id,k
          from generate_series(1,jsonb_array_length(order_ids)-case when at>=0 then 1 else 0 end) k
        ), places as (select id,k,row_number() over(partition by id order by k) occurrence from cyclic),
        upcoming as (select v,i,row_number() over(partition by v->'id' order by i) occurrence
          from jsonb_array_elements(public.playback_slice(q,idx+1,own_end)) with ordinality t(v,i))
        select coalesce(jsonb_agg(u.v order by coalesce(p.k,5001),u.i),'[]'::jsonb) into added
          from upcoming u left join places p on p.id=u.v->'id' and p.occurrence=u.occurrence;
        q:=public.playback_slice(q,0,idx+1)||added||public.playback_slice(q,own_end,n); order_ids:=null;
      end if;
      s.shuffle:=value;
    when 'play_track' then
      tr:=p_command->'track';
      if not public.playback_track_ok(tr) then perform public.playback_fail('INVALID_PAYLOAD'); end if;
      select (i-1)::integer into at from jsonb_array_elements(q) with ordinality t(v,i)
        where i>idx and v->>'id'=tr->>'id' order by i limit 1;
      if at is not null then idx:=at;
      else
        at:=case when n>0 then idx+1 else 0 end;
        q:=public.playback_slice(q,0,at)||jsonb_build_array(tr)||public.playback_slice(q,at,own_end);
        idx:=at; tail:=0; s.playing_from:=null;
      end if;
      pos:=0; s.playing:=true;
    when 'play_queue' then
      if not public.playback_queue_ok(p_command->'queue') or not public.playback_number_ok(p_command->'index',0,4999,true) then perform public.playback_fail('INVALID_PAYLOAD'); end if;
      q:=p_command->'queue'; idx:=(p_command->>'index')::integer;
      if jsonb_array_length(q)=0 or idx>=jsonb_array_length(q) then perform public.playback_fail('INVALID_PAYLOAD'); end if;
      if p_command ? 'playingFrom' and p_command->'playingFrom'<>'null'::jsonb and
        (not public.playback_text_ok(p_command->'playingFrom',1,200) or p_command->>'playingFrom' !~ '^[A-Za-z0-9_:-]+$') then perform public.playback_fail('INVALID_PAYLOAD'); end if;
      s.playing_from:=p_command->>'playingFrom'; tail:=0; order_ids:=null;
      if s.shuffle then
        select jsonb_agg(q->((idx+k)%jsonb_array_length(q))->'id' order by k) into order_ids from generate_series(0,jsonb_array_length(q)-1) k;
        select coalesce(jsonb_agg(v order by random()),'[]'::jsonb) into added from jsonb_array_elements(q) with ordinality t(v,i) where i<>idx+1;
        q:=jsonb_build_array(q->idx)||added; idx:=0;
      end if;
      pos:=0; s.playing:=true;
    when 'queue_add' then
      if not public.playback_queue_ok(p_command->'tracks') or jsonb_array_length(p_command->'tracks')=0 or
        (p_command ? 'next' and jsonb_typeof(p_command->'next')<>'boolean') then perform public.playback_fail('INVALID_PAYLOAD'); end if;
      value:=coalesce((p_command->>'next')::boolean,false);
      select coalesce(jsonb_agg(v order by i),'[]'::jsonb) into added from (
        select distinct on (v->>'id') v,i from jsonb_array_elements(p_command->'tracks') with ordinality t(v,i)
        where value or not exists(select 1 from jsonb_array_elements(public.playback_slice(q,idx+1,own_end)) x where x->>'id'=v->>'id')
        order by v->>'id',i) unique_tracks;
      select count(*)::integer into at from jsonb_array_elements(q) with ordinality t(v,i)
        where i>own_end and exists(select 1 from jsonb_array_elements(added) a where a->>'id'=v->>'id');
      tail:=tail-at;
      select coalesce(jsonb_agg(v order by i),'[]'::jsonb) into q from jsonb_array_elements(q) with ordinality t(v,i)
        where i<=idx+1 or not exists(select 1 from jsonb_array_elements(added) a where a->>'id'=v->>'id');
      at:=case when n=0 then 0 when value then idx+1 else jsonb_array_length(q)-tail end;
      q:=public.playback_slice(q,0,at)||added||public.playback_slice(q,at,jsonb_array_length(q));
      if n=0 and s.shuffle then select jsonb_agg(v->'id' order by i) into order_ids from jsonb_array_elements(q) with ordinality t(v,i); end if;
      if value and s.shuffle and order_ids is not null and jsonb_array_length(added)>0 then
        select (i-1)::integer into at from jsonb_array_elements(order_ids) with ordinality t(v,i) where v=q->idx->'id' order by i limit 1;
        at:=coalesce(at,-1);
        select coalesce(jsonb_agg(v order by k),'[]'::jsonb) into order_ids from (
          select order_ids->((at+k)%jsonb_array_length(order_ids)) v,k from generate_series(0,jsonb_array_length(order_ids)-1) k
        ) o where not exists(select 1 from jsonb_array_elements(added) a where a->'id'=o.v);
        select jsonb_agg(v->'id' order by i) into tr from jsonb_array_elements(added) with ordinality t(v,i);
        order_ids:=public.playback_slice(order_ids,0,1)||tr||public.playback_slice(order_ids,1,jsonb_array_length(order_ids));
      end if;
    when 'queue_move' then
      if not public.playback_number_ok(p_command->'from',idx+1,n-1,true) or not public.playback_number_ok(p_command->'to',idx+1,n-1,true) then perform public.playback_fail('INVALID_PAYLOAD'); end if;
      at:=(p_command->>'from')::integer; dest:=(p_command->>'to')::integer;
      if (at<own_end)<>(dest<own_end) then perform public.playback_fail('INVALID_PAYLOAD'); end if;
      tr:=q->at; q:=q-at; q:=public.playback_slice(q,0,dest)||jsonb_build_array(tr)||public.playback_slice(q,dest,n-1);
      if s.shuffle and order_ids is not null and at<own_end then
        -- Keep a manual reorder when shuffle is subsequently disabled.
        select jsonb_agg(v->'id' order by i) into order_ids from jsonb_array_elements(public.playback_slice(q,idx,own_end)) with ordinality t(v,i);
      end if;
    when 'queue_remove' then
      if not public.playback_number_ok(p_command->'index',idx+1,n-1,true) then perform public.playback_fail('INVALID_PAYLOAD'); end if;
      at:=(p_command->>'index')::integer; q:=q-at;
      if at>=own_end then tail:=tail-1; end if;
      if at<idx then idx:=idx-1;
      elsif at=idx then idx:=least(idx,greatest(0,n-2)); pos:=0; end if;
    when 'queue_clear' then q:=public.playback_slice(q,0,idx+1)||public.playback_slice(q,own_end,n);
    else perform public.playback_fail('INVALID_PAYLOAD');
  end case;
  if not public.playback_queue_ok(q) then perform public.playback_fail('INVALID_PAYLOAD'); end if;
  n:=jsonb_array_length(q); tail:=least(tail,greatest(0,n-idx-1));
  if n=0 then idx:=0; pos:=0; s.playing:=false; end if;
  if q->idx->>'id' like 'local:%' and q->idx->>'originDeviceId' is distinct from s.active_device_id::text then perform public.playback_fail('TRACK_UNAVAILABLE'); end if;
  pos:=least(pos,case when coalesce((q->idx->>'duration')::numeric,0)>0 then ((q->idx->>'duration')::numeric*1000)::bigint else 86400000 end);
  update public.playback_sessions set queue=q,queue_revision=queue_revision+case when queue is distinct from q then 1 else 0 end,
    track_index=idx,position_ms=pos,anchor_ms=now_ms,playing=s.playing,volume=s.volume,muted=s.muted,
    shuffle=s.shuffle,repeat_mode=s.repeat_mode,autoplay_count=tail,unshuffled=order_ids,
    playing_from=case when idx>=n-tail then null else s.playing_from end where user_id=p_user;
  update public.playback_devices set volume=s.volume,muted=s.muted where user_id=p_user and device_id=s.active_device_id;
end $$;

create or replace function public.playback_request(p_device_id uuid,p_instance_id uuid,p_action text,p_payload jsonb,p_request_id uuid) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
declare me uuid:=auth.uid(); sid uuid; s public.playback_sessions; d public.playback_devices; target public.playback_devices;
  c public.playback_commands; prior public.playback_commands; result jsonb; snap jsonb; keys text[];
  durable boolean; notify boolean:=true; pending boolean:=false; now_ms bigint; page integer; offset_n integer;
begin
  if me is null then perform public.playback_fail('AUTH_REQUIRED'); end if;
  if p_device_id is null or p_instance_id is null or p_request_id is null or p_action is null or
    p_action not in ('register','heartbeat','get','queue','rename','claim','transfer','command','publish','lease','stop_ack','ack','disconnect','remove','remove_others') or
    jsonb_typeof(p_payload) is distinct from 'object' or octet_length(p_payload::text)>5500000 then perform public.playback_fail('INVALID_PAYLOAD'); end if;
  sid:=public.playback_session_id();
  if exists(select 1 from public.playback_revoked_sessions where user_id=me and auth_session_id=sid) then perform public.playback_fail('DEVICE_REVOKED'); end if;
  if not public.playback_auth_live(me,sid) then perform public.playback_fail('SESSION_EXPIRED'); end if;
  -- A consistent account -> devices -> commands lock order also applies to cleanup.
  if p_action='register' then insert into public.playback_sessions(user_id) values(me) on conflict do nothing; end if;
  select * into s from public.playback_sessions where user_id=me for update;
  if not found then perform public.playback_fail('DEVICE_REQUIRED'); end if;
  select * into d from public.playback_devices where user_id=me and device_id=p_device_id;
  if p_action<>'register' then
    if d.device_id is null then perform public.playback_fail('DEVICE_REQUIRED'); end if;
    if d.revoked_at is not null then perform public.playback_fail('DEVICE_REVOKED'); end if;
    if d.instance_id<>p_instance_id then perform public.playback_fail('INSTANCE_REPLACED'); end if;
    if d.auth_session_id<>sid then perform public.playback_fail('SESSION_EXPIRED'); end if;
    if p_action not in ('disconnect','stop_ack','heartbeat','get') and (not d.online or d.last_seen<=clock_timestamp()-interval '20 seconds') then perform public.playback_fail('DEVICE_OFFLINE'); end if;
  elsif exists(select 1 from public.playback_retired_instances where user_id=me and device_id=p_device_id and instance_id=p_instance_id) then
    perform public.playback_fail('INSTANCE_REPLACED');
  elsif d.revoked_at is not null and d.auth_session_id=sid then perform public.playback_fail('DEVICE_REVOKED');
  end if;
  durable:=p_action in ('register','rename','claim','transfer','command','disconnect','remove','remove_others');
  select * into prior from public.playback_commands where user_id=me and command_id=p_request_id;
  if found then
    if not durable or prior.source_device_id<>p_device_id or prior.source_instance_id<>p_instance_id or
      prior.request_action<>p_action or prior.payload<>p_payload then perform public.playback_fail('REQUEST_ID_REUSED'); end if;
    if p_action='register' and (d.instance_id is distinct from p_instance_id or d.auth_session_id is distinct from sid) then perform public.playback_fail('INSTANCE_REPLACED'); end if;
    return public.playback_response(me)||jsonb_build_object('command',public.playback_receipt(prior));
  end if;
  if durable then
    if (select count(*) from public.playback_commands where user_id=me)>=10000 then perform public.playback_fail('RATE_LIMITED'); end if;
    if d.device_id is not null then
      if d.rate_window>clock_timestamp()-interval '10 seconds' and d.rate_count>=30 then perform public.playback_fail('RATE_LIMITED'); end if;
      update public.playback_devices set rate_count=case when rate_window<=clock_timestamp()-interval '10 seconds' then 1 else rate_count+1 end,
        rate_window=case when rate_window<=clock_timestamp()-interval '10 seconds' then clock_timestamp() else rate_window end
        where user_id=me and device_id=p_device_id;
    end if;
  end if;
  perform public.playback_expire(me);
  select * into s from public.playback_sessions where user_id=me;
  now_ms:=public.playback_now_ms();
  case p_action
    when 'register' then
      if not public.playback_keys_ok(p_payload,array['name','type','platform','appVersion']) or
        not public.playback_text_ok(p_payload->'name',1,64) or btrim(p_payload->>'name')='' or
        jsonb_typeof(p_payload->'type') is distinct from 'string' or p_payload->>'type' not in ('desktop','mobile','web') or
        not public.playback_text_ok(p_payload->'platform',1,40) or not public.playback_text_ok(p_payload->'appVersion',1,40) then perform public.playback_fail('INVALID_PAYLOAD'); end if;
      if d.device_id is null and (select count(*) from public.playback_devices where user_id=me and revoked_at is null)>=64 then perform public.playback_fail('RATE_LIMITED'); end if;
      if d.device_id is not null and (d.instance_id<>p_instance_id or d.auth_session_id<>sid) then
        if s.active_device_id=p_device_id then perform public.playback_release(me); end if;
        if d.instance_id<>p_instance_id then
          insert into public.playback_retired_instances values(me,p_device_id,d.instance_id,d.auth_session_id) on conflict do nothing;
        end if;
      end if;
      insert into public.playback_devices(user_id,device_id,instance_id,auth_session_id,name,device_type,platform,app_version,rate_count)
        values(me,p_device_id,p_instance_id,sid,btrim(p_payload->>'name'),p_payload->>'type',p_payload->>'platform',p_payload->>'appVersion',1)
      on conflict(user_id,device_id) do update set instance_id=excluded.instance_id,auth_session_id=excluded.auth_session_id,
        name=excluded.name,device_type=excluded.device_type,platform=excluded.platform,app_version=excluded.app_version,
        last_seen=clock_timestamp(),online=true,revoked_at=null;
      if d.auth_session_id is not null and d.auth_session_id<>sid then
        update public.playback_sessions set transport_epoch=gen_random_uuid() where user_id=me;
      end if;
    when 'heartbeat','get' then
      if p_payload<>'{}'::jsonb then perform public.playback_fail('INVALID_PAYLOAD'); end if;
      if p_action='heartbeat' then update public.playback_devices set last_seen=clock_timestamp() where user_id=me and device_id=p_device_id; end if;
      return public.playback_response(me);
    when 'queue' then
      if not public.playback_keys_ok(p_payload,array['queueRevision','offset','limit']) or
        not public.playback_number_ok(p_payload->'queueRevision',0,9007199254740991,true) or
        not public.playback_number_ok(p_payload->'offset',0,5000,true) or not public.playback_number_ok(p_payload->'limit',1,200,true) then perform public.playback_fail('INVALID_PAYLOAD'); end if;
      if (p_payload->>'queueRevision')::bigint<>s.queue_revision then perform public.playback_fail('QUEUE_CHANGED'); end if;
      page:=(p_payload->>'limit')::integer; offset_n:=(p_payload->>'offset')::integer;
      return jsonb_build_object('queueRevision',s.queue_revision,'offset',offset_n,
        'items',public.playback_slice(s.queue,offset_n,offset_n+page),
        'unshuffled',case when s.unshuffled is null then null else public.playback_slice(s.unshuffled,offset_n,offset_n+page) end,
        'unshuffledLength',coalesce(jsonb_array_length(s.unshuffled),0),'serverMs',public.playback_now_ms());
    when 'rename' then
      if not public.playback_keys_ok(p_payload,array['deviceId','name']) or not public.playback_uuid_ok(p_payload->'deviceId') or
        not public.playback_text_ok(p_payload->'name',1,64) or btrim(p_payload->>'name')='' then perform public.playback_fail('INVALID_PAYLOAD'); end if;
      update public.playback_devices set name=btrim(p_payload->>'name') where user_id=me and device_id=(p_payload->>'deviceId')::uuid and revoked_at is null;
      if not found then perform public.playback_fail('DEVICE_REQUIRED'); end if;
    when 'disconnect' then
      if p_payload<>'{}'::jsonb then perform public.playback_fail('INVALID_PAYLOAD'); end if;
      update public.playback_devices set online=false where user_id=me and device_id=p_device_id;
      if s.active_device_id=p_device_id then perform public.playback_release(me); end if;
    when 'remove','remove_others' then
      if p_action='remove' then
        if not public.playback_keys_ok(p_payload,array['deviceId']) or not public.playback_uuid_ok(p_payload->'deviceId') then perform public.playback_fail('INVALID_PAYLOAD'); end if;
        select * into target from public.playback_devices where user_id=me and device_id=(p_payload->>'deviceId')::uuid;
        if not found then perform public.playback_fail('DEVICE_REQUIRED'); end if;
        insert into public.playback_revoked_sessions(user_id,auth_session_id) values(me,target.auth_session_id) on conflict do nothing;
        update public.playback_devices set revoked_at=clock_timestamp(),online=false where user_id=me and auth_session_id=target.auth_session_id;
      else
        if p_payload<>'{}'::jsonb then perform public.playback_fail('INVALID_PAYLOAD'); end if;
        insert into public.playback_revoked_sessions(user_id,auth_session_id)
          select distinct me,auth_session_id from public.playback_devices where user_id=me and device_id<>p_device_id and auth_session_id<>sid on conflict do nothing;
        update public.playback_devices set revoked_at=clock_timestamp(),online=false where user_id=me and device_id<>p_device_id;
      end if;
      if exists(select 1 from public.playback_devices where user_id=me and device_id=s.active_device_id and revoked_at is not null) then perform public.playback_release(me); end if;
      update public.playback_sessions set transport_epoch=gen_random_uuid() where user_id=me;
    when 'claim','transfer' then
      if p_action='claim' then
        if not public.playback_keys_ok(p_payload,array['snapshot']) or not public.playback_snapshot_ok(p_payload->'snapshot') then perform public.playback_fail('INVALID_PAYLOAD'); end if;
        target:=d; snap:=p_payload->'snapshot';
      else
        if not public.playback_keys_ok(p_payload,array['deviceId']) or not public.playback_uuid_ok(p_payload->'deviceId') then perform public.playback_fail('INVALID_PAYLOAD'); end if;
        select * into target from public.playback_devices where user_id=me and device_id=(p_payload->>'deviceId')::uuid;
        if target.device_id is null or target.revoked_at is not null or not target.online or target.last_seen<=clock_timestamp()-interval '20 seconds'
          or not public.playback_auth_live(me,target.auth_session_id) then perform public.playback_fail('DEVICE_OFFLINE'); end if;
      end if;
      -- Even claims after revocation, restart or an intermediate failed transfer
      -- retain the last renderer's unexpired permission to emit audio.
      if s.lease_until>clock_timestamp() then
        update public.playback_sessions set blocked_device_id=s.active_device_id,blocked_instance_id=s.active_instance_id,
          blocked_epoch=s.owner_epoch,blocked_until=s.lease_until where user_id=me;
      end if;
      if p_action='claim' then
        perform public.playback_store_snapshot(me,snap);
        update public.playback_devices set volume=(snap->>'volume')::double precision,muted=(snap->>'muted')::boolean where user_id=me and device_id=p_device_id;
      else
        update public.playback_sessions set position_ms=public.playback_position(s,now_ms),anchor_ms=now_ms,
          volume=target.volume,muted=target.muted where user_id=me;
      end if;
      select * into s from public.playback_sessions where user_id=me;
      if s.queue->s.track_index->>'id' like 'local:%' and s.queue->s.track_index->>'originDeviceId' is distinct from target.device_id::text then perform public.playback_fail('TRACK_UNAVAILABLE'); end if;
      perform public.playback_finish_pending(me,'superseded');
      update public.playback_sessions set active_device_id=target.device_id,active_instance_id=target.instance_id,
        lease_until=null,lease_acquired=false,owner_epoch=owner_epoch+1,ownership_changed_at=clock_timestamp() where user_id=me;
      pending:=true;
    when 'lease' then
      if not public.playback_keys_ok(p_payload,array['epoch']) or not public.playback_number_ok(p_payload->'epoch',0,9007199254740991,true) then perform public.playback_fail('INVALID_PAYLOAD'); end if;
      if s.active_device_id is distinct from p_device_id or s.active_instance_id is distinct from p_instance_id then perform public.playback_fail('NOT_OWNER'); end if;
      if s.owner_epoch<>(p_payload->>'epoch')::bigint then perform public.playback_fail('STALE_STATE'); end if;
      if s.blocked_until>clock_timestamp() then perform public.playback_fail('LEASE_BLOCKED'); end if;
      update public.playback_sessions set lease_until=clock_timestamp()+interval '12 seconds',lease_acquired=true,
        blocked_device_id=null,blocked_instance_id=null,blocked_epoch=null,blocked_until=null where user_id=me;
      return public.playback_response(me);
    when 'stop_ack' then
      if not public.playback_keys_ok(p_payload,array['epoch']) or not public.playback_number_ok(p_payload->'epoch',0,9007199254740991,true) then perform public.playback_fail('INVALID_PAYLOAD'); end if;
      if s.blocked_device_id is distinct from p_device_id or s.blocked_instance_id is distinct from p_instance_id or
        s.blocked_epoch is distinct from (p_payload->>'epoch')::bigint then perform public.playback_fail('NOT_OWNER'); end if;
      update public.playback_sessions set blocked_device_id=null,blocked_instance_id=null,blocked_epoch=null,blocked_until=null where user_id=me;
    when 'command' then
      if s.active_device_id is null then perform public.playback_fail('NO_ACTIVE_DEVICE'); end if;
      if s.blocked_until>clock_timestamp() then perform public.playback_fail('LEASE_BLOCKED'); end if;
      perform public.playback_reduce(me,p_payload);
      perform public.playback_finish_pending(me,'superseded'); pending:=true;
    when 'publish' then
      if not public.playback_keys_ok(p_payload,array['epoch','expectedSeq','queueRevision','snapshot']) or
        not public.playback_number_ok(p_payload->'epoch',0,9007199254740991,true) or
        not public.playback_number_ok(p_payload->'expectedSeq',0,9007199254740991,true) or
        not public.playback_number_ok(p_payload->'queueRevision',0,9007199254740991,true) or
        not public.playback_snapshot_ok(p_payload->'snapshot') then perform public.playback_fail('INVALID_PAYLOAD'); end if;
      if s.active_device_id is distinct from p_device_id or s.active_instance_id is distinct from p_instance_id then perform public.playback_fail('NOT_OWNER'); end if;
      if s.owner_epoch<>(p_payload->>'epoch')::bigint or s.seq<>(p_payload->>'expectedSeq')::bigint or s.queue_revision<>(p_payload->>'queueRevision')::bigint then perform public.playback_fail('STALE_STATE'); end if;
      if not s.lease_acquired or s.lease_until<=clock_timestamp() or s.blocked_until>clock_timestamp() then perform public.playback_fail('LEASE_BLOCKED'); end if;
      if exists(select 1 from public.playback_commands where user_id=me and status='pending') then perform public.playback_fail('COMMAND_PENDING'); end if;
      snap:=p_payload->'snapshot';
      if snap->'queue'->((snap->>'index')::integer)->>'id' like 'local:%' and
        snap->'queue'->((snap->>'index')::integer)->>'originDeviceId' is distinct from p_device_id::text then perform public.playback_fail('TRACK_UNAVAILABLE'); end if;
      perform public.playback_store_snapshot(me,snap);
      update public.playback_devices set volume=(snap->>'volume')::double precision,muted=(snap->>'muted')::boolean where user_id=me and device_id=p_device_id;
    when 'ack' then
      if not public.playback_keys_ok(p_payload,array['commandId','epoch','seq','status','errorCode']) or
        not public.playback_uuid_ok(p_payload->'commandId') or not public.playback_number_ok(p_payload->'epoch',0,9007199254740991,true) or
        not public.playback_number_ok(p_payload->'seq',0,9007199254740991,true) or
        jsonb_typeof(p_payload->'status') is distinct from 'string' or p_payload->>'status' not in ('applied','failed') or
        (p_payload->>'status'='failed' and (not public.playback_text_ok(p_payload->'errorCode',1,64) or p_payload->>'errorCode' !~ '^[A-Z0-9_]+$')) or
        (p_payload->>'status'='applied' and p_payload ? 'errorCode' and p_payload->'errorCode' <> 'null'::jsonb) then perform public.playback_fail('INVALID_PAYLOAD'); end if;
      if s.active_device_id is distinct from p_device_id or s.active_instance_id is distinct from p_instance_id or s.owner_epoch<>(p_payload->>'epoch')::bigint then perform public.playback_fail('NOT_OWNER'); end if;
      select * into c from public.playback_commands where user_id=me and command_id=(p_payload->>'commandId')::uuid;
      if not found or c.target_device_id is distinct from p_device_id or c.target_instance_id is distinct from p_instance_id or
        c.owner_epoch<>s.owner_epoch then perform public.playback_fail('COMMAND_NOT_FOUND'); end if;
      if c.issued_seq<>(p_payload->>'seq')::bigint then perform public.playback_fail('STALE_STATE'); end if;
      if c.status in ('applied','failed') then
        if c.status<>p_payload->>'status' or c.error_code is distinct from p_payload->>'errorCode' then perform public.playback_fail('STALE_STATE'); end if;
        return public.playback_response(me)||jsonb_build_object('command',public.playback_receipt(c));
      end if;
      if c.status<>'pending' or c.issued_seq<>s.seq then perform public.playback_fail('STALE_STATE'); end if;
      if p_payload->>'status'='applied' and (not s.lease_acquired or s.lease_until<=clock_timestamp() or s.blocked_until>clock_timestamp()) then perform public.playback_fail('LEASE_BLOCKED'); end if;
      update public.playback_commands set status=p_payload->>'status',error_code=p_payload->>'errorCode',acknowledged_at=clock_timestamp()
        where user_id=me and command_id=c.command_id returning * into c;
      if c.status='failed' then
        update public.playback_sessions set position_ms=public.playback_position(s,now_ms),anchor_ms=now_ms,playing=false where user_id=me;
      else notify:=false;
      end if;
      perform public.playback_broadcast(me,'command',public.playback_receipt(c));
    else perform public.playback_fail('INVALID_PAYLOAD');
  end case;
  if notify then update public.playback_sessions set seq=seq+1,updated_at=clock_timestamp() where user_id=me; end if;
  select * into s from public.playback_sessions where user_id=me;
  if durable then
    if pending then
      if p_action='command' then
        -- Large play_queue payloads stay in HTTP storage, never in broadcasts.
        select * into target from public.playback_devices where user_id=me and device_id=s.active_device_id;
      end if;
    end if;
    insert into public.playback_commands(user_id,command_id,source_device_id,source_instance_id,target_device_id,target_instance_id,
      request_action,command_type,payload,owner_epoch,issued_seq,status,acknowledged_at)
      values(me,p_request_id,p_device_id,p_instance_id,case when pending then target.device_id end,case when pending then target.instance_id end,
        p_action,case when p_action='command' then p_payload->>'type' else p_action end,p_payload,s.owner_epoch,s.seq,
        case when pending then 'pending' else 'applied' end,case when not pending then clock_timestamp() end) returning * into c;
    perform public.playback_broadcast(me,'command',public.playback_receipt(c));
  end if;
  result:=public.playback_response(me);
  if c.command_id is not null then result:=result||jsonb_build_object('command',public.playback_receipt(c)); end if;
  if notify then perform public.playback_broadcast(me,'state',public.playback_state(me)); end if;
  return result;
end $$;

create or replace function public.playback_topic_ok(p_topic text) returns boolean
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare me uuid:=auth.uid(); sid uuid;
begin
  -- Other private-channel policies also run for legacy Rooms clients without a
  -- session_id claim in tests. A non-playback topic must simply fail this policy.
  if me is null or p_topic is null or p_topic not like 'playback:%' then return false; end if;
  sid:=public.playback_session_id();
  if not public.playback_auth_live(me,sid) then return false; end if;
  return exists(select 1 from public.playback_sessions s join public.playback_devices d on d.user_id=s.user_id
    where s.user_id=me and d.auth_session_id=sid and d.revoked_at is null and d.online
      and d.last_seen>clock_timestamp()-interval '20 seconds'
      and p_topic='playback:'||s.user_id::text||':'||s.transport_epoch::text);
end $$;

drop policy if exists "playback devices receive own state" on realtime.messages;
create policy "playback devices receive own state" on realtime.messages for select to authenticated
  using (extension='broadcast' and (select public.playback_topic_ok(realtime.topic())));

do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and left(p.proname,9)='playback_' loop
    execute format('revoke all on function %s from public,anon,authenticated',f);
  end loop;
end $$;
grant execute on function public.playback_request(uuid,uuid,text,jsonb,uuid) to authenticated;
-- Policy predicates require EXECUTE for the role reading realtime.messages.
grant execute on function public.playback_topic_ok(text) to authenticated;
