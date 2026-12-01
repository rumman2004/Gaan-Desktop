# Account playback implementation progress

## Current boundary

Phase 1 audit and design completed, 2026-11-30. Phase 2 backend implementation
is complete locally and committed. Phase 3 desktop integration is implemented
locally and committed (accepted d586dcb). The user reports enabling pg_cron and
running migrations 0006 then 0007 in SQL Editor; this has not been independently
verified. Phase 4 offline verification is complete, 2026-12-01; live verification
is explicitly deferred because test accounts are not available. No live backend
requests or Electron sessions were run. The mobile project remains read-only and
unchanged. Phase 5 provisional handoff is complete locally, including the source
bundle and self-contained mobile prompt; the contract remains provisional until
the live runbook passes.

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

- Added [supabase/migrations/0006-playback-devices.sql](supabase/migrations/0006-playback-devices.sql)
  with RLS-isolated devices, sessions, durable command receipts, session and
  instance tombstones, validated snapshots, server reducers, leases, handover
  blockers and private Realtime authorization.
- Added [supabase/migrations/0007-playback-cleanup.sql](supabase/migrations/0007-playback-cleanup.sql)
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

## Resume rule

Continue from this file and DESIGN.md. Inspect git status first and preserve
unrelated changes. Commit each completed phase. If context runs low, stop at a
tested phase boundary, replace Exact next steps with the precise remaining work,
and ask the user to say "continue from PROGRESS.md". Never represent pending
desktop integration, deployment or handoff as complete.
