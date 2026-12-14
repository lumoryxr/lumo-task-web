/**
 * Per-username sign-in failure limit.
 *
 * The auth rate limiter keys on the client IP, so an attacker who spreads
 * guesses for ONE account across many IPs (a botnet, rotating proxies) is not
 * slowed down at all. This guard counts failed sign-ins per username instead:
 * after `limit` failures inside the window, further sign-ins for that username
 * are refused with 429 until the window closes, whatever the IP and whatever
 * the password. A successful sign-in clears the count.
 *
 * Usernames that don't exist are counted the same way, so the guard's
 * behaviour never reveals whether an account exists.
 *
 * Trade-off: someone who knows a username can keep it locked for one window at
 * a time. The window is short (15 min) and the default limit generous (10), so
 * that costs a real user little, while it caps a distributed guesser at
 * ~1,000 guesses a day per account instead of unlimited.
 *
 * Env: LUMO_LOGIN_FAIL_LIMIT (default 10; 0 turns the guard off).
 * Disabled with the other limiters by LUMO_DISABLE_RATE_LIMIT=1 (tests only;
 * index.ts refuses that flag in production).
 *
 * Scope: in-memory and per-process, like rateLimit.ts. Revisit together with
 * it before running more than one instance.
 */

export const DEFAULT_LOGIN_FAIL_LIMIT = 10;
export const LOGIN_FAIL_WINDOW_MS = 15 * 60_000;
const PRUNE_INTERVAL_MS = 60_000;

interface Entry {
  count: number;
  resetAt: number;
}

const failures = new Map<string, Entry>();
let lastPrune = Date.now();

export function loginFailLimit(): number {
  const raw = process.env.LUMO_LOGIN_FAIL_LIMIT;
  if (raw === undefined || raw.trim() === "") return DEFAULT_LOGIN_FAIL_LIMIT;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : DEFAULT_LOGIN_FAIL_LIMIT;
}

function disabled(): boolean {
  return process.env.LUMO_DISABLE_RATE_LIMIT === "1" || loginFailLimit() === 0;
}

function prune(now: number) {
  for (const [k, v] of failures) if (now > v.resetAt) failures.delete(k);
  lastPrune = now;
}

/**
 * Before checking the password: is this username locked right now?
 * Returns the seconds to wait when locked, or null when sign-in may proceed.
 */
export function loginLockedFor(usernameLower: string, now = Date.now()): number | null {
  if (disabled()) return null;
  if (now - lastPrune >= PRUNE_INTERVAL_MS) prune(now);
  const e = failures.get(usernameLower);
  if (!e || now > e.resetAt) return null;
  if (e.count < loginFailLimit()) return null;
  return Math.max(1, Math.ceil((e.resetAt - now) / 1000));
}

/** Record one failed sign-in (unknown user or wrong password). */
export function recordLoginFailure(usernameLower: string, now = Date.now()): void {
  if (disabled()) return;
  const e = failures.get(usernameLower);
  if (!e || now > e.resetAt) {
    failures.set(usernameLower, { count: 1, resetAt: now + LOGIN_FAIL_WINDOW_MS });
    return;
  }
  e.count++;
}

/** A successful sign-in clears the username's failures. */
export function clearLoginFailures(usernameLower: string): void {
  failures.delete(usernameLower);
}

/** Test hook: forget every counter. */
export function resetLoginGuardForTests(): void {
  failures.clear();
}
