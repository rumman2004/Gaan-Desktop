# Multi-device playback sync (Removed)

Multi-device playback synchronization, remote playback control, single-active-device leasing, and device picker UI were removed in Phase 2 (`SYNC_REMOVAL_PLAN.md`).

Each desktop and mobile client now runs independently under the shared account rule:
- Same account, same `user_data` cloud backup & library sync, many devices playing independently and simultaneously.
- Zero calls to `playback_request`, `playback_*` database RPCs, or `playback:` Realtime topics.
- Recommendation play outcomes (`completed` >= 80%, `skipped_early` < 30s, ignored < 5s) are logged per playing device with `clientEventId` idempotency.
- Listen-Together **Rooms** (`room_*` RPCs and `room:<id>` Realtime channels) remain completely intact and unaffected.

Historical migration scripts `0006-playback-devices.sql`, `0007-playback-cleanup.sql`, and `0009-playback-device-flags.sql` are preserved in `supabase/archive/` solely for reference and rollback documentation until `0011-remove-playback-sync.sql` is applied.
