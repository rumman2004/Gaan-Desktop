# Shared Supabase backend

Desktop and mobile use **one** Supabase project and no additional server:

| Item | Value |
| --- | --- |
| Project ref | `hbzwisaftgjkcnnknhou` |
| Project URL | `https://hbzwisaftgjkcnnknhou.supabase.co` |
| Clients | Electron desktop and Expo/React Native mobile |
| Server-side boundary | Supabase Auth, PostgREST, PostgreSQL RPCs, Realtime Broadcast, and pg_cron |
| Edge Functions | No functions are present in the checked-in source or called by either app; live deployment inventory is not independently verified |

## What lives where

- **Auth:** Supabase Auth email/password and Google OAuth PKCE. Username accounts
  use the synthetic `<username>@users.gaan.local` email. Both apps persist and
  refresh the normal Supabase session; neither app contains a service-role key.
- **Tables:** `profiles` and `user_data` are the account/profile and cloud-sync
  tables. `display_names`, `rooms`, and `room_members` support names and
  Listen-Together Rooms. Playback uses `playback_devices`,
  `playback_sessions`, `playback_commands`, `playback_revoked_sessions`, and
  `playback_retired_instances`. AI-pool tables are defined only in the archived
  SQL Editor script for 0008 (`admin_users`, `ai_pool_config`,
  `provider_defaults`, `provider_free_models`, `ai_quota_groups`,
  `ai_providers`, `ai_user_usage`, `track_tags`, and `tag_queue`); that change
  is not reported deployed here.
- **RPCs:** Client calls use `playback_request` for device registration,
  heartbeat, state, transfer, commands, leases, acknowledgements, and
  disconnect. Rooms use `room_create`, `room_join`, `room_leave`, `room_ping`,
  `room_update`, `room_set_host_only`, `room_make_host`, and `room_remove`.
  `playback_topic_ok` and `room_topic_ok` are Realtime authorization
  predicates, not client data APIs. Direct playback-table access is denied by
  RLS.
- **Realtime:** Cloud sync subscribes to Postgres Changes on `public.user_data`
  (`filter: user_id=eq.<userId>`, added to `supabase_realtime` via migration
  `0012-user-data-realtime.sql`) and uses the private Broadcast topic
  `gaan-sync:<userId>` (`sync_ping` events, gated by `"user sync receives own ping"`
  and `"user sync sends own ping"` on `realtime.messages`). Rooms use the
  private `room:<roomId>` topic authorized through `room_topic_ok`.
  Playback sync objects were removed in migration `0011-remove-playback-sync.sql`.
- **Cron:** Migration 0007 defines `gaan-playback-presence` every five seconds
  (`public.playback_cleanup()`) and `gaan-playback-retention` daily at 03:00
  (`public.playback_retention_cleanup()`). These jobs require `pg_cron`.
  Migration 0008 also contains an AI-pool retention job, but 0008 is not
  reported as deployed to the shared project.
- **Edge Functions:** There is no `supabase/functions/` deployment. Do not add
  a second API/server for mobile; add reviewed SQL/RPC or an explicitly
  approved Supabase Edge Function only if the backend contract changes.

## Environment contract

Both apps use exactly these Supabase variable names:

| Variable | Used by | Meaning |
| --- | --- | --- |
| `GAAN_SUPABASE_URL` | Desktop and mobile | Must be `https://hbzwisaftgjkcnnknhou.supabase.co` |
| `GAAN_SUPABASE_KEY` | Desktop and mobile | Public publishable/anon key only; never `sb_secret_*` or `service_role` |

The desktop build reads `.env` and embeds these values in the Electron bundle.
Expo reads the same names in `app.config.ts` and places them in the public app
config. Missing values, a different URL, a secret key, or a key that fails the
expected project's Auth endpoint check stops startup with an explicit error.
There are no `EXPO_PUBLIC_SUPABASE_*` aliases.

The contract checker additionally needs a dedicated non-production test account:

```text
BACKEND_CHECK_EMAIL=backend-check@example.invalid
BACKEND_CHECK_PASSWORD=<dedicated-test-password>
```

Do not commit these values. The checker prints only `PASS`/`FAIL` lines and
never prints an access token, refresh token, password, or SDK error payload.

Run it from either project:

```powershell
npm run check:backend
```

## Migration state and source of truth

The following state is based on the reported SQL-Editor deployment, not a live
CLI inspection. The hosted migration-history table is expected to be empty.

| SQL Editor source / CLI migration | Shared project status |
| --- | --- |
| Original base schema (`supabase/schema.sql`) | Required base schema; reported as already present |
| Archived SQL-Editor 0001 (`0001-username-charset.sql`) | Reported applied before playback |
| Archived SQL-Editor 0002 (`0002-rooms.sql`) | Reported applied before playback |
| Archived SQL-Editor 0003 (`0003-display-names.sql`) | Reported applied before playback |
| Archived SQL-Editor 0004 (`0004-room-queue-and-away.sql`) | Reported applied before playback |
| Archived SQL-Editor 0005 (`0005-advisor-fixes.sql`) | Reported applied before playback |
| Archived SQL-Editor 0006 (`0006-playback-devices.sql`) | Reported applied to the shared project |
| Archived SQL-Editor 0007 (`0007-playback-cleanup.sql`) | Reported applied to the shared project; verify both Cron jobs |
| Archived SQL-Editor 0008 (`0008-ai-provider-pool.sql`) | Applied only to a test project in prior work; not reported deployed here |
| Archived SQL-Editor 0009 (`0009-playback-device-flags.sql`) | Local source only; deployment not reported |
| `supabase/migrations/` CLI history | Intentionally empty of SQL until the reviewed first `supabase db pull`; future CLI migrations belong here |

Do not infer deployment from a local SQL test. Verify the live schema and Cron
jobs in the Supabase dashboard before enabling a new client contract.

### Baseline commands (not run here)

Run these from this repository only after reviewing the SQL Editor archive and
the empty CLI migration directory. These commands do not run `db push` or apply
application DDL/data migrations:

```powershell
npx supabase link --project-ref hbzwisaftgjkcnnknhou
npx supabase db pull
```

`supabase link` writes local CLI link metadata. With an empty remote migration
history, `db pull` creates a baseline migration from the current schema and
inserts a row in the hosted
`supabase_migrations.schema_migrations` table. It does **not** apply schema
changes or edit application rows, but it does change remote migration-history
metadata. There is no `db pull --dry-run` mode. If absolutely no live database
mutation is acceptable, do not run `db pull`; `supabase link` alone only writes
local CLI link metadata. Review the pulled baseline and keep future reviewed
changes in `supabase/migrations/`; do not run `supabase db push` until the
baseline and migration history have been verified.

## Troubleshooting: “connection failed”

1. Confirm the app has `GAAN_SUPABASE_URL` and `GAAN_SUPABASE_KEY`, with the URL
   exactly matching the project above. Restart after changing `.env`.
2. Run `npm run check:backend` with the dedicated test account. It separates
   Auth, RPC shape, and private Realtime authorization failures without leaking
   credentials.
3. Check Auth provider settings and that the account is not disabled or waiting
   for email confirmation. Then verify `0006` is present and the Realtime
   policy calls `playback_topic_ok`.
4. In Supabase, verify `pg_cron` and the two 0007 jobs. Cron affects expiry and
   cleanup, but it is not required for the initial Auth/RPC/channel check.

Mobile diagnostics use these reason/error codes:

| Code | Meaning / next check |
| --- | --- |
| `PLAYBACK_CONNECTION_FAILED` | Realtime subscribe timeout, channel error, closed channel, or unreachable network; check URL/key, network, and private-channel policy. |
| `PLAYBACK_AUTH_REQUIRED` | No current signed-in Supabase session; sign in again. |
| `PLAYBACK_SESSION_EXPIRED` | Access/refresh session is expired or rejected; sign in again and check Auth settings. |
| `PLAYBACK_SETUP_REQUIRED` | `playback_request` is missing from the deployed schema; verify migration 0006. |
| `PLAYBACK_RPC_FAILED` | PostgREST/RPC rejected the call; inspect the RPC status in the dashboard, not the client token. |
| `PLAYBACK_INVALID_RESPONSE` | Server response does not match the shared contract; compare the deployed RPC with 0006/0009. |
| `PLAYBACK_SESSION_CHANGED` | The local account changed while a request was in flight; restart the playback coordinator. |
| `PLAYBACK_DEVICE_REVOKED` / `PLAYBACK_INSTANCE_REPLACED` | This playback registration was revoked or superseded; authenticate/register again. |
| `PLAYBACK_DEVICE_REQUIRED` | Playback has not registered a device yet; restart the coordinator after Auth is ready. |
| `PLAYBACK_LEASE_BLOCKED` / `PLAYBACK_LEASE_EXPIRED` | Another device owns playback or the local lease timed out; heartbeat and resync before retrying. |
| `PLAYBACK_DEVICE_OFFLINE` / `PLAYBACK_TRANSFER_TIMEOUT` | Transfer target is stale/offline or did not acknowledge in time; verify presence and retry. |

The diagnostic reason labels (`rpc_error`, `invalid_rpc_response`,
`realtime_subscribe_timeout`, `realtime_channel_error`,
`realtime_channel_timed_out`, `realtime_channel_closed`, and
`transport_invalidated`) identify the failing layer; they are safe summaries,
not credentials or server payloads.
