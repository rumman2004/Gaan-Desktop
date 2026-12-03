# GAAN AI Provider Pool

## Status and scope

Phase 1 audit/design only, 2026-12-03. No migrations, application code, live
backend calls, deployments, or secret reads were performed for this phase.

The target is a server-side, database-backed provider pool shared by the
Electron desktop client and the React Native mobile client. Provider credentials
and provider calls move out of both clients and into Supabase Edge Functions.
The database stores provider credentials in Supabase Vault; application tables
store only Vault secret IDs.

The last desktop migration is `0007-playback-cleanup.sql`; the next additive
migration is `0008-ai-provider-pool.sql`. It must not edit or replace any
playback-sync tables, functions, grants, payloads, leases, ownership epochs,
or `playback_request` / `playback_topic_ok`.

## Phase 1 audit

### Projects selected

- Desktop: this repository, Electron + React/TypeScript.
- Mobile: `D:\Rumman Ahmed\Projects\depolyed\Gaan IOS`, Expo / React Native
  0.88.1, with Supabase Auth and the AI recommendation and playback-sync
  services. This is the closest match to the requested mobile app.
- A separate `Gaan ios and Android react native\gaan-mobile` checkout also
  exists; it is a distinct older `1.0.0` tree with its own local modification.
  Do not silently substitute it for `Gaan IOS`.

The selected mobile tree is on `wip/native-fencing`, has no Git `origin`, and
already has three modified Android Gradle cache/lock files. Those changes are
pre-existing and must be preserved; no mobile files were changed during this
audit.

### Existing AI behavior and migration risks

- Desktop `src/lib/aiRecs.ts` and mobile `src/services/aiRecs.ts` call provider
  HTTP APIs directly. Both contain provider endpoints, keys, model selection,
  parsing, and fallback logic in client code. Settings expose provider-key
  fields and persist the settings store locally.
- Desktop `src/stores/settings.ts` reads provider-key environment variables;
  desktop release workflows also pass legacy provider secrets to build steps.
  Mobile `app.config.ts` places provider-key environment values in Expo `extra`,
  and `src/utils/config.ts` reads those and `EXPO_PUBLIC_*` variables. These
  paths must be removed from app builds and CI; the local seed script is the
  only consumer of legacy `.env` provider keys.
- Both apps synchronize the `settings` store to `public.user_data`. Their
  `stripForUpload` implementations strip device-owned settings only. They do
  not strip the AI key fields before the settings payload is upserted. A key
  saved in AI Settings may therefore already have been copied to Supabase.
  No live data was inspected. Migration `0008` must scrub the known legacy AI
  key fields from existing `user_data` settings payloads, and both clients must
  clear them from local persisted settings. Treat previously synchronized keys
  as potentially exposed and advise the owner to rotate them after migration.
- Desktop and mobile Home curation currently builds prompts from listening
  signals such as recently played and liked tracks. Playlist prompts can include
  playlist names and samples. These prompts conflict with the new privacy rule.
  Future provider payloads must be constructed from an explicit allowlist of
  track metadata only (`title`, `artist`, `album`, `language`); do not serialize
  history, likes, user IDs, emails, playlist names, local track IDs, or other
  profile data. Home curation can use current/selected track metadata as a seed
  or fall back to the existing non-AI feed; it must not forward listening
  history.
- Neither repository has local Edge Function implementations for
  `tag-tracks`, `reco-labels`, `smart-playlist`, or `ai-admin`. The desktop
  `supabase/migrations/` folder currently ends at `0007`; searches found no
  `play_events` or `track_tags` table definitions in the audited repositories.
  Existing desktop/mobile AI work covers song/playlist recommendations, Smart
  Shuffle, and AI Home picks, not a database-backed tagging/label service.

### Supabase and playback boundary

The desktop schema defines profiles and per-user `user_data`; migrations
`0001`-`0007` add Rooms, display names, playback devices/sessions/commands,
lease fencing, ownership epochs, and cleanup. There is no AI provider pool or
admin registry in the local migration history. Mobile uses the same Supabase
project configuration pattern and user session but has no local migrations or
Edge Function directory.

Use the existing Auth session and publishable/anon key from each client. The
service-role key is server-only and may be configured only for Edge Functions.
All new pool tables use RLS with explicit deny-all policies and no direct
`anon`/`authenticated` table grants. Keep the new database objects additive and
separately named; do not modify the playback coordinator or its contract.

## Target architecture

```text
Desktop or mobile client
  -> authenticated Supabase Edge Function
  -> validate request and atomically reserve per-user capacity
  -> pool_pick / provider adapter (server-side only)
  -> provider receives approved track metadata only
  -> validate strict response schema
  -> pool_report counters and adaptive limits
  -> structured response to client (never a credential)
```

The client sends a user session to the Edge Function for authentication and
per-user accounting. That identity is not included in the provider request.
Provider calls contain only allowlisted track metadata. Do not retain prompts,
provider response bodies, decrypted keys, or access tokens in logs or analytics.
Only normalized error codes and aggregate usage/latency counters may be stored.

Client recommendation code becomes a thin typed Edge Function client. Shared
Deno provider adapters live under `supabase/functions/_shared/`; the feature
functions are `tag-tracks`, `reco-labels`, and `smart-playlist`, plus the
admin-only `ai-admin`. Set `verify_jwt` for client-facing functions and enforce
request-size, track-count, CORS, and timeout bounds at the function boundary.

The provider/model catalog is free-tier-only. The server must reject models
whose free-tier status is not confirmed; a custom OpenAI-compatible endpoint is
not presumed free merely because it accepts the OpenAI API format. Verify model
availability and endpoint/auth/response formats against each provider's
official docs before seeding. Provider rate and quota values are estimates only
when the docs support them, must carry a source/date, and must not be presented
as guaranteed limits.

## Data model

### `provider_defaults`

One row per provider kind / endpoint profile. Store the provider kind, canonical
base URL, request format, documented starting RPM/RPD estimates, docs reference
and verification date. Defaults seed learning; they do not override observed
rate-limit headers. Do not invent provider limits.

### `provider_free_models`

An explicit server-side allowlist of provider kind, model ID, free-tier
verification source/date, and enabled status. `ai-admin` rejects models absent
from this catalog. Updating it requires reviewed source verification; a model
name or provider response alone is not proof of free usage.

### `ai_providers`

One row per API key, with the supplied name/model and an inferred provider kind
and endpoint for known providers. Include:

- `id`, `name`, `kind`, `base_url`, `model`, `vault_secret_id`, `label`
- `enabled`, `priority`, `weight`
- inferred `quota_group_key` for correlated provider/project cooldowns
- `learned_rpm`, `learned_rpd`, `daily_limit_override`
- `used_today`, `minute_window_count`, `window_started_at`, `day_reset_at`
- `cooldown_until`, `consecutive_failures`, success/failure/rate-limit counts
- `avg_latency_ms` (EWMA), normalized `last_error_code`, `last_used_at`
- `last_validated_at`, `validation_status`, `disabled_reason`, timestamps

Never add an API-key plaintext column. Assign duplicate names stable labels
(`gemini #1`, `gemini #2`, ...). Use UTC quota windows. A deterministic
`quota_group_key` based on provider kind and normalized endpoint allows a
correlated provider/account 429 to cool down sibling keys rather than rotating
keys to evade shared provider limits.

### Supporting tables

- `admin_users`: manually populated with admin Auth user UUIDs. RLS deny-all;
  no email or user-profile fields.
- `ai_user_usage`: per-user/per-day and per-minute atomic counters for the hard
  GAAN request cap. RLS deny-all. A narrow `reserve_ai_user_request()` wrapper
  derives the user from `auth.uid()`; it never accepts a user ID parameter.

Add any required indexes and constraints in `0008`. Apply RLS and explicit
`USING (false)` / `WITH CHECK (false)` policies to all new tables, and revoke
table access from `public`, `anon`, and `authenticated`, including both
provider-default/catalog tables.

## Credential and admin flow

`ai-admin` requires a valid user session and calls `is_admin()` for every
action. The admin Settings screen is hidden for non-admins, but the Edge
Function check is authoritative. `is_admin()` reads `admin_users` through a
safe `SECURITY DEFINER` function; it exposes only a boolean. Any SQL function
that returns credentials or mutates the provider pool is executable only by
`service_role`. Feature Edge Functions call `reserve_ai_user_request()` with
the user bearer token so SQL derives the quota subject from `auth.uid()`.
`is_admin()` and `reserve_ai_user_request()` are the only authenticated-role
SQL exceptions: the former returns a boolean; the latter reserves only the
caller's quota and returns no user or pool data.

For known names (`gemini`, `groq`, `openrouter`, `nvidia`, `cohere`), infer
provider kind, endpoint, and request format from `provider_defaults`. Unknown
names are custom OpenAI-compatible providers and require an explicit base URL;
they remain disabled until a free model is approved.

The admin form uses a masked, transient key input. `add_key` sends the key over
HTTPS to `ai-admin`; the function validates the admin, stores the secret in
Vault, makes one bounded validation request, records only a friendly validation
status, and returns no key. Keep the form to Name, Model, and API key; selecting
Custom reveals the required Base URL. Clear the input immediately after submit.
`test_key` must not persist an unsaved value. `list_keys` returns masked metadata only.
Disable/enable changes state; remove deletes the Vault secret as well as the
provider row. `ai-admin` supports `add_key`, `test_key`, `list_keys`, `enable`,
`disable`, and `remove`. The desktop/mobile admin list shows label, provider,
model, status (`working`, `cooling down`, `over quota`, `disabled`, or `needs
attention`), today's usage, success rate, average latency, last normalized
error, and Test/Enable/Disable/Remove actions, plus Add another key. Preserve
loading, empty, and error states in the existing platform design. The mobile UI
also uses 44pt-or-larger touch targets, safe areas, keyboard avoidance,
accessibility labels, and must not overlap player/tab controls.

The function verifies the user session first, calls `is_admin()` with that
user-scoped identity, and only then uses a separate service-role client for
privileged pool operations. Admin SQL may also use
`add_ai_key(name, model, api_key, label)`; the final runbook will include the
exact dashboard command.

The one-time `scripts/seed-ai-keys.mjs` reads legacy provider variables from a
local `.env`, calls the authenticated admin function, never prints or writes
values, is excluded from CI, and is committed without any key values. Remove
legacy provider variables from CI/build configuration after successful seeding.

## Selection and adaptive limits

1. Authenticate and validate the feature request; atomically reserve the
   per-user daily/rate budget before doing provider work. Keep the GAAN-owned
   per-user cap separate from provider-reported limits.
2. Obtain eligible candidates from `pool_pick(n)`: enabled, validated, not
   cooling down, under daily/minute quota, and approved free model. It returns
   the decrypted key only to the current Edge Function request. Reserve per-key
   capacity atomically to avoid concurrent overuse.
3. Rank by recent success rate, EWMA latency, remaining quota, priority and
   weight; weighted-random selection spreads requests across eligible keys.
   Cache only non-secret candidate metadata for 30-60 seconds. Decrypted keys
   are fetched/used only within the current Edge Function request and never
   cached between requests.
4. Bound provider failover to at most three attempts. Prefer another provider
   group on attempt two; never retry the same failing key. A shared-project
   or account-level limit applies a group cooldown when correlated 429s arrive
   from distinct keys. Do not rotate keys to evade provider terms.
5. Parse provider-specific headers (`Retry-After`, `x-ratelimit-*`, and
   equivalents) and report observed values. On 429, use `Retry-After` or bounded
   exponential backoff; reduce learned RPM with AIMD. Raise it gradually only
   after a clean success stretch, never above a verified safe ceiling.
6. Disable a key on 401/403 with a normalized reason; mark a 404 model failure
   invalid; back off 5xx/timeouts without lowering learned limits. Record
   latency with EWMA, reset consecutive failures after success, and disable a
   key with a `needs attention` reason after 10 consecutive failures.
7. Reset daily counters lazily on use and with named, guarded `pg_cron` jobs.
   Keep the cap effective if cron is unavailable. Daily exhaustion cools the
   key until its next UTC reset.

Exact provider starting values and model availability are Phase 2 research
items: verify each official provider source at implementation time, store the
source/date, and label all initial rates as starting estimates.

## Feature contracts and fallback behavior

- `tag-tracks`: accept bounded arrays of track metadata; validate every tag
  against an allowlisted vocabulary. Return a clear error if AI is unavailable.
- `reco-labels`: return schema-validated labels; use existing deterministic
  template labels if every AI attempt fails.
- `smart-playlist`: accept bounded selected-track metadata (not playlist name,
  account identity, or listening history); return validated song metadata.
  Return an explicit `AI unavailable` error after the bounded retries.
- Existing AI Home curation must not send recent/liked/history lists. Use only
  explicit current/selected track metadata as a seed, or leave the non-AI Home
  feed intact when there is no valid seed/provider.

Validate strict JSON against per-feature schemas and allowed vocabularies before
returning or persisting any output. Permit one bounded retry for invalid JSON
or schema output. Never persist unvalidated AI content. Do not return raw
provider errors or success-shaped empty data when the feature contract requires
an error.

## Security controls and verification targets

- Pin privileged SQL functions to `search_path = pg_catalog, public`; revoke
  execution from `public` and `anon`. Grant only narrowly required functions.
- Keep Vault APIs and decrypted secret reads inside privileged server functions.
- Enable JWT verification for all client-facing Edge Functions; derive user
  identity from the verified session, never request JSON.
- Bound input bytes, number/length of track fields, request duration, attempts,
  per-user minute/day usage, per-key minute/day usage, and provider response
  size.
- Redact API keys, prompts, model output and provider response bodies from logs
  and error responses. Store only normalized error codes and aggregate metrics.
- Verification SQL/runbook must prove RLS, deny policies, grants, pinned search
  paths, cron jobs, Vault references and that anon/ordinary authenticated users
  cannot read pool tables, invoke pool functions, or use `ai-admin`.
- Tests must prove no key/prompt/history/user ID appears in any provider request,
  log capture, or response.

## Rollback

1. Disable the client-facing Edge Function routes and admin actions first.
   Existing playback and Auth features remain untouched.
2. Revert client routing to non-AI behavior only; do not restore the old direct
   provider-key client chain.
3. Pause the named AI cron jobs and revoke AI function grants.
4. Keep provider rows/Vault references while diagnosing. On intentional
   decommission, remove keys through the admin remove action so Vault secrets
   are deleted explicitly; then drop AI-only functions/tables in a later,
   reviewed migration.
5. Never roll back by editing migrations `0001`-`0007` or by deleting/modifying
   playback tables/functions, `playback_request`, `playback_topic_ok`, leases,
   or ownership epochs.

## Phase boundaries

| Phase | Deliverable |
| --- | --- |
| 1. Audit | This document and a `PROGRESS.md` checkpoint. |
| 2. Database | Additive `0008-ai-provider-pool.sql`, SQL tests, and rollback-safe schema. |
| 3. Edge Functions | Shared Deno adapters/pool, three feature functions, and guarded `ai-admin`. |
| 4. Desktop | Edge-only recommendation client and admin Settings UI. |
| 5. Verification | Offline tests, deploy/verification runbook, no live deploy or secret commands. |
| 6. Mobile | Port the desktop client service contract, add admin Settings UI/tests, preserve playback sync. |

Client tests must cover Edge service requests, admin/non-admin visibility, form
validation, transient key clearing, and absence of key values in persisted state,
logs, cloud payloads, and responses. Mobile tests additionally cover touch
targets, accessibility labels, keyboard avoidance, and player/tab-bar overlap.

No Supabase project has been queried. Provider docs, actual Vault/pg_cron state,
existing deployed functions/tables, stored legacy keys, and live authorization
remain unverified. Phase 2 must inspect current official provider docs before
adding starting rate estimates.
