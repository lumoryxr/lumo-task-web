/**
 * Remembers an AI-app connection request across sign-in.
 *
 * An AI app (Claude, ChatGPT, ...) sends the browser to `/oauth/consent?request=…`.
 * When the visitor isn't signed in yet, the route guard sends them to /login
 * (or /onboarding) first; this keeps the request id in sessionStorage so that,
 * once they land on /today after signing in, the app takes them back to the
 * consent page instead of leaving the AI app waiting.
 *
 * sessionStorage is per tab and survives the GitHub sign-in round trip in the
 * same tab. Entries go stale after the backend's request lifetime (10 minutes),
 * plus a little slack, so an abandoned request never hijacks a later sign-in.
 */

export const CONSENT_PATH = "/oauth/consent";
const KEY = "lumo.pendingOAuthConsent";
const MAX_AGE_MS = 15 * 60 * 1000;

/** Request ids the backend issues look like `lumo_ar_<random>`. */
const REQUEST_ID = /^lumo_ar_[A-Za-z0-9_-]{8,128}$/;

export function isRequestId(value: string | null | undefined): value is string {
  return typeof value === "string" && REQUEST_ID.test(value);
}

/** Remember the request in `search` (e.g. `?request=lumo_ar_…`), if it holds a valid one. */
export function rememberConsent(search: string, now: number = Date.now()): void {
  const id = new URLSearchParams(search).get("request");
  if (!isRequestId(id)) return;
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ id, at: now }));
  } catch {
    /* storage unavailable — the user can restart the connection from the AI app */
  }
}

/** The consent path to resume, or null. Always clears what it read. */
export function takePendingConsent(now: number = Date.now()): string | null {
  let raw: string | null = null;
  try {
    raw = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { id?: unknown; at?: unknown };
    if (!isRequestId(parsed.id as string) || typeof parsed.at !== "number") return null;
    if (now - parsed.at > MAX_AGE_MS || parsed.at > now + 60_000) return null;
    return `${CONSENT_PATH}?request=${encodeURIComponent(parsed.id as string)}`;
  } catch {
    return null;
  }
}
