# GAAN AI Provider Pool

## Status and scope

Phase 1 audit and security gate completed; Phase 2 migration and offline SQL
tests are implemented, 2026-12-03. The operator reports applying migration
0008 to a test Supabase project and receiving zero counts for all legacy-key
fields afterward. The agent did not connect to Supabase; no production
migration or deployment is reported.

## Key-management decision

The developer manages shared provider keys in Supabase SQL Editor by calling
the migration's real SQL functions; keys must never pass through an app. Do not
implement admin screens, an `ai-admin` Edge Function, admin client wrappers,
or a tagging progress card. `admin_users` and `is_admin()` may remain in the
schema but are unused by clients. Before publishing SQL key-entry instructions,
verify the actual `ai_pool_add_provider` signature and its service-role guard;
never guess an invocation or insert plaintext into `ai_providers`.

Any earlier proposal for admin UI, `ai-admin`, client key management, or a
tagging progress card is superseded and must not be implemented.

The target is a server-side, database-backed provider pool shared by the
Electron desktop client and the React Native mobile client. Provider credentials
and provider calls move out of both clients and into Supabase Edge Functions.
The database stores provider credentials in Supabase Vault; application tables
store only Vault secret IDs.

Archived SQL Editor script `supabase/sql-editor-history/0008-ai-provider-pool.sql`
was planned after `0007-playback-cleanup.sql`. It must not edit or replace any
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

At the original audit, the selected mobile tree was on `wip/native-fencing`
without a remote. The owner has since pushed it to the private
`rumman2004/Gaan-Rebuild` repository; `wip/native-fencing` matches its remote.
The current `HEAD` and index contain no `modules/**/.gradle/**` paths; the
local cache remains ignored by `.gitignore`.

### Existing AI behavior and migration risks

- At audit time, desktop `src/lib/aiRecs.ts` and mobile
  `src/services/aiRecs.ts` called provider HTTP APIs directly. Those requests
  and provider credential reads have now been removed. The shared-pool Edge
  Functions and their authenticated client transport are not implemented yet,
  so AI requests remain disabled; deterministic recommendation and queue
  fallbacks stay active.
- The legacy Desktop settings fields were previously initialized from
  environment variables, and release workflows passed provider secrets to
  build steps. Mobile `app.config.ts` and `src/utils/config.ts` previously
  exposed the same values through Expo `extra`. These build/config paths have
  been removed; no legacy-key seed path is permitted.
- Both apps synchronize the `settings` store to `public.user_data`; before the
  privacy changes, upload filtering did not strip AI key fields. A key saved
  in AI Settings may therefore already have been copied to Supabase. No live
  data was inspected.

### Legacy AI key audit and release gate

The exact persisted fields requiring removal are
`geminiApiKey`, `groqApiKey`, `nvidiaApiKey`, `openrouterApiKey`,
`cohereApiKey`, and `openaiApiKey`. Provider model/base-URL settings are not
credentials and are not part of this scrub.

Desktop read/write/sync paths:

- `src/stores/settings.ts`: reads build environment defaults, initializes and
  persists all six fields, and exposes setters.
- `src/lib/aiRecs.ts`: reads the settings/environment keys to configure
  provider requests and provider validation.
- `src/views/SettingsView.tsx`: reads the fields, exposes password inputs and
  Test buttons, and writes via the settings setters.
- `.github/workflows/build-windows.yml` and
  `.github/workflows/build-mac.yml`: inject legacy provider secrets into the
  renderer/main build environment.
- `src/lib/config.ts` includes `settings` in `SYNCED_STORES`.
  `electron/sync.ts` sends the settings envelope to `user_data`; its
  `stripForUpload` previously called `stripDeviceSettings` only.
  `electron/sync-merge.ts` merges downloaded settings; it must also discard
  remote legacy key fields.

Mobile read/write/sync paths:

- `app.config.ts` copies legacy environment variables, including
  `EXPO_PUBLIC_*` variants, into Expo `extra`.
- `src/utils/config.ts` reads those `extra` values and provides the key
  defaults.
- `src/store/settings.ts` initializes and persists all six fields and exposes
  setters.
- `src/services/aiRecs.ts` reads the settings/config keys for provider
  requests and provider validation.
- `src/screens/SettingsScreen.tsx` reads the fields, exposes password inputs
  and Test buttons, and writes via the settings setters.
- `src/utils/config.ts` includes `settings` in `SYNCED_STORES`.
  `src/services/sync.ts` sends the settings envelope to `user_data`; its
  `stripForUpload` previously called `stripDeviceSettings` only.
  `src/utils/syncMerge.ts` merges downloaded settings; it must also discard
  remote legacy key fields.

The client protection is now implemented locally:

- Desktop [`src/lib/settingsPrivacy.ts`](./src/lib/settingsPrivacy.ts) defines
  the legacy credential and provider-preference exclusions.
  `src/stores/settings.ts` strips them during store hydration migration and
  persistence; `electron/cloud-payload.ts` and
  `electron/sync.ts` filter outgoing settings; `electron/sync-merge.ts`
  filters downloaded settings; `electron/persist.ts` scrubs legacy settings
  backup files; `electron/backup-transfer.ts` uses a settings allowlist that
  does not include credentials. `src/views/SettingsView.tsx` no longer offers
  provider credentials, provider selection, or client model/base-URL controls.
- Mobile `Gaan IOS/src/utils/settingsPrivacy.ts` defines the same exclusion.
  `src/store/settings.ts` strips during hydration
  and persistence; `src/utils/cloudPayload.ts` and
  `src/services/storage.ts` filter outgoing settings; `src/utils/syncMerge.ts`
  filters downloaded settings; `src/services/storage.ts` also scrubs the local
  settings backup; `src/utils/backupTransfer.ts` uses a settings allowlist.
  `src/screens/SettingsScreen.tsx` no longer offers provider credentials,
  provider selection, or client model/base-URL controls.
- Desktop `tests/merge.test.mjs` and Mobile
  `__tests__/settingsPrivacy.test.ts` cover sync sanitization while preserving
  unrelated settings. `tests/ai-pool-sql.test.mjs` covers the database scrub,
  repeat application, and legacy-client write trigger.

Both Home curators now construct only a compact request shape: up to 12
artist names with coarse affinity labels, no more than 8 genres, coarse time
period, and optional language preference. The current taste profile has no
trusted genre aggregation, so its genre list is empty. Raw history, liked
tracks, track IDs, hidden IDs, exact counts, playlist names, and account
identity are not included. Requests are not sent until authenticated Edge
Function clients exist.

**Rotation is required before using the pool.** Every provider key ever saved
in app Settings must be revoked and replaced at its provider. Database
scrubbing cannot remove copies from backups, and no existing client-saved key
may be reused or promoted into the pool. The migration and client changes must
ship together: migration `0008` removes only the six named fields from
`user_data.payload.state`, both clients exclude them from every settings sync
payload and clear them from local persisted state on next launch, and neither
Settings screen accepts provider keys.

The migration scrub must be idempotent and preserve every other payload and
setting. Its update predicate is limited to settings rows whose `payload.state`
is a JSON object and contains at least one named key; the update replaces only
that nested `state` value after applying JSONB key subtraction. Before running
the migration, take an approved encrypted backup/snapshot with tightly
restricted access. The backup itself may contain the legacy credentials and
must be protected and retained only under the organization's backup policy.

Count-only verification query for the operator to run; it returns row counts
per field and never selects or displays key values:

```sql
select
  count(*) filter (where coalesce(payload->'state', '{}'::jsonb) ? 'geminiApiKey') as gemini_rows,
  count(*) filter (where coalesce(payload->'state', '{}'::jsonb) ? 'groqApiKey') as groq_rows,
  count(*) filter (where coalesce(payload->'state', '{}'::jsonb) ? 'nvidiaApiKey') as nvidia_rows,
  count(*) filter (where coalesce(payload->'state', '{}'::jsonb) ? 'openrouterApiKey') as openrouter_rows,
  count(*) filter (where coalesce(payload->'state', '{}'::jsonb) ? 'cohereApiKey') as cohere_rows,
  count(*) filter (where coalesce(payload->'state', '{}'::jsonb) ? 'openaiApiKey') as openai_rows,
  count(*) filter (
    where coalesce(payload->'state', '{}'::jsonb)
      ?| array['geminiApiKey', 'groqApiKey', 'nvidiaApiKey', 'openrouterApiKey', 'cohereApiKey', 'openaiApiKey']
  ) as rows_with_any_legacy_key
from public.user_data
where store_name = 'settings';
```

The operator reports running this query against the test project after
migration 0008; the displayed counts were zero for all six fields and for
`rows_with_any_legacy_key`. No production count was reported, and historical
backups and local app copies are outside this query. Offline tests prove the
migration scrub preserves unrelated state and settings sync helpers exclude all
six fields. Both client persistence paths clear the legacy fields on launch;
Mobile also removes them from its local settings backup.

- Before the privacy changes, Desktop and Mobile Home curation built prompts
  from recent and liked tracks. The agreed personalization contract now allows
  a compact taste summary, but never those raw lists. Only when
  `settings.aiHomeRecs` is enabled, derive the summary locally and send a
  bounded set of up to 8 normalized genre labels and 12 artist affinities with
  coarse strength (`light`, `medium`, `strong`), plus the selected match
  language.
  Exclude raw track records, track IDs, timestamps, exact play/like counts,
  playlist names, user/account/device IDs, email, and other identifiers. Do not
  log or persist the summary or prompt. When the setting is off or AI is
  unavailable, keep recommendations local/deterministic.
  The owner chose to keep `aiHomeRecs` enabled by default, with disclosure
  before data is sent. The setting alone is not consent: block the first
  request until the user sees and acknowledges a clear notice that the compact
  summary is sent to GAAN's service and its configured AI provider. Declining
  must preserve the non-AI Home feed. Until that gate and the shared service
  exist, client AI requests remain unavailable.
- Neither repository has local Edge Function implementations for
  `tag-tracks`, `reco-labels`, or `smart-playlist`. Migration 0008
  now defines private `track_tags` and `tag_queue` schema support; no
  `play_events` table is assumed.
  Existing desktop/mobile AI work covers song/playlist recommendations, Smart
  Shuffle, and AI Home picks, not a database-backed tagging/label service.

### Supabase and playback boundary

The desktop schema defines profiles and per-user `user_data`; migrations
`0001`-`0007` add Rooms, display names, playback devices/sessions/commands,
lease fencing, ownership epochs, cleanup, and the local-only AI pool schema.
Mobile uses the same Supabase project configuration pattern and user session
but has no local migrations or Edge Function directory.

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
  -> provider receives allowlisted track metadata and, for opted-in Home
     curation, a compact locally derived taste summary
  -> validate strict response schema
  -> pool_report counters and adaptive limits
  -> structured response to client (never a credential)
```

Provider keys are shared application credentials: an operator configures them
once in the server-side pool; regular users never enter or receive a key.
Requests still have per-user limits and use the shared provider quotas.

The client sends a user session to the Edge Function for authentication and
per-user accounting. That identity is not included in the provider request.
Provider calls contain only allowlisted track metadata and the approved
compact profile when Home personalization is enabled. Do not retain prompts,
profile summaries, provider response bodies, decrypted keys, or access tokens
in logs or analytics. Only normalized error codes and aggregate usage/latency
counters may be stored.

Client recommendation code becomes a thin typed Edge Function client. Shared
Deno provider adapters live under `supabase/functions/_shared/`; the feature
functions are `tag-tracks`, `reco-labels`, and `smart-playlist`. Set
`verify_jwt` for client-facing functions and enforce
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
verification source/date, and enabled status. `ai_pool_add_provider()` rejects
models absent from this catalog. Updating it requires reviewed source
verification; a model name or provider response alone is not proof of free
usage.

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

- `admin_users`: retained as currently defined by migration 0008 if needed;
  SQL-only key management does not depend on it. RLS deny-all; no email or
  user-profile fields.
- `ai_user_usage`: per-user/per-day and per-minute atomic counters for the hard
  GAAN request cap. RLS deny-all. A narrow `reserve_ai_user_request()` wrapper
  derives the user from `auth.uid()`; it never accepts a user ID parameter.
- `ai_pool_config`: one private configuration row. The pool starts disabled;
  its initial 10/minute and 60/day user caps are configurable guardrails, not
  provider quotas. Do not enable the pool until reviewed provider catalog rows,
  Edge Functions, and operational limits are ready.
- `ai_quota_groups`: shared cooldown state for keys that use the same provider
  project/account endpoint.
- `track_tags` and `tag_queue`: versioned canonical track tags and idempotent
  bounded queue work. `tag_queue_claim()` can only be called by `service_role`,
  claims expired leases safely, and will not exceed the supplied token budget
  or a 20-item batch ceiling.
- `ai_pool_retention_cleanup()`: a guarded daily `pg_cron` job removes old
  per-user quota counters after 35 days and terminal queue rows after 90 days.
  If `pg_cron` is unavailable, the migration warns rather than silently
  claiming scheduled cleanup is active.

Add any required indexes and constraints in `0008`. Apply RLS and explicit
`USING (false)` / `WITH CHECK (false)` policies to all new tables, and revoke
table access from `public`, `anon`, and `authenticated`, including both
provider-default/catalog tables.

Migration 0008 also installs a `user_data` write trigger that strips the same
six legacy key fields from the `settings` store. It is defense in depth for old
clients; both supported clients still must filter uploads and remove local
copies. The migration intentionally seeds no provider endpoints, model IDs, or
rate estimates. Those catalog rows remain empty until their source, free-tier
eligibility, and verification date are reviewed against official provider docs.

## Key storage and status

The only key-management interface is the developer's privileged SQL Editor
session. Use `ai_pool_add_provider()` and `ai_pool_remove_provider()` with their
exact migration-defined signatures; do not insert API keys into `ai_providers`
or select Vault contents. The add function stores a secret in Vault and the
provider row stores only its Vault UUID. The existing migration checks
`auth.role()` for `service_role`; determine a supported SQL Editor invocation
before documenting commands. Do not bypass this guard or put provider keys in
app settings, client builds, Git, or CI.

`pool_pick()` is service-role-only and returns a decrypted secret to its
service-role caller; no client or user-facing response may receive it.
`ai_pool_add_provider()` does not validate a key with a provider. The provider
layer must record safe status and disable repeatedly failing keys on 401/403,
mark a model invalid on 404, and expose status without secrets. Do not seed or
migrate old app keys; rotate them at the provider before adding fresh values.

## Selection and adaptive limits

1. Authenticate and validate the feature request; atomically reserve the
   per-user daily/rate budget before doing provider work. Keep the GAAN-owned
   per-user cap separate from provider-reported limits.
2. Obtain an eligible candidate from `pool_pick()`: enabled, validated, not
   cooling down, under daily/minute quota, and approved free model. It returns
   the decrypted key only to the current Edge Function request. Reserve per-key
   capacity atomically to avoid concurrent overuse. Pass excluded provider IDs
   on bounded failover calls to avoid retrying a failed key.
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

## Pool-aware tagging and recommendation amendment

Recommendation tags are partial observations, not a complete feature vector.
Scoring must compare only tags known for both the seed and candidate; a missing
tag is unknown and must not count as a mismatch. Normalize overlap by the
number of usable seed tags, apply bounded confidence weights, and require a
minimum evidence floor before describing a result as tag-matched. When evidence
is too sparse, rank using deterministic non-AI signals instead of inflating a
partial score.

Add a durable `tag_queue` for bounded tagging work. Queue rows use a stable
idempotency key based on the canonical shared track reference and tag schema
version; never enqueue local track IDs or user listening history. Rows track
pending/leased/completed/deferred/failed state, attempt count, `available_at`,
lease expiry, estimated work budget, and a normalized error code. Enqueueing
must be idempotent, and expired leases must be reclaimable.

Drain the queue only from an authenticated feature request that has reserved
user and provider capacity. Before each batch, estimate token/call cost and
reserve within both budgets; stop before exceeding the smaller remaining
budget. Use a bounded batch and concurrency, release unused reservations,
charge observed usage, and defer work with a retry time when capacity is
unavailable. Apply bounded retries and a terminal failure state; do not create
an unmetered background drain or use key rotation to bypass provider limits.

AI degradation is a normal operating mode. If no provider is eligible, do not
call a provider; use already stored high-quality tags and deterministic
recommendation signals, leave unprocessed queue work deferred, and return a
degraded/unavailable status rather than fabricated tags or success-shaped
empty results. The response includes a stable status object:

```json
{
  "state": "ready | partial | degraded | unavailable",
  "requested": 0,
  "served": 0,
  "deferred": 0,
  "taggedCoverage": 0,
  "aiStatus": "available | rate_limited | unavailable | disabled",
  "retryAfterMs": null
}
```

The status object contains no provider credentials, raw provider errors,
prompts, user identifiers, or account-level quota details. `retryAfterMs` is
present only when a bounded retry delay is known.

Quality guardrails:

- Accept only canonical, non-local track references and allowlisted metadata.
- Validate model output against the tag vocabulary and strict response schema;
  discard unknown tags, duplicates, malformed values, and low-confidence
  claims. AI output never becomes a tag solely because it parsed as JSON.
- Keep provenance/schema version and bounded confidence for accepted tags.
- Deduplicate recommendations by canonical track identity and enforce minimum
  result count/quality before returning `ready`; otherwise return `partial` or
  `degraded` and use deterministic fallback.
- Test sparse/partial tags, duplicated queue submissions, exhausted budgets,
  expired leases, no eligible provider, malformed output, and preservation of
  non-AI results when AI is unavailable.

## Feature contracts and fallback behavior

- `tag-tracks`: accept bounded arrays of track metadata; validate every tag
  against an allowlisted vocabulary and enqueue idempotent work. Return tags
  already available plus the pool-aware status object; defer work cleanly when
  AI or budget is unavailable.
- `reco-labels`: return schema-validated labels; use existing deterministic
  template labels if every AI attempt fails.
- `smart-playlist`: accept bounded selected-track metadata (not playlist name,
  account identity, or listening history); return validated song metadata.
  Return an explicit `AI unavailable` error after the bounded retries.
- AI Home curation may send the bounded locally derived taste summary only
  when `settings.aiHomeRecs` is enabled. Never send raw recent/liked/history
  lists, track IDs, timestamps, exact counts, account identifiers, or playlist
  names. If no summary or provider is available, preserve the non-AI Home feed.
  Before the first request, require acknowledgement of the data-use disclosure;
  a default-on setting does not replace this gate.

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
  cannot read pool tables or invoke service-role pool functions.
- Tests must prove no key, prompt, raw history/list, track ID, user ID, or
  profile summary appears in logs or responses. Provider-request tests may
  include only the explicitly allowlisted compact summary when opted in.

## Rollback

1. Disable the pool in `ai_pool_config` and turn off client-facing Edge
   Function routes first. Existing playback and Auth features remain untouched.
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
| 1. Audit and security gate | This document, exact key audit, rotation notice, and client/migration scrub requirements. |
| 2. Database | Archived SQL Editor script `supabase/sql-editor-history/0008-ai-provider-pool.sql`, idempotent legacy-key scrub, tag queue/scoring support, SQL tests, and rollback-safe schema. |
| 3. Edge Functions | Shared Deno adapters/pool and the three feature functions; no `ai-admin`. |
| 4. Desktop | Edge-only recommendation client and privacy/settings controls; no admin UI. |
| 5. Verification | Offline tests, deploy/verification runbook, no live deploy or secret commands. |
| 6. Mobile | Port the desktop client service contract and privacy/settings controls; no admin UI; preserve playback sync. |

Client tests must cover Edge service requests, admin/non-admin visibility, form
validation, transient key clearing, and absence of key values in persisted state,
logs, cloud payloads, and responses. Mobile tests additionally cover touch
targets, accessibility labels, keyboard avoidance, and player/tab-bar overlap.

The operator-reported test migration/count result is not an independent
verification of production or of every deployed object. Provider docs,
production state, `pg_cron`, existing functions/tables, historical backups,
and live authorization remain unverified. Verify official provider docs before
adding starting rate estimates.
