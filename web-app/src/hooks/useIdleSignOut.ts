/**
 * Runs the idle sign-out while the app is open (see `lib/idleSession.ts`).
 */
import { useEffect } from "react";
import { clearIdleSignOutNotice, recordActivity, signOutIfIdle } from "@/lib/idleSession";
import { selectIsSignedIn, useAuthStore } from "@/store/useAuthStore";
import { useFocusStore } from "@/store/useFocusStore";

export const IDLE_CHECK_EVERY_MS = 60_000;
const ACTIVITY_EVENTS = ["pointerdown", "keydown", "wheel", "touchstart", "mousemove"] as const;

export function useIdleSignOut(): void {
  useEffect(() => {
    // A new sign-in starts a fresh day and retires the "you were signed out" note.
    const unsubscribe = useAuthStore.subscribe((s, prev) => {
      if (selectIsSignedIn(s) && !selectIsSignedIn(prev)) {
        recordActivity(Date.now(), true);
        clearIdleSignOutNotice();
      }
    });

    let lastHandled = 0;
    const onActivity = () => {
      const now = Date.now();
      if (now - lastHandled < 1_000) return; // mousemove fires many times a second
      lastHandled = now;
      if (!selectIsSignedIn(useAuthStore.getState())) return;
      // Check first: the first touch after a day away must not count as use.
      if (!signOutIfIdle()) recordActivity();
    };
    const tick = () => {
      if (signOutIfIdle()) return;
      // A running focus session is use, even with hands off the keyboard.
      if (useFocusStore.getState().taskId && selectIsSignedIn(useAuthStore.getState())) recordActivity();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") signOutIfIdle();
    };

    for (const ev of ACTIVITY_EVENTS) window.addEventListener(ev, onActivity, { passive: true, capture: true });
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    const timer = setInterval(tick, IDLE_CHECK_EVERY_MS);
    tick();

    return () => {
      unsubscribe();
      for (const ev of ACTIVITY_EVENTS) window.removeEventListener(ev, onActivity, { capture: true });
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
      clearInterval(timer);
    };
  }, []);
}
