# Account playback implementation progress

## Current boundary

Phase 1 audit and design completed, 2026-11-30. Phase 2 backend implementation
is complete locally and committed; the shared Supabase project has not changed.
The mobile project remains read-only and unchanged. Desktop integration, live
deployment and mobile handoff are still pending.

## Phases

| Phase | Status | Deliverable |
| --- | --- | --- |
| 1. Audit | Complete | Entire supabase folder read; desktop auth, IPC, lifecycle, audio, queue, player surfaces and Rooms traced; mobile auth/audio/Rooms/native config inspected read-only; DESIGN.md written. |
| 2. Backend | Complete locally | Additive migrations, authoritative sessions/leases/commands, payload validation, device/session authorization, presence and scheduled cleanup. Shared deployment is pending. |
| 3. Desktop | Pending | Portable sync core, main transport/typed IPC, fenced renderer audio and command routing, device picker/settings/status. |
| 4. Verification | Pending | Backend/core/audio tests, authenticated second-device simulator, type-check/build/full regression suite and actual deployment test results. |
| 5. Mobile handoff | Pending | MOBILE_HANDOFF.md and MOBILE_PROMPT.md describing the implemented contract and exact mobile work. |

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
- No database migration has been applied; no live two-device/audio verification
  has taken place. Do not mark those checks complete from local SQL tests alone.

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
- Core implementation has no React/Electron/DOM dependencies; native adapters
  reuse mobile's existing modules/gaan-audio rather than introducing a new engine.
- An old mobile build that never contacts the coordinator cannot obey new account
  ownership; document this rollout limit. Strict account leases stop on network
  loss; guest offline/local playback remains available.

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

## Exact next steps

1. Implement Phase 3: portable sync core, main Supabase transport, typed IPC,
   renderer ownership/lease fencing and command routing, then device picker,
   player status and account settings controls.
2. Add core/audio tests and an authenticated second-device simulator. Do not
   call local PGlite verification a live deployment result.
3. Run type-check, full test suite and build; preserve the eight baseline test
   failures unless a directly introduced regression changes them.
4. Deploy migrations 0006 and 0007 to a real Supabase project, verify both Cron
   jobs, then run the authenticated two-device/audio checklist.
5. Write MOBILE_HANDOFF.md and MOBILE_PROMPT.md only after desktop contract and
   implementation names are final.

## Resume rule

Continue from this file and DESIGN.md. Inspect git status first and preserve
unrelated changes. Commit each completed phase. If context runs low, stop at a
tested phase boundary, replace Exact next steps with the precise remaining work,
and ask the user to say "continue from PROGRESS.md". Never represent pending
desktop integration, deployment or handoff as complete.
