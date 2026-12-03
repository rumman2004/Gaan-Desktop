-- Migration 0008: private AI provider pool and pool-aware tag queue.
-- Before applying: take an approved, access-restricted backup and run the
-- count-only legacy-key query in AI_POOL_DESIGN.md. This migration does not
-- touch playback tables, RPCs, leases, or ownership epochs.

begin;

-- Remove only the six legacy provider-key fields from settings state. Keep the
-- rest of the payload intact; the same operation is safe to run repeatedly.
update public.user_data
set payload = jsonb_set(
  payload,
  '{state}',
  (payload -> 'state') - array[
    'geminiApiKey',
    'groqApiKey',
    'nvidiaApiKey',
    'openrouterApiKey',
    'cohereApiKey',
    'openaiApiKey'
  ],
  false
)
where store_name = 'settings'
  and jsonb_typeof(payload -> 'state') = 'object'
  and (payload -> 'state') ?| array[
    'geminiApiKey',
    'groqApiKey',
    'nvidiaApiKey',
    'openrouterApiKey',
    'cohereApiKey',
    'openaiApiKey'
  ];

-- Defense in depth for older clients that may still upload legacy settings.
create or replace function public.strip_legacy_ai_keys_from_settings()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if new.store_name = 'settings'
     and jsonb_typeof(new.payload -> 'state') = 'object' then
    new.payload := jsonb_set(
      new.payload,
      '{state}',
      (new.payload -> 'state') - array[
        'geminiApiKey',
        'groqApiKey',
        'nvidiaApiKey',
        'openrouterApiKey',
        'cohereApiKey',
        'openaiApiKey'
      ],
      false
    );
  end if;
  return new;
end
$$;

revoke all on function public.strip_legacy_ai_keys_from_settings() from public, anon, authenticated;
drop trigger if exists strip_legacy_ai_keys_from_settings on public.user_data;
create trigger strip_legacy_ai_keys_from_settings
before insert or update on public.user_data
for each row execute function public.strip_legacy_ai_keys_from_settings();

do $$
begin
  if to_regclass('vault.secrets') is null
     or to_regclass('vault.decrypted_secrets') is null
     or (
       to_regprocedure('vault.create_secret(text,text,text)') is null
       and to_regprocedure('vault.create_secret(text,text,text,uuid)') is null
     ) then
    raise exception 'Supabase Vault is required before applying migration 0008';
  end if;
end
$$;

create table if not exists public.admin_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.ai_pool_config (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false,
  max_requests_per_minute integer not null default 10 check (max_requests_per_minute between 1 and 120),
  max_requests_per_day integer not null default 60 check (max_requests_per_day between 1 and 10000),
  max_tag_batch_size integer not null default 20 check (max_tag_batch_size between 1 and 100),
  max_provider_attempts integer not null default 3 check (max_provider_attempts between 1 and 3),
  updated_at timestamptz not null default now()
);

insert into public.ai_pool_config (singleton)
values (true)
on conflict (singleton) do nothing;

create table if not exists public.provider_defaults (
  provider_kind text not null check (provider_kind in ('gemini', 'nvidia', 'openrouter', 'groq', 'cohere', 'openai')),
  base_url text not null check (length(base_url) between 8 and 512),
  request_format text not null check (request_format in ('openai_chat', 'gemini_generate', 'cohere_chat')),
  starting_rpm integer check (starting_rpm is null or starting_rpm > 0),
  starting_rpd integer check (starting_rpd is null or starting_rpd > 0),
  source_url text not null check (length(source_url) between 8 and 2048),
  verified_on date not null,
  enabled boolean not null default true,
  primary key (provider_kind, base_url)
);

create table if not exists public.provider_free_models (
  provider_kind text not null check (provider_kind in ('gemini', 'nvidia', 'openrouter', 'groq', 'cohere', 'openai')),
  model text not null check (length(model) between 1 and 256),
  source_url text not null check (length(source_url) between 8 and 2048),
  verified_on date not null,
  enabled boolean not null default true,
  primary key (provider_kind, model)
);

create table if not exists public.ai_quota_groups (
  quota_group_key text primary key check (length(quota_group_key) between 1 and 768),
  cooldown_until timestamptz,
  correlated_rate_limits integer not null default 0 check (correlated_rate_limits >= 0),
  last_rate_limit_at timestamptz,
  updated_at timestamptz not null default now()
);

create table if not exists public.ai_providers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 100),
  provider_kind text not null,
  base_url text not null,
  model text not null,
  vault_secret_id uuid not null unique,
  label text not null check (length(label) between 1 and 128),
  quota_group_key text not null references public.ai_quota_groups(quota_group_key),
  enabled boolean not null default false,
  priority integer not null default 100 check (priority between 0 and 100000),
  weight integer not null default 1 check (weight between 1 and 10000),
  learned_rpm integer check (learned_rpm is null or learned_rpm > 0),
  learned_rpd integer check (learned_rpd is null or learned_rpd > 0),
  daily_limit_override integer check (daily_limit_override is null or daily_limit_override > 0),
  usage_day date not null default (now() at time zone 'UTC')::date,
  used_today integer not null default 0 check (used_today >= 0),
  minute_window_count integer not null default 0 check (minute_window_count >= 0),
  window_started_at timestamptz not null default now(),
  cooldown_until timestamptz,
  consecutive_failures integer not null default 0 check (consecutive_failures >= 0),
  success_count bigint not null default 0 check (success_count >= 0),
  failure_count bigint not null default 0 check (failure_count >= 0),
  rate_limit_count bigint not null default 0 check (rate_limit_count >= 0),
  avg_latency_ms numeric(12, 2) check (avg_latency_ms is null or avg_latency_ms >= 0),
  last_error_code text check (last_error_code is null or length(last_error_code) <= 64),
  last_used_at timestamptz,
  last_validated_at timestamptz,
  validation_status text not null default 'pending'
    check (validation_status in ('pending', 'valid', 'invalid', 'needs_attention')),
  disabled_reason text check (disabled_reason is null or length(disabled_reason) <= 64),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (provider_kind, base_url)
    references public.provider_defaults(provider_kind, base_url),
  foreign key (provider_kind, model)
    references public.provider_free_models(provider_kind, model)
);

create index if not exists ai_providers_selection_idx
  on public.ai_providers (enabled, validation_status, priority, cooldown_until);
create index if not exists ai_providers_quota_group_idx
  on public.ai_providers (quota_group_key);

create table if not exists public.ai_user_usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  usage_day date not null,
  daily_count integer not null default 0 check (daily_count >= 0),
  minute_count integer not null default 0 check (minute_count >= 0),
  minute_window_started_at timestamptz not null default now(),
  primary key (user_id, usage_day)
);

create table if not exists public.track_tags (
  track_ref text not null check (track_ref ~ '^[a-z][a-z0-9_-]{0,15}:[A-Za-z0-9_-]{1,128}$'),
  schema_version integer not null check (schema_version > 0),
  tags jsonb not null check (jsonb_typeof(tags) = 'array' and jsonb_array_length(tags) <= 32),
  confidence numeric(4, 3) not null check (confidence between 0 and 1),
  provenance text not null check (provenance in ('ai', 'human-reviewed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (track_ref, schema_version)
);

create table if not exists public.tag_queue (
  id bigint generated always as identity primary key,
  track_ref text not null check (track_ref ~ '^[a-z][a-z0-9_-]{0,15}:[A-Za-z0-9_-]{1,128}$'),
  schema_version integer not null check (schema_version > 0),
  status text not null default 'pending'
    check (status in ('pending', 'leased', 'completed', 'deferred', 'failed')),
  attempt_count integer not null default 0 check (attempt_count between 0 and 5),
  available_at timestamptz not null default now(),
  lease_expires_at timestamptz,
  estimated_tokens integer not null default 512 check (estimated_tokens between 1 and 20000),
  normalized_error_code text check (normalized_error_code is null or length(normalized_error_code) <= 64),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (track_ref, schema_version)
);

create index if not exists tag_queue_drain_idx
  on public.tag_queue (status, available_at, created_at);
create index if not exists tag_queue_expired_lease_idx
  on public.tag_queue (lease_expires_at)
  where status = 'leased';

do $$
declare table_name text;
begin
  foreach table_name in array array[
    'admin_users',
    'ai_pool_config',
    'provider_defaults',
    'provider_free_models',
    'ai_quota_groups',
    'ai_providers',
    'ai_user_usage',
    'track_tags',
    'tag_queue'
  ] loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('drop policy if exists %I on public.%I', table_name || '_deny_client_access', table_name);
    execute format(
      'create policy %I on public.%I for all to anon, authenticated using (false) with check (false)',
      table_name || '_deny_client_access',
      table_name
    );
    execute format('revoke all on table public.%I from public, anon, authenticated', table_name);
    execute format('grant all on table public.%I to service_role', table_name);
  end loop;
end
$$;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select 1
    from public.admin_users
    where user_id = auth.uid()
  )
$$;

revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

create or replace function public.reserve_ai_user_request()
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  requester uuid := auth.uid();
  current_time_utc timestamptz := clock_timestamp();
  current_day_utc date := (clock_timestamp() at time zone 'UTC')::date;
  config_row public.ai_pool_config%rowtype;
  usage_row public.ai_user_usage%rowtype;
  next_minute_count integer;
  next_minute_start timestamptz;
begin
  if requester is null then
    return false;
  end if;

  select * into config_row
  from public.ai_pool_config
  where singleton = true;

  if not found or not config_row.enabled then
    return false;
  end if;

  insert into public.ai_user_usage (user_id, usage_day)
  values (requester, current_day_utc)
  on conflict (user_id, usage_day) do nothing;

  select * into usage_row
  from public.ai_user_usage
  where user_id = requester and usage_day = current_day_utc
  for update;

  if usage_row.minute_window_started_at <= current_time_utc - interval '1 minute' then
    next_minute_count := 0;
    next_minute_start := current_time_utc;
  else
    next_minute_count := usage_row.minute_count;
    next_minute_start := usage_row.minute_window_started_at;
  end if;

  if usage_row.daily_count >= config_row.max_requests_per_day
     or next_minute_count >= config_row.max_requests_per_minute then
    if next_minute_start <> usage_row.minute_window_started_at then
      update public.ai_user_usage
      set minute_count = 0,
          minute_window_started_at = next_minute_start
      where user_id = requester and usage_day = current_day_utc;
    end if;
    return false;
  end if;

  update public.ai_user_usage
  set daily_count = daily_count + 1,
      minute_count = next_minute_count + 1,
      minute_window_started_at = next_minute_start
  where user_id = requester and usage_day = current_day_utc;

  return true;
end
$$;

revoke all on function public.reserve_ai_user_request() from public, anon;
grant execute on function public.reserve_ai_user_request() to authenticated;

create or replace function public.ai_pool_add_provider(
  p_provider_name text,
  p_provider_kind text,
  p_provider_base_url text,
  p_provider_model text,
  p_provider_api_key text,
  p_provider_priority integer default 100,
  p_provider_weight integer default 1
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  new_secret_id uuid;
  new_provider_id uuid;
  new_quota_group_key text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role required';
  end if;
  if p_provider_api_key is null or length(p_provider_api_key) < 1 or length(p_provider_api_key) > 4096 then
    raise exception 'invalid provider credential';
  end if;
  if p_provider_name is null or length(btrim(p_provider_name)) < 1 or length(p_provider_name) > 100 then
    raise exception 'invalid provider name';
  end if;
  if p_provider_priority not between 0 and 100000 or p_provider_weight not between 1 and 10000 then
    raise exception 'invalid provider selection settings';
  end if;
  if not exists (
    select 1 from public.provider_defaults
    where provider_kind = p_provider_kind
      and base_url = p_provider_base_url
      and enabled
  ) or not exists (
    select 1 from public.provider_free_models
    where provider_kind = p_provider_kind
      and model = p_provider_model
      and enabled
  ) then
    raise exception 'provider endpoint or free model is not approved';
  end if;

  new_quota_group_key :=
    lower(p_provider_kind) || ':' || lower(regexp_replace(p_provider_base_url, '/+$', ''));
  insert into public.ai_quota_groups (quota_group_key)
  values (new_quota_group_key)
  on conflict (quota_group_key) do nothing;

  select vault.create_secret(
    p_provider_api_key,
    btrim(p_provider_name),
    'GAAN AI provider credential'
  ) into new_secret_id;

  insert into public.ai_providers (
    name,
    provider_kind,
    base_url,
    model,
    vault_secret_id,
    label,
    quota_group_key,
    priority,
    weight
  )
  values (
    btrim(p_provider_name),
    p_provider_kind,
    p_provider_base_url,
    p_provider_model,
    new_secret_id,
    btrim(p_provider_name),
    new_quota_group_key,
    p_provider_priority,
    p_provider_weight
  )
  returning id into new_provider_id;

  return new_provider_id;
end
$$;

revoke all on function public.ai_pool_add_provider(text, text, text, text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.ai_pool_add_provider(text, text, text, text, text, integer, integer) to service_role;

create or replace function public.ai_pool_remove_provider(provider_id uuid)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  secret_id uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role required';
  end if;

  select vault_secret_id into secret_id
  from public.ai_providers
  where id = provider_id
  for update;

  if not found then
    return false;
  end if;

  delete from public.ai_providers where id = provider_id;
  delete from vault.secrets where id = secret_id;
  return true;
end
$$;

revoke all on function public.ai_pool_remove_provider(uuid) from public, anon, authenticated;
grant execute on function public.ai_pool_remove_provider(uuid) to service_role;

create or replace function public.pool_pick(
  preferred_kind text default null,
  excluded_provider_ids uuid[] default '{}'::uuid[]
)
returns table (
  provider_id uuid,
  provider_kind text,
  base_url text,
  model text,
  label text,
  quota_group_key text,
  api_key text
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  candidate public.ai_providers%rowtype;
  secret_value text;
  now_utc timestamptz := clock_timestamp();
  day_utc date := (clock_timestamp() at time zone 'UTC')::date;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role required';
  end if;
  if not exists (select 1 from public.ai_pool_config where singleton and enabled) then
    return;
  end if;

  select p.* into candidate
  from public.ai_providers p
  join public.provider_defaults d
    on d.provider_kind = p.provider_kind and d.base_url = p.base_url and d.enabled
  join public.provider_free_models m
    on m.provider_kind = p.provider_kind and m.model = p.model and m.enabled
  join public.ai_quota_groups g on g.quota_group_key = p.quota_group_key
  where p.enabled
    and p.validation_status = 'valid'
    and (p.cooldown_until is null or p.cooldown_until <= now_utc)
    and (g.cooldown_until is null or g.cooldown_until <= now_utc)
    and (p.usage_day <> day_utc
      or p.used_today < coalesce(p.daily_limit_override, p.learned_rpd, d.starting_rpd))
    and (p.window_started_at <= now_utc - interval '1 minute'
      or p.minute_window_count < coalesce(p.learned_rpm, d.starting_rpm))
    and coalesce(p.daily_limit_override, p.learned_rpd, d.starting_rpd) is not null
    and coalesce(p.learned_rpm, d.starting_rpm) is not null
    and not (p.id = any(coalesce(excluded_provider_ids, '{}'::uuid[])))
    and exists (
      select 1 from vault.decrypted_secrets s
      where s.id = p.vault_secret_id and s.decrypted_secret is not null
    )
  order by
    case when preferred_kind is not null and p.provider_kind = preferred_kind then 0 else 1 end,
    (p.success_count + 1)::numeric / (p.success_count + p.failure_count + 2) desc,
    p.avg_latency_ms asc nulls last,
    greatest(
      coalesce(p.daily_limit_override, p.learned_rpd, d.starting_rpd)
        - case when p.usage_day = day_utc then p.used_today else 0 end,
      0
    ) desc,
    greatest(
      coalesce(p.learned_rpm, d.starting_rpm)
        - case when p.window_started_at > now_utc - interval '1 minute' then p.minute_window_count else 0 end,
      0
    ) desc,
    p.priority asc,
    -ln(greatest(random(), 0.000001)) / p.weight
  for update of p skip locked
  limit 1;

  if not found then
    return;
  end if;

  update public.ai_providers p
  set usage_day = day_utc,
      used_today = case when p.usage_day = day_utc then p.used_today + 1 else 1 end,
      minute_window_count = case
        when p.window_started_at <= now_utc - interval '1 minute' then 1
        else p.minute_window_count + 1
      end,
      window_started_at = case
        when p.window_started_at <= now_utc - interval '1 minute' then now_utc
        else p.window_started_at
      end,
      last_used_at = now_utc,
      updated_at = now_utc
  where p.id = candidate.id;

  select s.decrypted_secret into secret_value
  from vault.decrypted_secrets s
  where s.id = candidate.vault_secret_id;

  if secret_value is null then
    raise exception 'provider credential unavailable';
  end if;

  return query
  select candidate.id, candidate.provider_kind, candidate.base_url,
         candidate.model, candidate.label, candidate.quota_group_key, secret_value;
end
$$;

revoke all on function public.pool_pick(text, uuid[]) from public, anon, authenticated;
grant execute on function public.pool_pick(text, uuid[]) to service_role;

create or replace function public.tag_queue_claim(
  max_items integer,
  token_budget integer,
  lease_seconds integer default 180
)
returns setof public.tag_queue
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  queue_row public.tag_queue%rowtype;
  now_utc timestamptz := clock_timestamp();
  tokens_claimed integer := 0;
  items_claimed integer := 0;
  item_limit integer := least(greatest(coalesce(max_items, 0), 0), 20);
  safe_lease_seconds integer := least(greatest(coalesce(lease_seconds, 180), 30), 300);
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role required';
  end if;
  if token_budget is null or token_budget < 1 or item_limit = 0
     or not exists (select 1 from public.ai_pool_config where singleton and enabled) then
    return;
  end if;

  update public.tag_queue
  set status = 'failed',
      lease_expires_at = null,
      normalized_error_code = 'ATTEMPTS_EXHAUSTED',
      updated_at = now_utc
  where status = 'leased'
    and lease_expires_at <= now_utc
    and attempt_count >= 5;

  for queue_row in
    select q.*
    from public.tag_queue q
    where q.attempt_count < 5
      and (
        (q.status in ('pending', 'deferred') and q.available_at <= now_utc)
        or (q.status = 'leased' and q.lease_expires_at <= now_utc)
      )
      and q.estimated_tokens <= least(token_budget, 20000)
    order by case when q.status = 'leased' then 0 else 1 end, q.available_at, q.created_at
    for update skip locked
    limit least(item_limit * 10, 200)
  loop
    if queue_row.estimated_tokens <= least(token_budget, 20000) - tokens_claimed then
      update public.tag_queue q
      set status = 'leased',
          attempt_count = q.attempt_count + 1,
          lease_expires_at = now_utc + make_interval(secs => safe_lease_seconds),
          normalized_error_code = null,
          updated_at = now_utc
      where q.id = queue_row.id
      returning q.* into queue_row;

      tokens_claimed := tokens_claimed + queue_row.estimated_tokens;
      items_claimed := items_claimed + 1;
      return next queue_row;
      if items_claimed >= item_limit then
        exit;
      end if;
    end if;
  end loop;
end
$$;

revoke all on function public.tag_queue_claim(integer, integer, integer) from public, anon, authenticated;
grant execute on function public.tag_queue_claim(integer, integer, integer) to service_role;

create or replace function public.ai_pool_retention_cleanup()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  removed_usage integer := 0;
  removed_queue integer := 0;
  utc_day date := (clock_timestamp() at time zone 'UTC')::date;
begin
  delete from public.ai_user_usage
  where usage_day < utc_day - 35;
  get diagnostics removed_usage = row_count;

  delete from public.tag_queue
  where status in ('completed', 'failed')
    and updated_at < clock_timestamp() - interval '90 days';
  get diagnostics removed_queue = row_count;

  return jsonb_build_object(
    'removedUsageRows', removed_usage,
    'removedQueueRows', removed_queue
  );
end
$$;

revoke all on function public.ai_pool_retention_cleanup() from public, anon, authenticated;
grant execute on function public.ai_pool_retention_cleanup() to service_role;

do $$
declare
  job_exists boolean := false;
begin
  if to_regnamespace('cron') is null then
    raise warning 'Supabase pg_cron is unavailable: enable it, rerun migration 0008, and verify the gaan-ai-pool-retention job before relying on scheduled AI usage cleanup.';
    return;
  end if;

  execute 'select exists(select 1 from cron.job where jobname = $1)'
    into job_exists using 'gaan-ai-pool-retention';
  if not job_exists then
    execute 'select cron.schedule($1, $2, $3)'
      using 'gaan-ai-pool-retention', '30 3 * * *', 'select public.ai_pool_retention_cleanup()';
  end if;
end
$$;

commit;
