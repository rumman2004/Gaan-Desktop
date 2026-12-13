# GAAN — Accounts & Cloud Backup Setup

The app has three first-run options: **Create account** (username + password),
**Continue with Google**, and **Continue as guest**. Guests keep their data
locally; signed-in users sync their library and settings to the existing shared
Supabase project. Both clients require the shared project URL and public key at
startup. Follow the environment and Auth settings below when setting up a build.

---

## 1. Use the shared Supabase project

Do not create another project. Both apps use the existing project documented
in [BACKEND.md](BACKEND.md).

## 2. Create the tables

1. In the project: **SQL Editor** → **New query**.
2. The shared project is already established; do not create a new project or
   paste `supabase/schema.sql` into SQL Editor. `supabase/migrations/` is now
   the future source of truth. The SQL Editor scripts are retained as an
   archive in `supabase/sql-editor-history/`. See [BACKEND.md](BACKEND.md) for
   the reported deployment state and future CLI baseline commands.
3. Existing projects need the historical migrations in order. For the current
   shared project,    0001–0005 were applied before playback, and SQL Editor scripts 0006 and
   0007 were later reported applied.
   These are additive: Auth, backup, and existing Rooms contracts do not change.
   The new tables deny direct client access. Authenticated SQL functions enforce
   account, device, current instance, and live Auth-session ownership. Migration
   0007 schedules the authoritative device-presence and lease sweeper every five
   seconds and daily retention via Supabase Cron. Verify that its
   `gaan-playback-presence` and `gaan-playback-retention` jobs appear in
   **Integrations → Cron** before relying on server-side offline detection. If
   `pg_cron` is not enabled on the project, enable it before rerunning 0007.
   No service-role key or separate mobile authentication flow is needed.

## 3. Auth settings (important!)

**Authentication → Sign In / Providers:**

- **Email provider:** leave enabled, but **turn OFF "Confirm email"**. Usernames are
  mapped to synthetic `<username>@users.gaan.local` addresses that can never receive
  a confirmation mail, so confirmation must be off.
- **Google provider:** toggle on. It asks for a Client ID + Secret:

  1. <https://console.cloud.google.com/apis/credentials> → **Create credentials → OAuth client ID**.
  2. Application type **Web application**.
  3. **Authorized redirect URI:**   `https://hbzwisaftgjkcnnknhou.supabase.co/auth/v1/callback`
     (exact value shown in the Supabase Google provider panel — copy it from there).
  4. Paste the Client ID + Secret into Supabase and save.

**Authentication → URL Configuration → Redirect URLs:** add

```
gaan://oauth/callback
```

This is the deep link that carries the Google sign-in result back into the desktop app.

## 4. Point both apps at the shared project

Set the same two variables in each app's uncommitted `.env` (and corresponding CI secrets):

```dotenv
GAAN_SUPABASE_URL=https://hbzwisaftgjkcnnknhou.supabase.co
GAAN_SUPABASE_KEY=<public-publishable-or-anon-key>
```

The app checks the project URL and public key at startup; it fails clearly if
either setting is missing or points elsewhere. Never use a service-role/secret
key in a client.

## 5. Rebuild

```bash
npm run build      # or: npm run dist   for the installer
```

---

## How the flows behave

| Flow | What happens |
| --- | --- |
| **Username + password** | Availability is checked live while typing; the UNIQUE column makes double-claims impossible even in a race. No email, no OTP, nothing to verify. **No password recovery** — the sign-up screen warns about this. |
| **Google** | Opens the default browser (no embedded webview, no password harvesting), returns via the `gaan://` deep link, exchanges a PKCE code. |
| **Guest** | Creates only a local profile marker — no network. Data lives in `%APPDATA%/gaan-desktop` (userData), which the NSIS installer does **not** delete on uninstall (`deleteAppDataOnUninstall: false`). |
| **Reinstall as guest** | The app distinguishes a reinstall from a normal launch via a marker file in the *install directory* (wiped on uninstall) while the data in *userData* survives → it shows **"Guest account found — continue?"**. |
| **Guest → account** | Signing in later keeps all local data and merges it into the account on the first sync. Nothing is deleted. |
| **Signed-in sync** | Store writes push to the cloud ~10 s after they happen; sign-in pulls cloud data (auto-restore on a fresh PC). On conflict, newest wins and **the losing version is backed up to `userData/data/backups/` first** — a sync can never silently destroy data. |
| **Secrets** | Supabase session tokens are encrypted with Windows DPAPI (`safeStorage`) in the local `auth` store, same as the YouTube cookie. The cookie, downloads and the local-library cache are never uploaded. |

## Testing checklist

- Sign up with a username, watch the "taken" check, verify the row in Supabase → Table Editor → `profiles`.
- Log out (Settings → GAAN account → Sign out), sign back in.
- Google button → browser opens → returns to the app signed in.
- Guest: make a playlist → uninstall → reinstall → "Guest account found" → Continue → playlist is there.
- Signed in on a wiped data folder → everything restores from the cloud.
