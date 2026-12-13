# Account playback implementation progress

## Current boundary

For account playback, Phases 1-5 below record the historical implementation
and verification state. The user reports enabling pg_cron and running
migrations 0006 then 0007 in SQL Editor; this has not been independently
verified. No live backend requests or Electron sessions were run. The AI pool
work documented later has since modified both client worktrees and removed
tracked Mobile Gradle caches from the index. The operator later reports
applying migration 0008 to a test Supabase project and receiving zero legacy-key
counts; no production migration or deployment is reported.

## Phases

| Phase | Status | Deliverable |
| --- | --- | --- |
| 1. Audit | Complete | Entire supabase folder read; desktop auth, IPC, lifecycle, audio, queue, player surfaces and Rooms traced; mobile auth/audio/Rooms/native config inspected read-only; DESIGN.md written. |
| 2. Backend | Complete locally; deployment user-reported | Additive migrations, authoritative sessions/leases/commands, payload validation, device/session authorization, presence and scheduled cleanup. User reports 0006/0007 installed; live/Cron execution unverified. |
| 3. Desktop | Complete locally | Portable sync core, main transport/typed IPC, fenced renderer audio and command routing, device picker/settings/status and reconnect handling. |
| 4. Verification | Offline complete and committed (4a065e8); live deferred | Extended environment-only live runner, offline regressions, exact historical baseline comparison and LIVE_TEST_RUNBOOK.md. No live test marked passed. |
| 5. Mobile handoff | Provisional deliverable complete | MOBILE_HANDOFF.md, MOBILE_PROMPT.md and mobile-handoff source bundle; contract remains provisional until the live runbook passes. |

## Baseline evidence

- Initial desktop branch: main; initial desktop working tree: clean.
- Mobile: D:\Rumman Ahmed\Projects\depolyed\Gaan IOS; initial working tree: clean;
  no mobile files modified.
- npm run typecheck: passed before edits.
- npm test: 818 tests, 810 passed, 8 failed before edits (about 50 seconds).
- Existing failures: tests/intro.test.mjs at test declarations 129, 149, 170,
  253 and 289; tests/ipc-fuzz.test.mjs:154 (test abbreviation helper overflows
  on hostile input); tests/settings-view.test.mjs:137 (outdated category labels)
  and :176 (undefined click target).
- No desktop lint script or ESLint configuration exists. Do not invent a passing
  lint result.
- At the initial audit no database migration had been applied. As of 2026-12-01
  the user reports 0006/0007 applied; no independent deployment/Cron or live
  two-device/audio verification has taken place. Local SQL tests do not prove it.

## Decisions to preserve

- Reuse the existing main-process Supabase client and Auth; SQL RPC authority plus
  private Realtime Broadcast. No new server, auth flow or client service-role key.
- Add separate coordinator and pg_cron scheduling migrations after 0005.
- Server row lock, monotonically increasing seq/ownership epoch, durable UUID
  command receipts, actual owner acknowledgements, renewable fenced audio lease.
- Transfer waits for previous-owner silence acknowledgement or previous lease
  expiry; retain that blocker across simultaneous/newer claims.
- Stable installation UUID independent of the existing profile.deviceId, which
  is cleared by logout. Main-only storage; PiP does not become a device.
- Rotate private channel epoch on revocation; cached Realtime policies alone do
  not immediately remove an already connected listener.
- Preserve personal queues up to 5,000 tracks; use paginated HTTP queue reads and
  compact broadcasts. Do not apply the Rooms 100-track limit to personal queues.
- Preserve local metadata without uploading filesystem paths or stream URLs;
  reject attempts to transfer unavailable local audio explicitly.
- Keep Rooms' existing API and multi-account semantics. Account handover must
  detach old local room state without room_leave removing the new active player.
- Playback receipts are acknowledgement-only: `commandId`, routing metadata,
  `ownerEpoch`, resulting `seq`, status, nullable error and timestamps. Commands
  reconcile authoritative server state and paged queues; renderers never replay
  command input from a receipt. One shared TypeScript type is imported by both
  Electron processes; receipt validation rejects an embedded `payload`.
- Core implementation has no React/Electron/DOM dependencies; native adapters
  reuse mobile's existing modules/gaan-audio rather than introducing a new engine.
- An old mobile build that never contacts the coordinator cannot obey new account
  ownership; document this rollout limit. Strict account leases stop on network
  loss; guest offline/local playback remains available.
- Known limitation: remove/remove_others revoke playback registrations and
  tombstone distinct Auth sessions for playback only. They do not invalidate
  Supabase Auth sessions or globally log out legacy mobile/account features.

## Phase 2 evidence

- Added [supabase/sql-editor-history/0006-playback-devices.sql](supabase/sql-editor-history/0006-playback-devices.sql)
  with RLS-isolated devices, sessions, durable command receipts, session and
  instance tombstones, validated snapshots, server reducers, leases, handover
  blockers and private Realtime authorization.
- Added [supabase/sql-editor-history/0007-playback-cleanup.sql](supabase/sql-editor-history/0007-playback-cleanup.sql)
  with the 5-second presence/lease sweep, command timeout, daily retention and
  an observable pg_cron warning when Cron is unavailable.
- Added [tests/playback-sql.test.mjs](tests/playback-sql.test.mjs). It covers
  installation/RLS, same-account claims and lease handover, idempotence, every
  command reducer, queue paging/conflicts, local-track fencing, session
  binding, Realtime authorization, heartbeat recovery, expiry and retention.
- Focused SQL regressions passed: 26 tests across playback, Rooms and advisor
  migrations. The desktop baseline remains 810/818 passed with the same eight
  pre-existing failures listed above.
- Updated [DESIGN.md](DESIGN.md), [SUPABASE_SETUP.md](SUPABASE_SETUP.md), and
  [supabase/schema.sql](supabase/schema.sql) to document the actual contract.

## Phase 3 evidence

- Added `electron/playback.ts`, typed trusted IPC, and one shared portable
  contract under `src/services/playbackSync/`. Command broadcasts carry compact
  receipts only; state and queue pages are reconciled before acknowledgement.
- Added renderer owner/lease fencing, stale-response checks, paginated queue
  hydration, reconnect status/backoff, restart silence, room-update isolation,
  local-track origin handling, playback device picker/status, rename and
  sign-out-other-device controls.
- Updated the SQL receipt serializer, DESIGN.md, acknowledgement/Realtime SQL
  assertions, IPC test harnesses, and added focused sync and delayed-audio-gate
  tests. Added `npm run playback:simulate`, an authenticated two-device script
  that reads credentials from environment variables and never prints them.
- `npm run typecheck`, `npm run build`, and 16 focused playback/Rooms regressions
  passed. Full `npm test`: 828 tests, 820 passed, and the same eight baseline
  failures listed above (five intro, one IPC fuzz abbreviation helper, two
  settings-view tests). The new playback test harnesses and IPC safety tests pass.
- A lint script/configuration does not exist. The live simulator was not run:
  migrations are undeployed and no authorized test credentials were supplied.

## Phase 4 offline evidence (2026-12-01)

- Extended `scripts/playback-second-device.mjs`: existing token smoke command
  preserved; `--full` covers private Realtime, account-B isolation, owner races,
  all 18 commands, paging/idempotence/stale edits, offline target, Cron expiry,
  backoff/resync, token rejection/restoration/refresh, revocation and server-side
  restart state. `--desktop` waits for actual Electron acknowledgements;
  `--check-config` and missing-variable exits never access the network.
- Credentials are environment-only and redacted from diagnostics. Full mode
  uses two independently authenticated sessions for A plus a distinct account B
  and a genuinely expired A-session JWT with a valid refresh token. Real audio,
  native lifecycle and natural token expiry remain manual live requirements.
- Added nine simulator regression tests and one production-PGlite integration
  test running the runner's assertions for all 18 commands. No dependency or
  application playback contract changes were needed.
- `npm run typecheck`: PASS. `npm run build`: PASS with a deliberately unroutable
  project URL/key in build environment. Existing Vite/resource/chunk warnings
  remain. No Electron app was started and no real backend was accessed.
- Focused playback/Rooms/advisor/simulator command: 77 tests, 77 PASS.
- Full `npm test`: 838 tests, 830 PASS, eight FAIL; same eight failure names as
  the historical runs below. No lint script/config exists.
- Detached worktrees at **493a528** and **d672cd2** each ran the three affected
  test files: 28 tests, 20 PASS, eight FAIL, exit 1. Compared by exact test name,
  all eight match the current full suite (five intro, IPC fuzz abbreviation
  overflow, two settings-view tests). Same installed dependencies were shared
  via temporary junctions; historical dependency installation was not rerun.
  Temporary worktrees/junctions were removed; main work remained intact.
- `LIVE_TEST_RUNBOOK.md` records the exact eight-name comparison, environment
  variables, future live commands, Cron checks/rollback, manual audio/restart/
  token-expiry checks and a NOT RUN/BLOCKED result table. Global Auth logout is
  explicitly BLOCKED by current semantics, not passed as playback revocation.

## Phase 5 provisional handoff evidence (2026-12-01)

- Added `MOBILE_HANDOFF.md` with the implemented SQL/RPC/event contract, exact
  payload-free PlaybackCommandReceipt, state machine/Mermaid diagram, migration/
  Cron/rollback details, portable-vs-platform mapping, native Android/iOS work,
  complete lifecycle/auth/UI/audio requirements and a mobile acceptance checklist.
- Added self-contained `MOBILE_PROMPT.md` with the same phased/no-stubs rules,
  existing mobile integration points, native fencing/stop barriers, offline-first
  validation and the explicit prohibition on live backend work without new user
  authorization. Both documents begin with the exact requested PROVISIONAL banner.
- Created `mobile-handoff/src/services/playbackSync/` containing byte-identical
  copies of types.ts, math.ts, validation.ts, intent.ts and service.ts. Extracted
  the Track dependency into `mobile-handoff/src/types.ts`; merge it into mobile's
  existing type module rather than overwriting unrelated mobile types.
- Verified all five SHA-256 copy comparisons, matching Track property/type shape,
  exact documented receipt declarations, local Markdown links and banners.
  Standalone strict TypeScript compilation of the bundle passed. Focused offline
  simulator/core rerun: 12/12 passed; no new application behavior was changed.
- Documented that the copied service registers type desktop unless the mobile
  transport normalizes it to mobile; native UUID/clock compatibility and real
  native silence/completion barriers must be implemented in the mobile port.
- Desktop lease silence currently relies on renderer timers/audio gating; no
  independent main-process native watchdog is implemented. Suspended-renderer
  silence remains a live acceptance requirement. Mobile must implement native
  ownership deadlines for background/suspended-JS audio, not copy that limitation.
- Corrected the live Electron QA instructions to use the existing gui-launcher:
  GAAN_GUI_PROFILE alone with ordinary npm start does not isolate userData.
- No mobile files were changed, no live backend calls were made, no live Electron
  session was started, and no secret/test account was created or committed.

## Exact next steps

1. When test accounts exist and live work is explicitly authorized, follow
   LIVE_TEST_RUNBOOK.md to verify reported deployment/Cron and all live scenarios.
   Current instruction: do NOT run anything against the live backend.
2. Resolve/agree the playback-only remove/remove_others limitation before claiming
   global Auth logout; retain the provisional banner until live acceptance passes.
3. Give MOBILE_HANDOFF.md, MOBILE_PROMPT.md, LIVE_TEST_RUNBOOK.md and the physical
   mobile-handoff source bundle to the mobile implementer. This desktop task does
   not authorize mobile repository edits or claim mobile integration is complete.

## Quick device switch feature (offline verification; live NOT RUN)

- Added distinct player-bar device icon/picker/row/type icon; the Rooms people
  button remains separate. Device button sits directly left of volume, accent
  indicates a remote owner and dot marks other online devices. `Playing on …`
  appears beside track metadata while remote. Narrow widths swap to overflow and
  wrap tool controls without overlap.
- Shared `connectDevices.ts` selection controller and `useConnectDevices.ts`
  React hook consume current playback state and `PlaybackSyncService.onReceipt`;
  desktop UI never calls Supabase/transport. Existing `transfer` RPC and
  PlaybackCommandReceipt are sufficient; no backend contract/schema changes.
  Added only a client-side receipt observer for terminal status.
- Picker provides This device first, live online/stale filtering, active/Playing
  indicator, two help disclosures, empty/disconnected/retry states, Escape,
  outside-click and close behavior. Applied transfer receipt required for
  Connected; failures/timeouts remain inline; no optimistic ownership rollback.
  Newer epoch/owner clears a stale successful selection.
- Copied `connectDevices.ts` and `useConnectDevices.ts` into the handoff folder;
  updated both mobile documents and bundle readme with bottom-sheet/mini-player
  requirements and shared logic port guidance. Runbook adds live phone/back
  transfer, live appearance/disappearance/offline filter and third takeover cases.
- Added quick-switch regressions for order/active status, online/stale filtering,
  live updates/freshness expiry, matching/early applied receipts, RPC failure,
  timeout/late receipt, third-owner takeover, empty UI and click-to-transfer.
  Browser-tested a local in-memory fixture at 480/800/1000/1160/1280/1440 CSS px:
  no overlaps/page horizontal overflow, correct volume placement, overflow icon
  and popover within viewport. This is not live backend/device verification.
- Earlier check, before the final offline-owner correction: focused playback/
  Rooms/advisor/simulator **84/84 PASS**; typecheck/build PASS in guest-only mode;
  full `npm test` **845 tests, 837 pass, 8 fail**. Final results are below.
- Mobile repository remains unchanged. No live backend calls, no live Electron
  launch or account data operations occurred.

## AI key privacy and provider-pool Phase 2 (2026-12-03)

- Added the exact legacy key field audit and count-only `user_data.payload.state`
  verification query to `AI_POOL_DESIGN.md`. The required response is to rotate
  every key previously saved in either app; no legacy key is to be seeded into
  the new pool. `AI_POOL_RUNBOOK.md` documents the backup-before-scrub step,
  rotation notice, and no-live-backend boundary.
- Desktop and Mobile settings uploads, cloud merges, local persistence,
  settings backups, and Settings UI were updated to exclude/delete the six
  fields. Store persistence versions were bumped so the local cleanup migration
  runs for existing installs. Build/env key injection was removed. Focused
  client tests prove settings uploads omit the fields and preserve unrelated
  values.
- Added `supabase/sql-editor-history/0008-ai-provider-pool.sql`. It idempotently
  scrubs only the six named fields from settings state, installs a write trigger
  against old clients, creates private catalog/Vault references, admin and
  per-user quota support, weighted provider selection, and canonical track-tag
  and budget-aware leased queue tables/functions. Pool starts disabled; no
  provider endpoint, model, or quota estimate is seeded pending official-source
  verification. Playback SQL/contracts were not changed.
- Added `tests/ai-pool-sql.test.mjs` using PGlite for scrub preservation and
  re-application, legacy-write filtering, RLS/grants, quota reservations,
  Vault-only provider credentials, reviewed catalog enforcement, pool picks,
  queue idempotence, token budgets, and lease reclaim.
- Verified the Mobile `HEAD` and index contain no Android `.gradle` cache
  paths; the local cache remains ignored by `.gitignore`.
  The Mobile repository still has no remote; no remote or push was added.
- The operator reports applying 0008 to a test Supabase project; the subsequent
  count-only query returned zero for every field. The agent did not connect to
  or independently verify that project. No production migration/deployment,
  provider-key operation, or commit was performed. Provider docs/catalog
  verification, Edge Functions, client-to-Edge routing, and production
  verification remain before the pool can be enabled.
- Final offline checks: Desktop and Mobile `npm run typecheck` passed; Mobile
  privacy Jest tests passed 2/2; Mobile lint exited 0 with 82 existing warnings
  and no errors. Focused Desktop merge/security regressions passed 27/27 and
  the AI pool SQL suite passed 5/5. Final full Desktop `npm test` completed
  865 tests: 859 passed, 6 failed in the existing Intro markup/animation tests
  (5) and IPC hostile-input test (1). One additional timer-scheduling test
  failed in an earlier run but passed on rerun. There is no Desktop lint
  script/configuration.

### Final quick-switch verification (2026-12-01 UTC)

- Removed the desktop filter's exception that retained an offline remote owner.
  Remote rows now require `online === true` and `lastSeenMs > serverNow - 20000`,
  including the authoritative owner. Active status additionally requires that
  fresh online row to match both authoritative device and instance IDs. The local
  row remains first when offline but is disabled, says Offline and is not active.
  This prevents cached ownership from showing a false Playing on <device> label,
  remote button accent or stale active picker highlight while presence is offline
  or expired. Server ownership and the backend contract are unchanged.
- Added three focused regressions: offline/expired remote and local owners cannot
  be active or selected; the real useConnectDevices hook clears owner state on
  presence updates and timer expiry; rendered PlayerBar plus the open picker
  remove Playing on Pixel 8, remote accent, online dot and active/aria-current
  highlights when that owner goes offline. The UI test verifies the online state
  first, so absence assertions cannot pass merely because the UI never rendered.

| Check on the final application tree | Passed | Failed | Result |
| --- | --- | --- | --- |
| `npm run typecheck` | n/a | 0 | PASS, exit 0 |
| `npm run build` | n/a | 0 | PASS, exit 0; unroutable test Supabase configuration |
| Playback and Rooms (`tests/playback*.test.mjs tests/room*.test.mjs`) | 70 | 0 | PASS |
| Connect controller/list, hook and components (`tests/connect-devices.test.mjs`) | 10 | 0 | PASS (7 controller/list, 1 hook, 2 component tests) |
| Standalone strict TypeScript check of the portable mobile bundle | n/a | 0 | PASS, exit 0 |
| Final full `npm test` (848 tests) | 840 | 8 | Expected baseline failure, exit 1; no skipped/cancelled tests |

- Compared all eight full-suite failure names case-sensitively with the exact
  historical baseline table in LIVE_TEST_RUNBOOK.md: identical sets, with no
  additional or missing names. Exact current failures:
  - its markup: the tile with the light's canvas and the mark, then the wordmark letter by letter in reading order
  - the mark draws itself in white light: no colour in the light show or the mark
  - the light show keeps the brand kit's own clock and tracks
  - the shell and the mark never move by a transform animation, which Chromium draws pixelated while it runs
  - it ends only when it has played and the app is ready; then the logo lands on the app's own
  - every IPC handler survives the hostile-input matrix without non-Error throws
  - Settings opens on Account, with every category in the rail and you at the top of it
  - a choice, a switch row and a picker each change their setting
- Preserve the first run's result: 848 total, 839 pass, 9 fail. Its extra failure
  was the unchanged real-timer test `nothing goes idle while a button is held;
  the release starts the wait over` in tests/fullscreen-idle.test.mjs. That file
  passed 6/6 in isolation; an unmodified full-suite rerun then produced the final
  840/8 result above. No fullscreen/idle source or tests were changed.
- Both MOBILE_HANDOFF.md and MOBILE_PROMPT.md retain the exact PROVISIONAL banner
  as their first line. All seven bundled files (types, math, validation, intent,
  service, connectDevices and useConnectDevices) match desktop byte-for-byte by
  SHA-256; the hook, controller interfaces and playback types are present.
- `git status --short`, `git diff --stat`, untracked-file enumeration and
  `git diff --check` inspected. Scope is PlayerBar, the four picker components,
  connect-device logic (including receipt observers in renderer/service), their
  tests, the three requested documents, mobile-handoff and this progress log.
  **Additional literal path flagged:** src/index.css contains only the matching
  player-bar responsiveness and picker/button/row styles (84 added lines); it is
  included because the quick-switch UI depends on them. No other paths changed.
- Existing build warnings remain; no lint script/config exists. All live tests
  remain NOT RUN, provisional status is unchanged, and the mobile project was
  not edited. No live backend request or Electron app was started in this pass.

## Resume rule

Continue from this file and DESIGN.md. Inspect git status first and preserve
unrelated changes. Commit each completed phase. If context runs low, stop at a
tested phase boundary, replace Exact next steps with the precise remaining work,
and ask the user to say "continue from PROGRESS.md". Never represent pending
desktop integration, deployment or handoff as complete.

## AI Provider Pool work (2026-12-03)

### Current boundary

Phase 1 audit/design is committed as `7f60fcf`. Migration 0008, its offline
PGlite tests, and Desktop/Mobile legacy-key privacy changes now exist in the
worktrees. The operator reports applying 0008 to a test Supabase project and
receiving zero counts for all six legacy-key fields. This was not independently
verified; no production migration or deployment is reported. The AI pool stays
disabled and no provider catalog rows are seeded.

### Phase status

| Phase | Status | Deliverable |
| --- | --- | --- |
| 1. Audit | Complete | `AI_POOL_DESIGN.md`; desktop and mobile client/backend surface audit. |
| 2. Database | Implemented locally; test application operator-reported | Additive 0008, legacy-key scrub/trigger, private pool schema and SQL tests. |
| 3. Edge Functions | Not started | Provider adapters, adaptive reporting and feature functions. |
| 4. Desktop | Phase 0 privacy implemented locally; shared-pool client not started | Sync/persistence exclusions, removal of provider credentials and selector/model settings, disabled direct AI requests, compact Home profile, and deterministic fallbacks. |
| 5. Verification | Partial offline only | PGlite and client privacy tests recorded; no live verification. |
| 6. Mobile | Phase 0 privacy implemented locally; shared-pool client not started | Sync/persistence exclusions, removal of provider credentials and selector/model settings, disabled direct AI requests, compact Home profile, and deterministic fallbacks. |

### Current evidence and blockers

- Desktop migration 0008 defines `ai_providers`, quota, Vault-reference, tag
  and queue support. It seeds no provider endpoints, models, or rate values.
- Both clients filter legacy keys and obsolete provider preferences from local
  persistence, cloud uploads/merges, and settings backups. Settings no longer
  exposes provider credentials, selection, or model/base-URL controls.
- Direct provider requests are removed. AI requests now return unavailable
  until the authenticated shared-pool Edge Function client is implemented.
  Local iTunes/YouTube Music Radio and artist-variety queue fallbacks remain.
- Home curator input is compact (at most 12 artist affinities, up to 8 genres,
  coarse strengths/time, optional language); current genre summaries are empty.
  Raw history, likes, track IDs, hidden IDs, exact counts, and identity are not
  sent. A test covers this shape and both clients' no-provider behavior.
- `RECS_DESIGN.md` does not yet exist. Current recommendation behavior is
  implemented under Desktop `src/lib/recs/` and Mobile
  `Gaan IOS/src/services/recs/`; the dedicated design document is scheduled
  before Phase 2 coding.
- The selected Mobile branch `wip/native-fencing` is pushed to the private
  `rumman2004/Gaan-Rebuild` repository and matches its remote. No `.gradle`
  cache paths are tracked.
- The PO-token key was hardcoded in versioned Desktop and Mobile source and is
  sent to YouTube's `att/get` and `GenerateIT` endpoints. The owner reports
  rotating it and testing a supported restriction; this was not independently
  verified. The current source now reads `GAAN_YOUTUBE_API_KEY` from build
  configuration. The value remains extractable from packaged clients, so the
  restriction is required; no key value was recorded or used. See
  `AI_POOL_RUNBOOK.md`.
- Official provider model/free-tier and rate-limit verification remains
  outstanding. No live backend access was made by the agent.

### Exact next steps

1. The owner chose to keep `aiHomeRecs` enabled by default, with a clear
   disclosure before any taste data is sent. The UI/service gate is not yet
   implemented; add it before connecting the shared AI service.
2. Set `GAAN_YOUTUBE_API_KEY` as the Desktop repository secret and local/Mobile
   build environment; do not put its value in source or chat. If the restriction
   does not work for YouTube's internal endpoints, pause or move PO-token
   requests behind a controlled service.
3. Finish the pool-aware recommendation design and its missing `RECS_DESIGN.md`
   before starting Phase 2 implementation. Edge Functions and pool client are
   still not started.

### Phase 0 follow-up (2026-12-03)

- Desktop commits: `fc69e06` (client privacy), `342e158` (0008 and SQL tests),
  `ec6dc4f` (pool docs). Desktop remains local on `main`.
- Mobile commit `048dd86` is included in the pushed private repository; the
  current local branch is `wip/native-fencing` at `4facb2e`.
- Latest Desktop validation: `npm run typecheck` passed; `npm test` ran 867
  tests (861 passed, 6 failed). The six failures are the existing five Intro
  tests and one IPC hostile-input test; the obsolete provider-controls Settings
  test was updated and now passes. Focused Settings/security tests passed 20/20.
- Latest Mobile validation: `npm run typecheck` passed; focused Jest tests
  passed 6/6; `npm run lint` passed with 82 warnings and 0 errors (same
  82-warning baseline). Desktop has no lint script/config.
- No production build was run. Desktop release builds now require the
  `GAAN_YOUTUBE_API_KEY` Actions secret; Mobile builds need the same variable in
  the Expo build environment. The value was not provided to or read by the
  agent.
- No live backend calls, migrations, or Edge Function deployments were
  performed. The owner reports rotating/restricting/testing the PO-token key;
  the replacement value was not provided to or used by the agent.
- `aiHomeRecs` still defaults to `true`; the owner chose to keep it enabled
  with clear disclosure before sending data. The disclosure gate has not yet
  been implemented. No AI service request can be sent in this build.

### Playback sync removal (2026-12-13)

- Removed multi-device playback sync across Desktop (`electron/playback.ts`, `src/services/playbackSync/`, `src/stores/playback.ts`, `src/lib/playback-audio-gate.ts`, device picker components, Settings playback devices section, `playback:*` IPC channels, and sync tests/scripts/handoff docs).
- Rewired audio & player controls (`src/lib/audio.ts`, `src/components/PlayerBar.tsx`) to play locally on each device with zero ownership gating or `playback_*` RPC/channel calls, while keeping Rooms, `user_data` sync, output device selection, audio focus/unplug pause, and media keys intact.
- Added per-device recommendation play-outcome logging (`classifyPlayOutcome`, `emitPlayOutcome`, `createClientEventId`) in `src/lib/playEvents.ts` and `src/lib/audio.ts` (`completed` >= 80%, `skipped_early` < 30s, ignored < 5s, idempotent by `clientEventId`).
- Added offline verification in `tests/local-playback-no-sync.test.mjs`.

### Playback fixes and publication checks (2026-12-04)

- Fixed action-specific playback queue response validation and compatibility
  with idle devices returning a null active flag. Migration 0009 prepares the
  server-side boolean correction; it has not been applied to the live project.
- Serialized control application and acknowledgement, reconciled superseded
  states, bounded heartbeat requests and retries, and restored offline device
  registration without automatically taking playback ownership.
- Kept the local audio clock authoritative during routine sync, preserved
  explicit remote seeks, interpolated remote progress, and applied volume
  changes immediately while coalescing queued server writes. Portable playback
  core and type copies match the desktop sources.
- Verified the PO-token configuration using `GAAN_YOUTUBE_API_KEY` from the
  build environment. Publication uses that tested configuration; the owner's
  hardcoded local edit is retained only as an uncommitted working-tree change.
  Both GitHub workflows have the required secret names configured and are
  already active.
- Manual installer workflow runs without a tag produce artifacts only; version
  tag runs retain release publication. No new release tag has been created.
- Validation: `npm run build` and release-mode `node scripts/build-main.mjs`
  passed. All 87 tests selected for changed areas passed. Final `npm test`:
  877/883 passed, with five Intro failures and one IPC hostile-input failure.
  The same six failures reproduced in an isolated checkout of `ec6dc4f`;
  those unrelated files were not changed.
- Live signed-in desktop/mobile audio and UI were not manually verified.
  Provider-backed AI recommendations remain unavailable; local/free fallbacks
  continue, and no provider credentials are shipped in client settings.

### Profile pictures, SQL migrations & cross-platform parity (2026-12-13)

- Added additive migration [supabase/migrations/0010-profile-avatars.sql](supabase/migrations/0010-profile-avatars.sql) (`profiles.avatar_path`, `avatar_updated_at`, `profiles_avatar_path_format`, public `avatars` bucket with owner-only write policies, `set_my_avatar`/`clear_my_avatar` `SECURITY DEFINER` RPCs, `room_state(uuid)` avatar fields, and `avatar_to_rooms` trigger) and transactional teardown migration [supabase/migrations/0011-remove-playback-sync.sql](supabase/migrations/0011-remove-playback-sync.sql) (unscheduling `gaan-playback-*` cron jobs, dropping `"playback devices receive own state"`, all 27 `playback_*` functions with `RESTRICT`, and all 5 `playback_*` tables with `RESTRICT`), while keeping `0006`/`0007`/`0009` in `supabase/archive/`. Neither migration is applied to the live project yet.
- Added Desktop avatar crop/512x512 WebP compression (`src/lib/avatar.ts`, `src/lib/avatarImage.ts`, `src/components/AvatarCropModal.tsx`), Settings > Account photo upload/drag-and-drop/removal (`src/views/SettingsView.tsx`), main/IPC upload/remove handlers (`electron/supabase.ts`, `electron/main.ts`, `electron/preload.ts`), TopBar avatar button (`src/components/TopBar.tsx`), and Rooms member avatars (`src/lib/roomSync.ts`, `src/components/RoomPanel.tsx`).
- Added parity/backend/live-verification documentation in `PARITY.md`, `BACKEND_CHANGES.md` (identical across Desktop and Mobile), and `LIVE_VERIFICATION_RUNBOOK.md`.
