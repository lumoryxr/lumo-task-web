/**
 * Health check heartbeat for the cloud backend.
 *
 * The backend runs on Render's free plan, which puts a web service to sleep
 * after ~15 minutes without inbound traffic; the next request then waits about
 * a minute for a cold start. While the website is open, this hook calls the
 * backend's `/health` endpoint:
 *
 *  - once as soon as the app loads, so a sleeping backend starts waking while
 *    the user is still on the login page, not when they press "Sign in";
 *  - every 10 minutes after that, so it never idles past Render's limit while
 *    someone has the site open;
 *  - again when the user returns to the tab, since browsers slow timers down
 *    in background tabs.
 *
 * It can't keep the backend awake when nobody has the site open.
 *
 * Off in the desktop app: Electron talks to its own local backend, which never
 * sleeps.
 */
import { useEffect } from "react";
import { api } from "@/api/client";

/** Must stay under Render's 15-minute idle limit. */
export const HEARTBEAT_INTERVAL_MS = 10 * 60_000;

export function useBackendHeartbeat(): void {
  useEffect(() => {
    if (typeof window === "undefined" || window.electronAPI?.isElectron) return;

    const beat = () => {
      void api.pingBackend();
    };

    beat();
    const timer = window.setInterval(beat, HEARTBEAT_INTERVAL_MS);
    const onVisibility = () => {
      if (document.visibilityState === "visible") beat();
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);
}
