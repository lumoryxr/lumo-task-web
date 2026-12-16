/**
 * Keeps `useConnectionStore` honest by probing the backend's /health.
 *
 * Requests only *hint* that something is wrong (slow, failed, gateway error);
 * this hook turns a hint into an answer:
 *
 *  - probe /health (10 s cap). If it has not answered within 3 s, switch to
 *    "connecting" so the user sees why the app is waiting;
 *  - while unreachable, probe again after 2, 4, 8, 15, then every 30 s, and
 *    at once when the browser comes back online, when the tab is shown again,
 *    or when the user presses Retry;
 *  - the first success (a probe, or any real API answer) switches back to
 *    "online" and calls `onRecovered` so the app reloads what failed.
 *
 * Same code in the browser and the desktop app.
 */
import { useEffect, useRef } from "react";
import { api } from "@/api/client";
import { markConnecting, markOnline, useConnectionStore } from "@/lib/connection";

export const PROBE_TIMEOUT_MS = 10_000;
/** A probe still waiting after this long means the user is waiting too. */
export const PROBE_SLOW_MS = 3_000;
/** Waits between probes while unreachable; the last one repeats. */
export const RETRY_DELAYS_MS = [2_000, 4_000, 8_000, 15_000, 30_000];

export function useConnectionMonitor(onRecovered: () => void): void {
  const onRecoveredRef = useRef(onRecovered);
  onRecoveredRef.current = onRecovered;

  useEffect(() => {
    let disposed = false;
    let probing = false;
    let failures = 0;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    const scheduleRetry = () => {
      clearTimeout(retryTimer);
      const delay = RETRY_DELAYS_MS[Math.min(failures - 1, RETRY_DELAYS_MS.length - 1)];
      retryTimer = setTimeout(() => void probe(), delay);
    };

    const probe = async () => {
      if (probing || disposed) return;
      probing = true;
      clearTimeout(retryTimer);
      const slow = setTimeout(() => markConnecting(), PROBE_SLOW_MS);
      const ok = await api.pingBackend(PROBE_TIMEOUT_MS);
      clearTimeout(slow);
      probing = false;
      if (disposed) return;
      if (ok) {
        failures = 0;
        markOnline();
      } else {
        failures += 1;
        markConnecting();
        scheduleRetry();
      }
    };

    // Online → connecting → online: reload, and stop any pending probe.
    const unsubscribe = useConnectionStore.subscribe((s, prev) => {
      if (s.checkRequests !== prev.checkRequests) void probe();
      if (prev.status === "connecting" && s.status === "online") {
        failures = 0;
        clearTimeout(retryTimer);
        onRecoveredRef.current();
      }
    });

    const onOnline = () => void probe();
    const onOffline = () => {
      markConnecting();
      void probe(); // fails fast while offline and starts the retry clock
    };
    const onVisible = () => {
      if (document.visibilityState === "visible" && useConnectionStore.getState().status === "connecting") {
        void probe();
      }
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    document.addEventListener("visibilitychange", onVisible);

    void probe();

    return () => {
      disposed = true;
      clearTimeout(retryTimer);
      unsubscribe();
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
}
