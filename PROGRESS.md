# Account playback implementation progress

## Current boundary

Phase 1 audit and design complete, 2026-11-30. No implementation code or shared
database has been changed. The mobile project is read-only and was clean at the
start of the audit. Phase 2 is next.

## Phases

| Phase | Status | Deliverable |
| --- | --- | --- |
| 1. Audit | Complete | Entire supabase folder read; desktop auth, IPC, lifecycle, audio, queue, player surfaces and Rooms traced; mobile auth/audio/Rooms/native config inspected read-only; DESIGN.md written. |
| 2. Backend | Pending | Additive migrations, authoritative sessions/leases/commands, payload validation, device/session authorization, presence and scheduled cleanup. |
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

## Exact next steps

1. Implement supabase/migrations/0006-playback-devices.sql following DESIGN.md:
   tables, helpers, authenticated playback_request dispatcher, server state/queue
   reducers, ownership/lease fencing, registration/heartbeat/revocation/acks.
2. Implement supabase/migrations/0007-playback-cleanup.sql for Supabase Cron, with
   explicit installation instructions and observable scheduling failure.
3. Add tests/playback-sql.test.mjs using installed PGlite and the same auth/
   realtime adapter approach as tests/rooms-sql.test.mjs. Test production SQL,
   grants/RLS, other-account denial, refresh-session binding, stale/revoked
   instances, concurrent claim ordering, lease blockers, idempotence, every
   command, queue revision/index conflicts and scheduled expiry/retention logic.
4. Update SUPABASE_SETUP.md and schema.sql's migration index. Run focused SQL
   tests and existing Rooms/advisor SQL regressions. Update this file and commit
   Phase 2 with the required co-author trailer.
5. Implement Phase 3 only after the backend contract passes its tests; keep
   DESIGN.md aligned with actual names, payloads and numeric limits.

## Resume rule

Continue from this file and DESIGN.md. Inspect git status first and preserve
unrelated changes. Commit each completed phase. If context runs low, stop at a
tested phase boundary, replace Exact next steps with the precise remaining work,
and ask the user to say "continue from PROGRESS.md". Never represent pending
desktop integration, deployment or handoff as complete.
