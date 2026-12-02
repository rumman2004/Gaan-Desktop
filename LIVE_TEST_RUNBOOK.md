# Playback live verification runbook

**Status: NOT RUN.** Offline verification only, 2026-12-01. No live Supabase
requests or Electron sessions were started during this phase. The user reports
that pg_cron is enabled and migrations 0006 and 0007 were run in SQL Editor;
deployment and scheduled execution have not been independently verified.

## Safety, prerequisites and evidence

Run live commands only after explicit authorization. Use dedicated test accounts
with no valuable playback state. The full suite changes queues, ownership,
volume, registrations and playback revocations. Do not run it while testing the
same account in Electron: it deliberately removes other playback registrations.
Account A needs multiple independently authenticated sessions; account B is a
different user for isolation checks. The full runner verifies their user/session
IDs. No service-role key, database password, hardcoded account or new auth flow
is required. Never commit passwords, JWTs, refresh tokens, environment files,
auth stores or logs containing them.

Credentials come only from the launching process environment. The runner does
not read `.env` automatically or accept secrets as CLI arguments. Its errors
redact credential values. Prefer loading a private environment file outside the
repository into the current PowerShell process; do not put secrets in shell
history or captured terminal commands. A missing-variable/configuration error
exits 2 before creating a client or making network requests. Scenario/cleanup
failure exits 1; success exits 0. A failure stops dependent scenarios, which are
NOT RUN, not implicitly passed.

Record commit SHA, UTC start/end, Supabase project reference (no keys), OS/app
version, scenario, observed result, receipt ID/seq/ownerEpoch and sanitized
evidence. Preserve a failing result even after a later rerun passes.

## Exact environment variables and commands

### Original smoke interface

Required: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `PLAYBACK_TEST_ACCESS_TOKEN`.
The access token is a current account-A Supabase user JWT. Both simulated
devices intentionally use this same session. There is no refresh in this mode.

```powershell
npm run playback:simulate -- --check-config
npm run playback:simulate
```

The original command remains available. It verifies RPC claim, stop_ack,
transfer/lease, compact command delivery through `get` and acknowledgement.
It disconnects its registrations afterward, so the supplied session is not
playback-revoked just by cleanup. Its synthetic track metadata never enters an
audio engine. This mode alone is insufficient for live acceptance.

### Full live backend/Realtime suite

| Environment variable | Exact meaning |
| --- | --- |
| `SUPABASE_URL` | Project API origin, normally HTTPS. HTTP is accepted only for localhost/127.0.0.1 local Supabase. |
| `SUPABASE_ANON_KEY` | Project anon/publishable key. Never the service-role key. |
| `PLAYBACK_TEST_EMAIL` | Account A's Auth email; for username auth use `<username>@users.gaan.local`. |
| `PLAYBACK_TEST_PASSWORD` | Account A password. The runner signs in independently twice, then again when testing recovery. |
| `PLAYBACK_TEST_OTHER_EMAIL` | Account B's Auth email, belonging to a different user. |
| `PLAYBACK_TEST_OTHER_PASSWORD` | Account B password. |
| `PLAYBACK_TEST_TRACKS_JSON` | JSON array of 4-100 distinct, playable catalogue Track objects; choose tracks longer than 30 seconds. Every entry has `id` (11-character catalogue ID), `title`, `artist`, `duration` (seconds), `thumb` (HTTPS or empty). Optional catalogue metadata only; no local paths/resolved media URLs. Use real authorized test tracks, not the legacy smoke IDs. |
| `PLAYBACK_TEST_EXPIRED_ACCESS_TOKEN` | Genuinely expired signed Supabase user JWT for a third account-A session; do not manufacture an unsigned JWT or edit its expiry. |
| `PLAYBACK_TEST_EXPIRED_REFRESH_TOKEN` | Still-valid paired refresh token for that expired session. Supply a fresh pair for a rerun after rotation/revocation. |

To prepare the expired pair later: authenticate a third dedicated account-A
session, retain its tokens privately, stop its auto-refreshing client, and wait
past that JWT's actual `exp`. Keep its Supabase Auth session valid. Do not change
shared project JWT lifetimes merely to shorten this test. The preflight checks
the expiry; the live API checks signature/expiry. A stale/reused refresh token
must cause failure. The runner does not sign out this externally supplied Auth
session, but removes its playback registration; its refresh token is consumed
and rotated by restoration.

```powershell
npm run playback:simulate -- --full --check-config
npm run playback:simulate -- --full
```

`--check-config` performs no network I/O, even with complete credentials. Do not
run the second command until authorized. The full suite verifies:

- Private Realtime `state`, pending receipt and applied receipt delivery, using
  explicit subscription readiness and receipt IDs. A delivery timeout fails.
- Account B cannot spoof A's device identity, remove/transfer to it, read its
  private table data or join its private channel. Channel denial must include an
  explicit authorization error; a timeout is not a passing denial test.
- Single owner, old-owner fencing, stop acknowledgement and simultaneous claims.
  Both claims must commit with distinct seq/ownerEpoch; the largest seq wins.
  This means server serialization order, not a fixed device or client clock.
- Transfer with identical full queue, track and a paused 25-second position.
- All 18 command types with state/queue assertions, real Realtime delivery and
  simulated target acknowledgements; stale edits, duplicate request IDs and
  invalid volume are also checked.
- Offline target rejection; Cron-generated unowned/paused broadcast **before**
  an RPC can opportunistically expire ownership; presence after 22 seconds and
  subsequent takeover. The cron test allows 25 seconds for its expiry event.
- An injected HTTP outage with 1/2-second exponential retries, socket closure,
  resubscription and missed-state resync. This tests the harness recovery path;
  Electron's own backoff must also be observed manually.
- Invalid and genuinely expired token HTTP 401 rejection, recovery with a valid
  credential, restoration via the expired session's valid refresh token, and
  explicit refresh while the active session/Realtime subscription stays live.
- `remove`, same-session sibling revocation, transport-topic rotation, and
  `remove_others`, including the known Auth limitation below.
- Process-style restart: same device UUID and stored session, new instance UUID,
  old instance rejected, retained queue and paused/unowned state. Actual audio
  and Electron persistence still require the manual restart test.

The full runner has no audio engine. Its acknowledgements assert reconciliation
of SQL state/queue, not audible success. Durable requests are paced to stay below
30 per device per 10 seconds. Heartbeats run every four seconds and active leases
are renewed during normal scenarios. Cleanup removes its own playback
registrations, closes its sockets and locally signs out sessions it created;
cleanup errors are reported as failures. Auth-session tombstones may remain
until Auth discards those sessions and retention runs.

### Live Electron plus script command verification

Required: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `PLAYBACK_TEST_EMAIL`,
`PLAYBACK_TEST_PASSWORD`, `PLAYBACK_TEST_TRACKS_JSON`, and
`PLAYBACK_TEST_DESKTOP_DEVICE_ID` (the online Electron installation's playback
UUID, not profile.deviceId or instanceId). No account-B or expired-token variables
are required in this mode.

Build the app with `GAAN_SUPABASE_URL`/`GAAN_SUPABASE_KEY` set to the same public
project values. The offline build made in Phase 4 deliberately embeds
`https://GAAN-test.invalid`; rebuild before live testing. Supply no auth tokens
in build definitions. Use the app's existing sign-in flow in an isolated QA
profile. To find the playback UUID without reading auth stores, query as an
administrator in SQL Editor for account A:

```sql
select device_id, instance_id, name, device_type, online, last_seen
from public.playback_devices
where user_id = '<account-A-user-UUID>'::uuid
  and revoked_at is null
order by last_seen desc;
```

```powershell
npm run build
$env:GAAN_GUI_PROFILE = 'D:\Gaan-QA\player-1'
$env:GAAN_ALLOW_MULTI = '1'
.\node_modules\.bin\electron.cmd .\scripts\gui-launcher.cjs
```

Sign in to A, explicitly start a real catalogue track on the desktop, then in a
second terminal with its environment loaded:

```powershell
npm run playback:simulate -- --desktop --check-config
npm run playback:simulate -- --desktop
```

The script waits for real Electron `applied` receipts. It never impersonates or
acknowledges for the desktop. Observe actual audio/queue/UI for each command;
record a fail if the UI acknowledges but audio is wrong. The command suite ends
paused on success. On failure, pause the app explicitly. The script removes only
its own registration. Never run `--full` concurrently with this mode.

## Deployment and Cron verification

Existing schema plus 0001 -> 0002 -> 0003 -> 0004 -> 0005 -> 0006 -> 0007.
Enable pg_cron before 0007. Do not replay the base schema over an existing
project just to install playback. Both new migrations are additive to existing
Auth, backup and Rooms contracts. Old mobile remains functional, but cannot obey
single-owner playback until it implements the coordinator.

```sql
select jobid, jobname, schedule, active, command
from cron.job
where jobname in ('gaan-playback-presence', 'gaan-playback-retention')
order by jobname;

select j.jobname, d.status, d.return_message, d.start_time, d.end_time
from cron.job j
left join lateral (
  select status, return_message, start_time, end_time
  from cron.job_run_details
  where jobid = j.jobid
  order by runid desc limit 3
) d on true
where j.jobname in ('gaan-playback-presence', 'gaan-playback-retention')
order by j.jobname, d.start_time desc;
```

Expect active `gaan-playback-presence`: `5 seconds`,
`select public.playback_cleanup()`; active `gaan-playback-retention`:
`0 3 * * *`, `select public.playback_retention_cleanup()`. Confirm successful
executions, not just definitions. Daily scheduling uses the configured cron
timezone; no history before its first run means execution is still unverified.
0007 only skips existing job names; rerunning it does not repair inactive or
incorrect jobs.

Rollback: stop/roll back coordinator clients first. Retain additive data when
possible. For 0007, unschedule those exact two jobs, wait for running work to
finish, then drop its two no-argument cleanup functions; leave pg_cron/other
jobs untouched. For 0006, roll back 0007 first, export playback data, then remove
its exact Realtime policy, playback functions and five tables in dependency
order using a reviewed transaction and RESTRICT. Do not use broad CASCADE or
touch Auth/Rooms/base data. Retention deletions need backups to recover.

## Manual Electron scenarios

Use two isolated QA installations/computers or one Electron player and the
script. Do not delete an existing user's profile or kill unrelated processes.
The existing `scripts/gui-launcher.cjs` redirects userData, sessionData, downloads
and music into `GAAN_GUI_PROFILE`; use that launcher as shown above, with a
dedicated absolute QA directory. **Setting GAAN_GUI_PROFILE and running ordinary
npm start alone does not isolate userData.** Multiple local instances additionally
require `GAAN_ALLOW_MULTI=1`. Set these per process and use distinct directories.
Keep all real-user windows outside this experiment.

1. **Claim/transfer and simultaneous play:** start A1 audibly, claim on A2,
   then transfer while playing at a known position. A1 must become a silent
   remote; no two-deck tail/retry/crossfade may continue. A2 starts the same track
   and queue near interpolated position only after stop_ack or old lease expiry.
   Repeat near-simultaneous play; correlate both seq/ownerEpoch values with the
   server winner. Repeat with minimize/tray and sleep/wake. Do not infer silence
   from `playing=false` alone.
2. **Slow audio stop during takeover:** instrument or use a test adapter that
   delays the old owner's confirmed pause/mute for longer than one event-loop
   turn but less than 1,500 ms. Start transfer while it is audible; verify the
   new owner remains blocked and silent, and that no `stop_ack` is sent until
   both old decks confirm paused/muted. Once confirmed, exactly one owner may
   obtain a lease and play. Repeat with a stop that never confirms: after 1,500
   ms the old side must report `PLAYBACK_AUDIO_TIMEOUT`, send no `stop_ack`,
   stay unleased/fenced, and the new side must remain blocked until the server's
   existing old-lease deadline. Record both actual audio outputs, not just UI
   playing state.
3. **Every remote control:** use `--desktop` and record audio plus UI for play,
   pause, resume, next, previous (over/under three seconds), seek, volume
   set/up/down, mute, shuffle, repeat (all/one/off), play_track, play_queue,
   queue_add/move/remove/clear. Verify volume targets the active player, not the
   remote computer's system volume; verify upcoming queue indexes and repeat
   behavior at end of track. Try a local-only track and expect TRACK_UNAVAILABLE
   on another installation, with no path leaked.
4. **Heartbeat expiry and hard drop:** while A1 plays, terminate only that QA
   process or disconnect its network. Keep A2 online. Do not send a clean
   disconnect. Wait >20 seconds (allow a five-second sweep plus network latency).
   A1 becomes offline; ownership becomes null and session paused. Audio must
   stop before the conservative 12-second lease deadline if the process is
   alive but disconnected. A2 may explicitly take over; there must be no overlap.
   Test RPC/Realtime loss separately, then both; use app-scoped controls where
   possible rather than changing a shared machine's network.
5. **Reconnect/backoff/resync:** observe Electron retry/status at approximately
   1, 2, 4, 8, 16, 30 seconds plus up to 20% jitter; periodic five-second
   heartbeats can interleave, so record actual timing rather than assuming
   timers are serialized. Change state on A2 during A1's outage. Restore A1;
   verify fresh state/queue/topic, no duplicate commands or automatic ownership
   steal, correct progress, and explicit user action before any new audio claim.
6. **JWT expiry/refresh mid-session:** keep the real app playing beyond the
   existing JWT's lifetime without changing shared Auth settings. Observe token
   refresh by event/time only, never by logging tokens; Realtime and subsequent
   commands must work with the same session_id. With a deliberately invalid
   refresh token in a disposable QA session, verify safe silence and an explicit
   reauthentication error. Sign in again and resync; never replay a stale claim.
7. **Remove/remove_others:** use separate Auth sessions on A1/A2. Remove A2, then
   test remove_others. Its playback RPCs and re-registration must fail, the
   surviving client discovers the rotated topic, and B remains unaffected.
   **Known limitation:** these RPCs revoke playback registrations/tombstones,
   not Supabase Auth sessions. Auth getUser/refresh may still succeed. An old
   mobile build or other Auth-backed features are not remotely logged out.
   Do not label this as global Auth logout. Fix/approve this limitation before
   accepting a product requirement to log out all other devices.
8. **Restart with existing session, no unexpected audio:** explicitly play on
   A1, close/terminate just A1, then relaunch the same QA profile without signing
   out or clearing data. Also test restarting a remote A2 while A1 stays active.
   Stored authentication and installation UUID survive; instance UUID changes.
   Startup must not emit audio, restore `playing` into a live deck, or steal
   ownership. Queue/remote metadata may restore; user must explicitly play or
   transfer. Repeat after crash, sleep and a delayed source-resolution promise.
8. **Regression:** exercise existing sign-in/refresh, backups, guest/local
   playback, downloads, menus/media keys, PiP, shuffle/AutoPlay and Rooms. Legacy
   mobile sign-in, backup and Rooms must work against the migrated project.
   Joining/leaving Rooms during handover must not eject the new active device.

## Quick device switch acceptance (live, NOT RUN)

The player bar's dedicated devices icon is directly before volume, after the
queue/Rooms controls. The Rooms people icon retains its original behavior.
At narrow widths the device button uses an overflow position; its "Connect to
a device" entry opens the same picker. Test both wide and minimum-size windows,
keyboard opening, focus ring, Escape/close/outside dismissal and focus return.

1. Sign in to the same account on desktop and a compatible phone. Open the
   picker: this installation is first, then active/other online devices. Verify
   real device names/type icons and active highlight/Playing indicator. The
   button's dot means another online device; accent means the active player is
   elsewhere. A local active player keeps the default button color.
2. While desktop audio plays, choose the phone. The row shows Connecting until
   the matching transfer receipt is applied (not just pending). Verify the same
   track/full queue/projected position, old desktop silence and phone audio.
   Desktop now shows Playing on <phone>. Choose this computer and verify the
   reverse handover, including background/locked-phone audio and media controls.
3. Open/close another signed-in compatible app while leaving the picker open.
   It must appear/disappear through existing state/heartbeat reconciliation.
   Wait >20 seconds without heartbeats: stale/offline rows cannot be selected.
   Repeat with the active owner: its remote row, Playing on label, button accent
   and active highlight must disappear despite a still-cached owner ID. An
   offline This device row stays visible but disabled and without a highlight.
   A device dropping between pointer focus and selection must show an explicit
   error; a failed RPC leaves the authoritative previous state unchanged.
4. Let a third installation take ownership while the picker is open. Highlight,
   Playing on label and accent state must follow the authoritative new owner,
   not a prior successful selection. A pending superseded transfer must not
   show success. Verify queue and volume controls now target that owner.
5. Test a target that never acknowledges: after 20 seconds show an inline
   timeout, preserve server-driven state and allow another attempt. A late
   receipt must not rewrite that attempt as success. Test TRACK_UNAVAILABLE,
   disconnect/error/retry and empty-device/help states. Never roll server
   ownership back optimistically when timeout leaves the actual result unknown.

The optional picker volume slider was not added; the existing main volume
slider continues through the shared intent router to the active device.

## Pass/fail record (all live rows currently NOT RUN)

Use PASS, FAIL, BLOCKED or NOT RUN; keep method and observation separate.

| Scenario | Method | Result | Evidence / expected observation |
| --- | --- | --- | --- |
| Cron definitions and recent executions | SQL Editor | NOT RUN | Both active; successful runs |
| Single active player and simultaneous claims | full script + two live players | NOT RUN | Larger committed seq/epoch wins; audible stop |
| Transfer same track/queue/position | full script + live players | NOT RUN | Queue exact; interpolated position; no overlap |
| Picker desktop -> phone -> desktop | desktop/phone + receipt observation | NOT RUN | Connecting then applied; same queue/position; old audio silent |
| Picker live appearance/disappearance and offline exclusion | live apps + stale heartbeat | NOT RUN | No manual refresh; no stale selectable row |
| Picker third-device takeover highlight | three live apps | NOT RUN | New authoritative active highlight, label, volume target |
| Picker keyboard, narrow overflow, error/retry/timeout | desktop + dropped target | NOT RUN | Accessible dismissal; no overlap or fake success |
| play / pause / resume | desktop + script | NOT RUN | Applied receipt and actual sound state |
| next / previous / seek | desktop + script | NOT RUN | Correct track/progress, previous threshold |
| volume / volume_up / volume_down / mute | desktop + script | NOT RUN | Active device audio and UI agree |
| shuffle / repeat | desktop + script | NOT RUN | Queue/order/mode and natural end behavior |
| play_track / play_queue | desktop + script | NOT RUN | Actual supplied catalogue tracks |
| queue_add / queue_move / queue_remove / queue_clear | desktop + script | NOT RUN | Exact expected queue, stale edits rejected |
| Realtime delivery, duplicates and account-B isolation | full script | NOT RUN | Matching receipts; explicit unauthorized join denial |
| Offline target / pending command failure | script + dropped Electron target | NOT RUN | Explicit error; no false applied receipt |
| >20s heartbeat expiry and takeover | full script + dropped live player | NOT RUN | Cron event without triggering read; silence |
| Backoff and missed-event resync | full script + Electron outage | NOT RUN | Correct retries/resync without auto-claim |
| Invalid/expired tokens and refresh restoration | full script | NOT RUN | 401 then authorized recovery |
| Natural token expiry mid-session | live Electron + script | NOT RUN | Refresh/realtime continuity; fail closed on failure |
| remove / remove_others playback revocation | full script + Electron | NOT RUN | Revoked playback stays fenced after Auth refresh |
| Global Auth logout of other devices | live Auth + app | BLOCKED | Known unsupported semantics; not a PASS |
| Existing-session restart; no unexpected sound | full script + actual Electron restart | NOT RUN | Same installation/new instance; silent startup |
| Legacy desktop/mobile and Rooms regressions | live apps | NOT RUN | Existing flows continue working |

## Offline evidence and exact baseline comparison

2026-12-01 baseline: typecheck PASS; build PASS using an unroutable test project;
focused playback/Rooms/advisor/simulator run 77/77 PASS; full `npm test`
838 tests, 830 PASS, eight FAIL. On 2026-12-02 after the stop-barrier change:
typecheck PASS; build PASS; focused playback/Rooms run 74/74 PASS; full `npm test`
852 tests, 844 PASS, eight FAIL with the same failure-name set below. No lint
script/config exists. Build emits
existing Vite/module/chunk/intro-resource warnings; they are not reported as a
clean warning-free build. No live command above was run.

Detached temporary worktrees at **493a528** (before accepted Phase 3) and
**d672cd2** (before playback changes) each ran:

```powershell
node scripts\with-test-temp.mjs node --test --test-reporter=tap tests\intro.test.mjs tests\ipc-fuzz.test.mjs tests\settings-view.test.mjs
```

Each historical run: 28 tests, 20 PASS, eight FAIL, exit 1. Both used the same
local installed dependencies via a temporary node_modules junction, not a fresh
historical dependency install. Both worktrees and junctions were removed.
The current full-suite failure-name set matches both historical sets exactly:

| Exact test name | Current | 493a528 | d672cd2 |
| --- | --- | --- | --- |
| its markup: the tile with the light's canvas and the mark, then the wordmark letter by letter in reading order | FAIL | FAIL | FAIL |
| the mark draws itself in white light: no colour in the light show or the mark | FAIL | FAIL | FAIL |
| the light show keeps the brand kit's own clock and tracks | FAIL | FAIL | FAIL |
| the shell and the mark never move by a transform animation, which Chromium draws pixelated while it runs | FAIL | FAIL | FAIL |
| it ends only when it has played and the app is ready; then the logo lands on the app's own | FAIL | FAIL | FAIL |
| every IPC handler survives the hostile-input matrix without non-Error throws | FAIL | FAIL | FAIL |
| Settings opens on Account, with every category in the rail and you at the top of it | FAIL | FAIL | FAIL |
| a choice, a switch row and a picker each change their setting | FAIL | FAIL | FAIL |

Observed error categories also agree: intro markup/palette/animation/landing
assertions, missing `state` function, IPC abbreviation stack overflow, settings
category assertion and undefined click target. These unrelated failures were
preserved; the full suite is not described as passing.
