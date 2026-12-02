# Account playback devices

## Status and audit

Phase 1 completed on 2026-11-30. This document specifies the implementation; it
does not mean that a migration has been deployed or that live playback is verified.
See [PROGRESS.md](PROGRESS.md) for implementation and verification status.

The entire existing backend is [supabase/schema.sql](supabase/schema.sql) and
migrations 0001 through 0005 in [supabase/migrations](supabase/migrations).
There is no application server, ORM, Edge Function, socket server, device registry,
or account playback coordinator. SQL migrations are run through the Supabase SQL
Editor. Existing tables are profiles, user_data, display_names, rooms and
room_members. The Rooms functions use SECURITY DEFINER, explicit execute grants,
private Realtime broadcasts and realtime.messages policies. Room queues are capped
at 100 entries; the personal desktop queue supports thousands. These limits must
not be conflated.

Desktop integration points audited:

| Area | Existing implementation and implications |
| --- | --- |
| Auth | [electron/supabase.ts](electron/supabase.ts): one supabase-js client in main; synthetic-email password auth and Google PKCE; automatic refresh; sealed session storage. authenticatedUserId requires the live session and matching profile. Tokens must remain outside the renderer. |
| Account isolation | [electron/data-transition.ts](electron/data-transition.ts), [electron/persist.ts](electron/persist.ts), [electron/sync.ts](electron/sync.ts): account-scoped player archives, serialized transitions and protected renderer stores. The current profile deviceId is lost on logout, so it is unsuitable as the stable installation identity. The player is intentionally absent from SYNCED_STORES. |
| Audio | [src/lib/audio.ts](src/lib/audio.ts): two renderer Audio elements, async source resolution and retries, crossfade/Automix, Web Audio EQ, normalization, output selection, media keys, sleep timer and listening telemetry. Every play path, including repeats, standby decks and async retries, needs the ownership gate. Ordinary pause ramps for 150 ms; ownership loss must silence both decks immediately. |
| Queue | [src/stores/player.ts](src/stores/player.ts): Zustand actions, duplicate tracks, reversible shuffle, repeat, queue history and AutoPlay tail. Public actions and direct state writes both exist. Remote hydration must not trigger history, AutoPlay, a second command, or local audio. |
| Entrypoints | [src/App.tsx](src/App.tsx), [src/lib/menuCommands.ts](src/lib/menuCommands.ts), [src/pip/pipSync.ts](src/pip/pipSync.ts): keyboard, native menus, taskbar/tray, miniplayer and media controls reach the same player store. PiP is a remote surface, not a second player/device. |
| Rooms | [electron/rooms.ts](electron/rooms.ts), [src/lib/rooms.ts](src/lib/rooms.ts), [src/lib/roomSync.ts](src/lib/roomSync.ts), [src/stores/room.ts](src/stores/room.ts): separate multi-account listening feature, private broadcasts, clock samples, queue stash/restore, local-only stops. Keep its RPCs and semantics compatible. |
| Electron | [electron/main.ts](electron/main.ts), [electron/preload.ts](electron/preload.ts): single-instance lock, trusted-sender IPC, backgroundThrottling already false, renderer crash reload, powerMonitor resume, bounded quit drain. Windows close-to-tray pauses; macOS hides and continues. Preserve these choices. |
| UI | [src/components/PlayerBar.tsx](src/components/PlayerBar.tsx), [src/components/Controls.tsx](src/components/Controls.tsx), [src/components/RightRail.tsx](src/components/RightRail.tsx), [src/views/SettingsView.tsx](src/views/SettingsView.tsx): existing Tailwind/theme tokens, dialogs, menus, toasts and settings rows. Reuse them. |
| Tests | Node test runner, esbuild harnesses, JSDOM, and PGlite already installed. There is no desktop lint script/config. Use existing tools rather than adding a second test framework. |

The mobile project was inspected read-only: package.json, app.config.ts,
src/services/auth.ts, rooms.ts, audioBridge.ts and the audio service/native event
integration. It already shares Supabase password/PKCE auth and has a custom
modules/gaan-audio native engine with Android foreground playback service and iOS
AVAudioSession/Now Playing support. Reuse that engine in the later mobile port;
do not replace it with another audio package or auth client.

## Transport

Use the existing Supabase Auth + PostgreSQL RPC + private Realtime Broadcast stack.
RPCs are the durable authority; broadcasts notify clients to reconcile. Realtime
delivery is not an acknowledgement and is not guaranteed replay. Heartbeat reads
repair missed notifications. No Redis, Socket.IO, second backend, service-role key
in clients, or second authentication flow is needed.

Only database functions broadcast playback events. Clients have no broadcast write
policy. Topics are account-specific and include a random transport epoch:
`playback:<user-id>:<transport-epoch>`. Rotate the epoch when removing devices, so
a revoked socket with cached Realtime authorization receives no future state.
Other devices discover the replacement topic through authenticated heartbeats.

References checked during the audit:

- [Realtime authorization](https://supabase.com/docs/guides/realtime/authorization): private channels, token refresh, and authorization caching. Do not alter ownership/RLS settings on Supabase's realtime.messages table.
- [Auth sessions](https://supabase.com/docs/guides/auth/sessions): session_id JWT claim, refresh, and signed-out session detection.
- [Supabase Cron](https://supabase.com/docs/guides/cron): database-side recurring cleanup, including intervals shorter than a minute.

## Database and public API

Add migration 0006 for the coordinator and a separate 0007 for scheduled cleanup.
Keeping scheduling separate lets SQL tests execute the production coordinator on
PGlite, which has no pg_cron. Deployment requires both migrations and Supabase Cron.
Do not alter existing account, backup or Rooms table/function contracts.

New tables, all with RLS and no direct client read/write privileges:

- playback_devices: composite account/device UUID key, current instance UUID,
  bound Auth session UUID, editable name, type, platform, app version, last_seen,
  online/disconnected/revoked state, per-device volume/mute, rate-limit counters.
- playback_sessions: one row/account, active device and instance, ownership epoch,
  state sequence, lease deadline, previous lease blocker, transport epoch, complete
  playback snapshot and queue revision. The snapshot includes queue/index,
  positionMs/anchorMs, playing, volume/mute, shuffle/repeat and playbackRate.
- playback_commands: account/request UUID key, originating and target device/
  instance, request action, payload, ownership epoch and sequence,
  pending/applied/failed/superseded acknowledgement, error and server timestamps.
  Request UUIDs make retries idempotent; reusing an ID with a different payload
  is an explicit error. Revoked Auth-session and retired-instance tombstones
  prevent a stale process from silently registering again.

Public endpoint: `POST /rest/v1/rpc/playback_request`, using the existing Supabase
URL, publishable key and `Authorization: Bearer <access-token>`.

```typescript
interface PlaybackRequest {
  p_device_id: string; // locally persisted UUID
  p_instance_id: string; // this process/player lifetime UUID
  p_action: "register" | "heartbeat" | "get" | "queue" | "rename" |
    "claim" | "transfer" | "command" | "publish" | "lease" |
    "stop_ack" | "ack" | "disconnect" | "remove" | "remove_others";
  p_payload: Record<string, unknown>;
  p_request_id: string; // UUID; retained across retries of durable requests
}
```

Actions and payloads:

| Action | Payload and semantics |
| --- | --- |
| register | name, type (desktop/mobile/web), platform, appVersion. Bind to the caller's live Auth session. Repeated registration never starts audio. A newer instance fences the old instance on the same device. |
| heartbeat/get | Empty object. Refresh presence (heartbeat) or read state; return current topic, devices, session, outstanding commands and serverMs. |
| queue | queueRevision, offset, limit (maximum 200). Return that revision's slice, or QUEUE_CHANGED so the client restarts its read. |
| rename | deviceId, name (1-64 trimmed printable characters). Owner only. |
| claim | `{ snapshot }`. Explicitly start here; serialize claims under the account row lock, bump ownership epoch and sequence. Last committed claim wins. A snapshot is `{ queue, index, positionMs, playing, volume, muted, shuffle, repeat, playbackRate, autoplayCount, unshuffled, playingFrom }`. |
| transfer | deviceId. Target must be online and registered; preserve queue, track, play state and interpolated position; restore the target's own volume/mute. |
| command | type plus command-specific values; optional expectedSeq for queue edits. Reduce under the server row lock, retain request ID, broadcast desired state and deliver command receipt to the active player. |
| publish | `{ epoch, expectedSeq, queueRevision, snapshot }`. Only the active instance with a live lease may publish its measured audio state; a pending command must be acknowledged first. |
| lease | `{ epoch }`. Only the active instance can obtain/renew permission to emit audio, and only once any previous player's stop is acknowledged or its lease expires. |
| stop_ack | `{ epoch }` for the old owner's lease. Send only after both decks are silent and pending play promises have been invalidated; permits an immediate handover. |
| ack | `{ commandId, epoch, seq, status: "applied"|"failed", errorCode? }`. Only the current target may acknowledge; acknowledgements cannot invent/overwrite state. |
| disconnect | Empty object. Mark this instance offline; release/ pause its session. |
| remove | deviceId. Revoke that playback registration and rotate the channel epoch. Same Auth session cannot silently register it again. |
| remove_others | Empty object. Revoke all other playback devices and rotate the private transport epoch. |

Command types: play, pause, resume, next, previous, seek(positionMs),
volume(value), volume_up(step), volume_down(step), mute(value), shuffle(value),
repeat(value: off/all/one), play_track(track), play_queue(queue,index),
queue_add(tracks,next), queue_move(from,to), queue_remove(index), queue_clear.
Use explicit values rather than retry-unsafe toggle messages. The server produces
the desired snapshot; the active player applies it once and acknowledges after
the audio adapter completes, or reports a real execution error.

Responses contain serverMs, seq, ownerEpoch, transport topic, online device metadata,
and compact playback state. Broadcast event `state` carries the same compact
state and changed queue revision; event `command` carries a receipt. No tokens,
file paths or resolved stream URLs appear in payloads. Queue snapshots may contain
up to 5,000 entries and 5 MiB; full queues travel through paginated RPC reads,
never a Realtime broadcast. A queue entry is whitelisted catalogue metadata,
including episode flags; local songs carry their origin device UUID and no path.
Transfers/remote starts of an unavailable local track return TRACK_UNAVAILABLE.
Never silently truncate a personal queue to the Rooms limit.

`PlaybackCommandReceipt` is a delivery/acknowledgement record, not a second copy of
the command and not command-result data. It contains the command ID, request action
and type, source/target device and instance IDs, `ownerEpoch`, resulting `seq`,
`status` (`pending`, `applied`, `failed`, or `superseded`), nullable `errorCode`,
and creation/acknowledgement timestamps. The command input remains in the private
SQL row only for server reduction and idempotent retries; it is omitted from both
the typed receipt and Realtime `command` event. A recipient reconciles authoritative
state and fetches the relevant queue pages before acknowledging the receipt. It
never reapplies the original intent: that would repeat non-idempotent queue
operations and duplicate large queue data in Realtime. `seq` with `ownerEpoch` is
the resulting state version; acknowledgements cannot modify it.

`src/services/playbackSync/types.ts` is the single TypeScript contract imported by
Electron main and renderer. Runtime validation in
`src/services/playbackSync/validation.ts` rejects receipts that embed a `payload`.

Use machine-readable PostgreSQL error messages prefixed `PLAYBACK_`: AUTH_REQUIRED,
SESSION_EXPIRED, DEVICE_REQUIRED, DEVICE_REVOKED, INSTANCE_REPLACED, DEVICE_OFFLINE,
INVALID_PAYLOAD, RATE_LIMITED, STALE_STATE, NOT_OWNER, LEASE_BLOCKED,
NO_ACTIVE_DEVICE, TRACK_UNAVAILABLE, QUEUE_CHANGED, REQUEST_ID_REUSED,
COMMAND_NOT_FOUND, COMMAND_PENDING. Include retry information/state where applicable; clients show
the error and resync. No catch-and-pretend-success fallback.

## State machine and conflict rules

```mermaid
stateDiagram-v2
    [*] --> UnownedPaused
    UnownedPaused --> ActivePaused: claim or explicit takeover
    ActivePaused --> Playing: play and valid lease
    Playing --> ActivePaused: pause
    Playing --> Handover: another device claims or transfer
    ActivePaused --> Handover: transfer
    Handover --> Playing: old stop ack or lease expiry, target obtains lease
    Handover --> ActivePaused: target state is paused
    Handover --> Handover: a later claim wins
    Playing --> UnownedPaused: lease expiry, crash, logout or revocation
    ActivePaused --> UnownedPaused: disconnect or presence expiry
    Handover --> UnownedPaused: target disappears
```

The account row is locked FOR UPDATE before every ownership/state mutation. Epoch
changes fence old owners; seq increases monotonically. Two simultaneous claims
are deterministically serialized by PostgreSQL; the larger committed sequence
wins, irrespective of client clocks. Ordinary publish requires the exact observed
seq. Queue reorders/removes require expectedSeq so an obsolete index cannot edit
a different song. Duplicate request IDs return the original receipt; older
broadcasts and completions are ignored. A replaced command is explicitly
superseded rather than falsely acknowledged as executed.

Heartbeat every 5 s; mark presence offline after 20 s. Audio leases last 12 s and
are renewed every 4 s by a responsive audio owner. A transfer revokes renewal of
the previous owner and blocks the target until stop acknowledgement or the old
lease deadline. Preserve this blocker across further concurrent claims; an
intermediate target that never acquired a lease cannot clear it. A scheduled
5-second sweep pauses/unowns expired leases, marks offline devices and expires
pending commands; daily retention removes inactive registrations after 30 days
and old receipts after 7 days. Revoked registrations remain tombstoned while their
Auth session can still authenticate.

There is no instantaneous distributed stop during a partition. The previous
owner stops on notification or before its conservative local lease deadline; the
target waits. Lease timing uses request-start monotonic time, subtracts the full
request duration and a safety margin, and rejects excessively late responses.
The renderer must enforce silence below ordinary store actions, invalidate every
asynchronous play continuation, and schedule an audio gain cutoff; main also
mutes a renderer that fails its owner watchdog. JS heartbeat alone cannot make a
stalled Audio element safe. The guarantee covers protocol-compliant applications,
not a modified client playing an unrelated public media URL.

`PlaybackAudioAdapter.silence()` is an asynchronous stop barrier. It resolves
only after every output is paused and muted/released, and playback continuations
are fenced. The service serializes overlapping stops and waits for this barrier
before `stop_ack`. A stop that is not confirmed within 1,500 ms fails with
`PLAYBACK_AUDIO_TIMEOUT`; this is bounded to the lease safety margin and allows
native stop completion without letting handover wait indefinitely. A failed
stop never sends `stop_ack`, never grants/retains a local lease, and reports a
failed receipt where the device is the receipt target. The server's existing
old-owner blocker/deadline remains authoritative; no RPC or receipt shape changes.

Progress is positionMs at server anchorMs, advanced by playing elapsed time times
playbackRate. Use the quickest clock sample, clamp to known duration, interpolate
remotes locally, and correct material drift (1,200 ms). Reset timing after sleep.
Buffering/error results must update state rather than showing a false playing
success. Device volume/mute are owned by the active device; remote UI addresses
that device, never the controller's system volume.

## Client architecture

Create src/services/playbackSync with portable types, validation, position/lease
arithmetic, command/state reconciliation and a service accepting platform adapters
(clock, identity storage, authenticated RPC/events, audio, lifecycle). No React,
Electron, DOM, window or localStorage imports in the portable core.

Desktop transport runs in main on auth.getClient(); one installation UUID/name
lives in a main-only store independent of profiles and account archives. Use one
main-process coordinator and one designated audio renderer, so the miniplayer,
menus and additional windows do not register duplicate devices. Renderer commands
go through typed trusted IPC and the service, never direct Supabase. Auth refresh
updates Realtime authorization outside the auth callback's critical section.

The renderer adapter routes user intentions from existing player actions to the
service and applies authoritative state under a reentrancy guard. Keep remote
display playing separate from audio permission: remote progress must not call
loadTrack/play/retry/AutoPlay or accumulate local listening telemetry. Gate all
actual Audio.play paths, including crossfades, natural repeats and delayed loads.
Capture/restore queue bookkeeping (unshuffled order, AutoPlay count and playback
context) rather than erasing existing shuffle/recommendation behavior.

Controls on a remote device target the active device. Selecting "This computer"
in the device picker explicitly claims/transfers ownership; play with no owner
claims this device. Local OS file-open intentions target the origin computer.
The picker highlights the active device and offers removal, with empty/error/
reconnecting states. Add a Listening on <device> line and connection indicator to
the player bar; use existing Account settings rows for device name and logout of
other devices. Existing seek, volume, queue, keyboard and PiP surfaces use the
same routing layer.

Rooms remains a separate multi-account timeline. Only the active account device
feeds its audio output; other same-account devices are remotes. Do not have
remote hydration propose a room change. Room commands continue through existing
host/permission checks before publishing their result. Account transfers keep
room context; detaching the former player's local room connection must not call
room_leave for the whole account. Queue stash/recovery must not make an old
computer evict the account's new room player. Test these integrations explicitly.

## Security, lifecycle and rollout

All RPCs derive the account from auth.uid(), require a live matching
auth.sessions/session_id, and bind non-registration calls to the registered device
and instance. Device IDs are identifiers, not credentials. Helpers have execute
revoked from PUBLIC/anon/authenticated; public RPCs are authenticated-only, use a
fixed search_path and fully qualified table names. Validate JSON types, ranges,
track fields, lengths and UTF-8 payload sizes in SQL as well as at IPC boundaries.
Limit mutating user intents to 30 per device per 10 s, separate heartbeat/lease
traffic, and bound outstanding/retained command rows. Rotate channel epochs on
revocation because Realtime RLS is cached until token refresh/rejoin.

Reconnect with jittered exponential backoff from 1 to 30 s. Re-authenticate,
register without auto-playing, subscribe, then read current state and commands.
Handle online/offline and sleep/wake explicitly. Do not replay a queue of stale
play/seek/volume intentions after reconnect. Quit/logout stop audio first, report
disconnect while credentials still exist, close channels and clear account memory.
Every async callback carries an account/instance generation so an old account's
response cannot affect a new one. A restart shows existing state and stays quiet
until an explicit play or transfer targets this instance.

Deployment is additive: existing mobile auth, backup and room RPCs stay unchanged.
An unmodified mobile build cannot be forced to obey this new protocol: its media
resolution does not consult this server. Account-wide audio exclusivity therefore
begins for each app as it adopts the coordinator. Do not claim legacy mobile
enforcement. When the migrations are missing, show setup-required state; do not
silently claim device synchronization is working.

Strict online leases also mean an account device cannot keep playing indefinitely
without the coordinator, including downloaded songs. Guest local/offline playback
continues independently. This is the deliberate failure behavior required by
single-account ownership; explain it in UI/docs rather than silently weakening
the lease. Existing downloaded-file resolution and local libraries remain intact.

## Verification plan

Baseline: npm run typecheck passes. npm test: 818 tests, 810 pass, 8 existing
failures (five intro tests, one IPC fuzz test, two settings-view tests). No desktop
lint command exists. Keep baseline failures distinct from introduced regressions.

Use PGlite with the production migration and Supabase auth/realtime adapters, as
existing Rooms tests do: actual SQL row locking/constraints/RLS/grants and command
reducers are exercised, not a JavaScript imitation of the backend. Add isolated
core/renderer tests for fencing, delayed responses, duplicate/out-of-order events,
queue/command behavior and restart silence. Use an authenticated second-device
CLI against the configured real Supabase project for deployment verification;
never print tokens/passwords or fake a successful live verification.

Verify claim races, acknowledged and timed-out transfer, every remote command,
volume persistence per target, queue duplicates/large queues/local-track failures,
refresh/revocation, crash and offline sweep, reconnect, sleep/tray, renderer reload,
guest/downloads/local files/Rooms/AutoPlay/crossfade/media keys/PiP and account
switching. Run focused tests, then type-check, existing full suite and build.
Live two-device tests require deployment and a real authorized test session;
record them as unverified until actually run. Mobile source must remain unchanged.
