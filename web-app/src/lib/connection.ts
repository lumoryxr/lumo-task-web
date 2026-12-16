/**
 * Whether the app can reach its backend right now — one state for the whole app.
 *
 * Before this, every store loaded on its own and reported its own failure, so a
 * sleeping Render backend (a cold start takes 40–60 s) showed the user a stack
 * of red "failed to load" toasts and nothing else. Now every request reports
 * what it saw here, and the UI reads one answer:
 *
 *   • "online"     — the backend answered recently. Nothing is shown.
 *   • "connecting" — a request hung, failed on the network, or got a gateway
 *                    error, AND a /health probe could not reach the backend
 *                    either. The app shows a full-screen loader (no data yet)
 *                    or a top bar (data already on screen) until it is back.
 *
 * This module only holds the state and the signals. It imports nothing from
 * the API client (the client imports it), so there is no import cycle; the
 * probing loop that actually calls /health lives in `useConnectionMonitor`.
 */
import { create } from "zustand";

export type ConnectionStatus = "online" | "connecting";

interface ConnectionState {
  status: ConnectionStatus;
  /** When the backend stopped answering (ms epoch); null while online. */
  downSince: number | null;
  /**
   * Bumped whenever something looks wrong (a slow, failed or gateway-errored
   * request) or the user presses Retry. The monitor reacts by probing /health
   * at once; the probe, not the hunch, decides the status.
   */
  checkRequests: number;
}

export const useConnectionStore = create<ConnectionState>(() => ({
  status: "online",
  downSince: null,
  checkRequests: 0,
}));

/** The backend answered: we are online. */
export function markOnline(): void {
  const s = useConnectionStore.getState();
  if (s.status === "online") return;
  useConnectionStore.setState({ status: "online", downSince: null });
}

/** The backend could not be reached: show the "connecting" UI. */
export function markConnecting(now: number = Date.now()): void {
  const s = useConnectionStore.getState();
  if (s.status === "connecting") return;
  useConnectionStore.setState({ status: "connecting", downSince: now });
}

/** Something looked wrong (or the user pressed Retry): probe the backend now. */
export function requestConnectionCheck(): void {
  useConnectionStore.setState((s) => ({ checkRequests: s.checkRequests + 1 }));
}

/**
 * Gateway statuses that mean "the backend itself is not there" (Render answers
 * these while an instance restarts or deploys), as opposed to an app error.
 */
export const GATEWAY_STATUS = new Set([502, 503, 504]);

/**
 * True when an error means "the backend could not be reached", not "the
 * backend said no": a network failure (ConnectionError), a timeout
 * (RequestTimeoutError) or a gateway status. The connection notice covers
 * these, so callers skip their own per-request error toast. Matched by name
 * and status so this module needs nothing from the API client.
 */
export function isConnectionError(e: unknown): boolean {
  if (!(e instanceof Error)) return false;
  if (e.name === "ConnectionError" || e.name === "RequestTimeoutError") return true;
  const status = (e as { status?: unknown }).status;
  return typeof status === "number" && GATEWAY_STATUS.has(status);
}

/** Test helper: back to the initial state. */
export function resetConnectionState(): void {
  useConnectionStore.setState({ status: "online", downSince: null, checkRequests: 0 });
}
