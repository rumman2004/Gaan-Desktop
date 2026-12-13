-- ============================================================
-- Migration 0010 — Profile avatars (additive, safe to apply before clients ship)
-- ============================================================
-- Adds user-owned profile pictures stored as object paths on public.profiles
-- (never full URLs), backed by the public-read "avatars" Supabase Storage bucket
-- with strict owner-folder RLS policies, SECURITY DEFINER RPCs set_my_avatar /
-- clear_my_avatar, and Rooms member avatar exposure without exposing emails.

begin;

-- ---------------------------------------------------------------
-- 1. Profile columns & format check
-- ---------------------------------------------------------------
alter table public.profiles
  add column if not exists avatar_path text null,
  add column if not exists avatar_updated_at timestamptz null;

alter table public.profiles
  drop constraint if exists profiles_avatar_path_format;

alter table public.profiles
  add constraint profiles_avatar_path_format check (
    avatar_path is null
    or avatar_path ~ ('^' || id::text || '/avatar\.(jpg|jpeg|png|webp)$')
  );

-- ---------------------------------------------------------------
-- 2. Storage bucket & owner-folder RLS policies
-- ---------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'avatars',
  'avatars',
  true,
  2097152,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "avatars public read" on storage.objects;
create policy "avatars public read" on storage.objects
  for select to anon, authenticated
  using (bucket_id = 'avatars');

drop policy if exists "avatars owner insert" on storage.objects;
create policy "avatars owner insert" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and name ~ ('^' || (select auth.uid())::text || '/avatar\.(jpg|jpeg|png|webp)$')
  );

drop policy if exists "avatars owner update" on storage.objects;
create policy "avatars owner update" on storage.objects
  for update to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and name ~ ('^' || (select auth.uid())::text || '/avatar\.(jpg|jpeg|png|webp)$')
  );

drop policy if exists "avatars owner delete" on storage.objects;
create policy "avatars owner delete" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

-- ---------------------------------------------------------------
-- 3. SECURITY DEFINER RPCs (never accept a user_id argument)
-- ---------------------------------------------------------------
create or replace function public.set_my_avatar(path text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  me uuid := auth.uid();
  updated_at timestamptz;
begin
  if me is null then
    raise exception 'Authentication required';
  end if;
  if path is null or path !~ ('^' || me::text || '/avatar\.(jpg|jpeg|png|webp)$') then
    raise exception 'Invalid avatar path';
  end if;

  update public.profiles
  set avatar_path = path,
      avatar_updated_at = clock_timestamp()
  where id = me
  returning avatar_updated_at into updated_at;

  if not found then
    raise exception 'Profile not found';
  end if;

  return jsonb_build_object(
    'avatarPath', path,
    'avatarUpdatedAt', updated_at
  );
end
$$;

create or replace function public.clear_my_avatar()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  me uuid := auth.uid();
  updated_at timestamptz;
begin
  if me is null then
    raise exception 'Authentication required';
  end if;

  update public.profiles
  set avatar_path = null,
      avatar_updated_at = clock_timestamp()
  where id = me
  returning avatar_updated_at into updated_at;

  if not found then
    raise exception 'Profile not found';
  end if;

  return jsonb_build_object(
    'avatarPath', null,
    'avatarUpdatedAt', updated_at
  );
end
$$;

revoke all on function public.set_my_avatar(text) from public, anon;
revoke all on function public.clear_my_avatar() from public, anon;
grant execute on function public.set_my_avatar(text) to authenticated;
grant execute on function public.clear_my_avatar() to authenticated;

-- ---------------------------------------------------------------
-- 4. Rooms integration: expose member avatar_path + updated_at
--    only to shared Room members (no emails ever exposed)
-- ---------------------------------------------------------------
create or replace function public.room_state(p_room uuid) returns jsonb
language sql volatile security definer set search_path = pg_catalog, public as $$
  select jsonb_build_object(
    'id', r.id, 'code', r.code, 'hostId', r.host_id, 'hostOnly', r.host_only,
    'track', r.track, 'positionMs', r.position_ms, 'anchorMs', r.anchor_ms, 'playing', r.playing,
    'queue', r.queue, 'activity', r.activity, 'seq', r.seq,
    'members', coalesce((
      select jsonb_agg(jsonb_build_object(
        'userId', m.user_id,
        'name', m.name,
        'lastSeenMs', (extract(epoch from m.last_seen) * 1000)::bigint,
        'avatarPath', p.avatar_path,
        'avatarUpdatedAt', case
          when p.avatar_updated_at is not null
          then (extract(epoch from p.avatar_updated_at) * 1000)::bigint
          else null
        end
      ) order by m.joined_at)
      from public.room_members m
      left join public.profiles p on p.id = m.user_id
      where m.room_id = r.id), '[]'::jsonb),
    'serverMs', public.room_now_ms()
  )
  from public.rooms r where r.id = p_room;
$$;

revoke all on function public.room_state(uuid) from public, anon, authenticated;

create or replace function public.avatar_to_rooms() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  room_id_row uuid;
begin
  if new.avatar_path is not distinct from old.avatar_path
     and new.avatar_updated_at is not distinct from old.avatar_updated_at then
    return new;
  end if;
  for room_id_row in
    select m.room_id from public.room_members m where m.user_id = new.id
  loop
    perform public.room_broadcast(room_id_row);
  end loop;
  return new;
end
$$;

revoke all on function public.avatar_to_rooms() from public, anon, authenticated;
drop trigger if exists avatar_to_rooms on public.profiles;
create trigger avatar_to_rooms
  after update of avatar_path, avatar_updated_at on public.profiles
  for each row execute function public.avatar_to_rooms();

-- Profiles RLS consistency note:
-- Existing policy "username lookup is public" (select using (true)) permits
-- pre-auth username availability checks and username/avatar_path reads.
-- public.profiles contains only (id, username, created_at, avatar_path, avatar_updated_at)
-- and never stores email addresses. Keep display names private in public.display_names.

commit;
