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
4. Apply migration `0008-ai-provider-pool.sql` only after review. Its scrub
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

## Mobile repository handling

The selected `Gaan IOS` worktree has no configured Git remote. Verification
shows no `modules/**/.gradle/**` paths in the current `HEAD` or index; the local
cache directory still exists and is covered by the existing ignore rule.
Recommended setup is a new private GitHub repository named `Gaan-Mobile`, with
the existing `wip/native-fencing` branch reviewed and pushed after local changes
are separated. No remote was added or push made.
