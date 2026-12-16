/**
 * Idle sign-out: after 1 day without using Lumo, the session ends and the app
 * goes back to the login page, which says why.
 *
 * "Using" means a click, key, scroll, touch or mouse move in any Lumo tab or
 * window, or a running focus session. The time of the last use is kept in
 * localStorage so every open tab shares it: using any one tab keeps them all
 * signed in, and once the day has passed they all sign out.
 *
 * The check runs before the app first renders (so a stale session never shows
 * or loads anything), every minute, when the tab is shown again, and before a
 * new use is counted, so coming back to the computer after a day signs out
 * instead of extending the session. The backend refuses such a session too
 * (see backend `refreshToken.ts`). Same code for web and desktop.
 */
import { api } from "@/api/client";
import { selectIsSignedIn, useAuthStore } from "@/store/useAuthStore";

export const IDLE_SIGN_OUT_MS = 24 * 60 * 60 * 1000;
const LAST_ACTIVITY_KEY = "lumo.lastActivity";
const SIGNED_OUT_FLAG_KEY = "lumo.idleSignedOut";
/** Write the shared timestamp at most this often. */
const WRITE_EVERY_MS = 15_000;

let lastWrite = 0;

export function lastActivity(): number | null {
  const raw = localStorage.getItem(LAST_ACTIVITY_KEY);
  const n = raw == null ? NaN : Number(raw);
  return Number.isFinite(n) ? n : null;
}

/** Remember a use of the app now (throttled unless forced). */
export function recordActivity(now: number = Date.now(), force = false): void {
  if (!force && now - lastWrite < WRITE_EVERY_MS) return;
  lastWrite = now;
  const prev = lastActivity();
  if (prev == null || now > prev) localStorage.setItem(LAST_ACTIVITY_KEY, String(now));
}

function isSignedIn(): boolean {
  return selectIsSignedIn(useAuthStore.getState());
}

/**
 * Sign out if the day has passed. Returns true if it signed out. A session
 * with no recorded use (first run after this shipped) starts counting now,
 * so nobody is signed out by the update itself.
 */
export function signOutIfIdle(now: number = Date.now()): boolean {
  if (!isSignedIn()) return false;
  const last = lastActivity();
  if (last == null) {
    recordActivity(now, true);
    return false;
  }
  if (now - last <= IDLE_SIGN_OUT_MS) return false;
  localStorage.setItem(SIGNED_OUT_FLAG_KEY, "1");
  localStorage.removeItem(LAST_ACTIVITY_KEY);
  lastWrite = 0;
  api.signOutNow();
  useAuthStore.getState().forceSignOut();
  return true;
}

/** Whether the login page should explain an idle sign-out. */
export function wasSignedOutForIdle(): boolean {
  return localStorage.getItem(SIGNED_OUT_FLAG_KEY) === "1";
}

export function clearIdleSignOutNotice(): void {
  localStorage.removeItem(SIGNED_OUT_FLAG_KEY);
}

/** Test helper. */
export function resetIdleSessionForTests(): void {
  lastWrite = 0;
  localStorage.removeItem(LAST_ACTIVITY_KEY);
  localStorage.removeItem(SIGNED_OUT_FLAG_KEY);
}
