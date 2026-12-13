# Supabase migration source of truth

`supabase/migrations/` is the source for future Supabase CLI schema changes.
The hosted project was historically changed by pasting SQL into the Supabase
SQL Editor, so its `supabase_migrations.schema_migrations` history is empty.
The old scripts are archived in `supabase/sql-editor-history/` and are not
pending CLI migrations. `supabase db pull` will create the actual initial CLI
baseline after explicit review/authorization.

Do not add the archived SQL Editor scripts back to this directory or run
`supabase db push` until the pulled baseline has been reviewed and reconciled
with hosted migration history. The commands are documented in the
repository-level `BACKEND.md` and are intentionally not run here.
