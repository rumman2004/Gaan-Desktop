PROVISIONAL: live verification not yet run. Do not treat the contract as final until LIVE_TEST_RUNBOOK.md has passed.

# Portable playback source bundle

Source: accepted desktop Phase 3 d586dcb; offline verification commit 4a065e8.
The five files below are byte-for-byte copies of the desktop core. No production
desktop behavior was changed to produce this bundle.

```text
mobile-handoff/
  src/
    types.ts                         Track dependency only
    services/playbackSync/
      types.ts
      math.ts
      validation.ts
      intent.ts
      service.ts
```

Read [MOBILE_HANDOFF.md](../MOBILE_HANDOFF.md),
[MOBILE_PROMPT.md](../MOBILE_PROMPT.md) and
[LIVE_TEST_RUNBOOK.md](../LIVE_TEST_RUNBOOK.md) before integrating. Copy this
folder plus those documents together when handing it to another project.

Copy `src/services/playbackSync` into the mobile project's matching directory.
Merge the Track fields in [src/types.ts](src/types.ts) with its existing type;
do not overwrite mobile's whole type module. Relative imports of `../../types`
already match that layout. Preserve `originDeviceId` and never transmit
`localPath`, even though the application's Track type supports local files.

The core has no React, Electron, DOM-element, native-audio or Supabase imports.
It uses `performance.now`, global timers and `globalThis.crypto.randomUUID`;
provide compatible native clocks and a secure UUID implementation using the
already-installed expo-crypto if absent. It is not a standalone mobile player:
provide authenticated RPC/Realtime, storage/lifecycle and native audio adapters.
The service's `start` sends `type: "desktop"`; the mobile transport must normalize
the register payload to `type: "mobile"` without altering its other fields.
Native lease enforcement and completion-aware stop acknowledgement are mandatory.

The bundle intentionally contains no credentials, .env, desktop IPC, renderer
store bindings, audio engine or dependency lockfile. Existing mobile auth and
`modules/gaan-audio` must be reused. No mobile repository files were modified.
