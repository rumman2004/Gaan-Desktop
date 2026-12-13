/**
 * App-level configuration.
 *
 * GAAN's Supabase project isn't written here: scripts/build-main.mjs bakes it
 * into the build from GAAN_SUPABASE_URL / GAAN_SUPABASE_KEY (a local,
 * uncommitted .env, or CI secrets), so a copy of this code doesn't come wired
 * to GAAN's database. The public key ships inside the app, as Supabase intends;
 * Row-Level Security on the server is the data boundary. Startup requires the
 * expected project configuration, even when the user chooses guest mode.
 */
// The typeof keeps this loadable where `process` doesn't exist (the test harnesses' sandboxes);
// the member expressions must stay literal for the build's define to replace them.
export const SUPABASE_URL = (typeof process === "undefined" ? undefined : process.env.GAAN_SUPABASE_URL) ?? "";
export const SUPABASE_ANON_KEY = (typeof process === "undefined" ? undefined : process.env.GAAN_SUPABASE_KEY) ?? "";
export const SUPABASE_PROJECT_REF = "hbzwisaftgjkcnnknhou";

function keyProjectRef(key: string): string | null {
  if (!key.startsWith("eyJ")) return null;
  try {
    const payload = JSON.parse(Buffer.from(key.split(".")[1] ?? "", "base64url").toString("utf8")) as { ref?: unknown; iss?: unknown };
    if (typeof payload.ref === "string") return payload.ref;
    if (typeof payload.iss === "string") return payload.iss.match(/https:\/\/([a-z0-9]+)\.supabase\.co\//i)?.[1] ?? null;
  } catch {
    return null;
  }
  return null;
}

function isPublicSupabaseKey(key: string): boolean {
  if (key.startsWith("sb_publishable_")) return true;
  const [header, encodedPayload, signature, ...extra] = key.split(".");
  if (!header || !encodedPayload || !signature || extra.length) return false;
  try {
    const payload = JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf8")) as { role?: unknown };
    return payload.role === "anon";
  } catch {
    return false;
  }
}

export function assertSupabaseConfig(): void {
  if (!SUPABASE_URL) throw new Error("GAAN_SUPABASE_URL is required.");
  if (!SUPABASE_ANON_KEY) throw new Error("GAAN_SUPABASE_KEY is required.");
  let url: URL;
  try {
    url = new URL(SUPABASE_URL);
  } catch {
    throw new Error("GAAN_SUPABASE_URL must be a valid HTTPS Supabase URL.");
  }
  if (url.protocol !== "https:" || url.hostname !== `${SUPABASE_PROJECT_REF}.supabase.co`) {
    throw new Error(`GAAN_SUPABASE_URL must target Supabase project ${SUPABASE_PROJECT_REF}.`);
  }
  if (SUPABASE_ANON_KEY.startsWith("sb_secret_")) {
    throw new Error("GAAN_SUPABASE_KEY must be the public publishable/anon key, not a secret key.");
  }
  if (!isPublicSupabaseKey(SUPABASE_ANON_KEY)) {
    throw new Error("GAAN_SUPABASE_KEY is not a recognized public Supabase key.");
  }
  const ref = keyProjectRef(SUPABASE_ANON_KEY);
  if (ref && ref !== SUPABASE_PROJECT_REF) {
    throw new Error(`GAAN_SUPABASE_KEY targets Supabase project ${ref}, expected ${SUPABASE_PROJECT_REF}.`);
  }
}

/** Verifies opaque publishable keys against the expected project's Auth endpoint. */
export async function verifySupabaseProject(): Promise<void> {
  assertSupabaseConfig();
  let response: Response;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    response = await fetch(`${SUPABASE_URL}/auth/v1/settings`, {
      headers: { apikey: SUPABASE_ANON_KEY },
      signal: controller.signal,
    });
  } catch {
    throw new Error("The expected Supabase project could not be reached.");
  } finally {
    clearTimeout(timeout);
  }
  if (!response.ok) throw new Error("GAAN_SUPABASE_KEY does not belong to the expected Supabase project.");
}

/** Deep-link scheme used for the Google OAuth redirect back into the app. */
export const OAUTH_PROTOCOL = "gaan";
export const OAUTH_REDIRECT = "gaan://oauth/callback";

/** Local JSON stores replicated to the cloud when signed in. */
export const SYNCED_STORES = [
  "library",
  "settings",
  "recent-searches",
  "listening-signals",
  "listening-history",
  "artist-meta-cache",
] as const;

/**
 * Username namespace that never collides with real email addresses.
 *
 * Usernames may contain `_` and `@`; the auth provider's email validation
 * rejects a raw `@` inside the local part, so every `@` maps to `--`. The
 * mapping is injective over the allowed charset (`-` is not a legal username
 * character, so `--` can only ever come from an `@`), and names without `@`
 * map exactly as they always have — existing accounts are unaffected.
 */
export const syntheticEmail = (username: string): string =>
  `${username.toLowerCase().replace(/@/g, "--")}@users.gaan.local`;
