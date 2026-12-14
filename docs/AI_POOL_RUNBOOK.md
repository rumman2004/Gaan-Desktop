# GAAN AI Pool Runbook

## Legacy provider key exposure

Treat every provider key ever saved in either app's AI Settings as exposed.
Revoke and regenerate those keys at the provider before configuring the server
pool. Do not reuse the old value, even after removing it from `user_data`.
Database scrubbing cannot remove copies from historical backups.

The legacy settings fields are:

- `geminiApiKey`
- `groqApiKey`
- `nvidiaApiKey`
- `openrouterApiKey`
- `cohereApiKey`
- `openaiApiKey`

The count-only verification query is in [AI_POOL_DESIGN.md](./AI_POOL_DESIGN.md).
It counts matching settings rows only and must not be changed to select
`payload` or any key value. The operator reports applying migration 0008 to a
test project and then obtaining zero counts for all six fields. This is not a
production verification and has not been independently checked by the agent.

## Before applying 0008 to another environment

1. Revoke and replace all previously saved provider keys at their providers.
2. Take an approved encrypted Supabase backup/snapshot before scrubbing. Limit
   access to the snapshot because it may contain old credentials; protect it
   and expire it under the organization's backup-retention policy.
3. Run the count-only verification query from the design document. Do not
   export or display `payload` values.
4. Apply the archived SQL Editor script `supabase/sql-editor-history/0008-ai-provider-pool.sql` only after review. Its scrub
   must remove only the six named fields from `payload.state` for
   `store_name = 'settings'`, preserve other JSON keys, and be idempotent.
   It also installs a write trigger that prevents older clients from storing
   those fields again. The provider catalog is intentionally empty and the
   pool is disabled until provider sources, free models, and Edge Functions
   have been reviewed and configured.
5. Verify with the same aggregate-only query after migration. All six counts
   should be zero. Do not query or print values to investigate a nonzero count.
6. Release the Desktop and Mobile client changes that exclude legacy keys from
   settings uploads and erase local copies on next launch. Do not deploy the
   migration independently of those client protections.
7. Verify the `gaan-ai-pool-retention` job if `pg_cron` is enabled. If the
   migration emitted its warning, scheduled quota/terminal-queue cleanup is not
   active and must not be reported as verified.

The agent did not access Supabase or operate provider keys. The test-project
result above is operator-reported; no production migration is reported.

## Shared recommendation function

`supabase/functions/ai-home-recs/index.ts` serves signed-in Desktop and Mobile
recommendation requests. It verifies the caller, reserves that account's
quota with `reserve_ai_user_request()`, and fetches a credential through the
service-role-only `pool_pick()` RPC. Provider keys stay in Vault and are never
returned to a client. Guests, offline requests, an empty/disabled pool, and
provider failures continue through the apps' local recommendation fallbacks.

Before enabling this function in an environment:

1. Review and apply the archived 0008 pool SQL under the safeguards above; the
   function depends on its schema and RPCs. The project code does not assume
   this SQL is present in production.
2. Review and seed the provider defaults and free-model catalog with verified
   official endpoints and current limits. Add credentials to Vault through the
   reviewed provider administration process; do not put a key in app settings,
   source, or CI.
3. Deploy `ai-home-recs` with JWT verification enabled. The CLI project config
   enables `verify_jwt`; the handler also validates the user session and
   re-checks the caller before reserving quota.
4. Confirm the pool is enabled and has at least one validated provider before
   expecting AI-curated picks. Otherwise clients intentionally show their
   existing deterministic or music-service fallback.

No live function, database migration, catalog seed, or provider credential was
deployed or changed as part of the source implementation.

## YouTube PO-token request key

The Desktop `electron/po-token.ts` and Mobile
`Gaan IOS/src/services/poToken.ts` modules read `GAAN_YOUTUBE_API_KEY` from
build configuration and send it in the `x-goog-api-key` header for YouTube's
`youtubei/v1/att/get` challenge and the `GenerateIT` request. The value is
packaged with the clients and is extractable; it is separate from the AI
provider keys and is not included in the settings-pool design.

The owner reports that the old key was rotated and the replacement was
restricted and tested. This is not independently verified. The current source
no longer contains the old literal. Supply the restricted replacement through
`GAAN_YOUTUBE_API_KEY` in the local `.env`, the Desktop
`GAAN_YOUTUBE_API_KEY` GitHub Actions secret, or the Mobile build environment;
never commit or paste its value. Because the value is embedded in each client,
it is a public client key rather than a runtime secret.
Older Git commits still contain the retired literal; keep it revoked and never
reuse it.

Review Google Cloud's
[API key best practices](https://docs.cloud.google.com/docs/authentication/api-keys-best-practices)
and retain only restrictions confirmed to work for the exact endpoint; these
YouTube internal endpoints may not behave like the public YouTube Data API.
Desktop clients cannot reliably enforce a fixed caller IP or web referrer. If
the restriction stops working or is not supported, do not treat the embedded
key as protected: move the flow behind a controlled service or disable it.
No key value is recorded in this runbook.

## Mobile repository handling

The owner pushed the selected `Gaan IOS` project to the private
`rumman2004/Gaan-Rebuild` repository. The `wip/native-fencing` branch and
`origin/wip/native-fencing` were verified at the same commit. No
`modules/**/.gradle/**` paths are tracked; the local cache remains ignored.
