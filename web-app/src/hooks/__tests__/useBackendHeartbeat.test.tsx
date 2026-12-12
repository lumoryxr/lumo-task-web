import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook } from "@testing-library/react";

const pingBackend = vi.fn(async () => true);

vi.mock("@/api/client", () => ({
  api: { pingBackend: () => pingBackend() },
}));

import { useBackendHeartbeat, HEARTBEAT_INTERVAL_MS } from "../useBackendHeartbeat";

function setElectron(on: boolean) {
  if (on) (window as unknown as { electronAPI?: unknown }).electronAPI = { isElectron: true };
  else delete (window as unknown as { electronAPI?: unknown }).electronAPI;
}

function setVisibility(state: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => {
  vi.useFakeTimers();
  pingBackend.mockClear();
  setElectron(false);
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
});

afterEach(() => {
  vi.useRealTimers();
  setElectron(false);
});

describe("useBackendHeartbeat", () => {
  it("interval stays under Render's 15-minute idle limit", () => {
    expect(HEARTBEAT_INTERVAL_MS).toBeLessThan(15 * 60_000);
  });

  it("checks the backend as soon as the site opens, so a sleeping backend starts waking right away", () => {
    renderHook(() => useBackendHeartbeat());
    expect(pingBackend).toHaveBeenCalledTimes(1);
  });

  it("keeps checking on every interval while the site is open", () => {
    renderHook(() => useBackendHeartbeat());
    vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS * 3);
    expect(pingBackend).toHaveBeenCalledTimes(4);
  });

  it("checks again when the user comes back to the tab", () => {
    renderHook(() => useBackendHeartbeat());
    setVisibility("hidden");
    setVisibility("visible");
    expect(pingBackend).toHaveBeenCalledTimes(2);
  });

  it("stops when the app unmounts", () => {
    const { unmount } = renderHook(() => useBackendHeartbeat());
    unmount();
    vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS * 3);
    setVisibility("visible");
    expect(pingBackend).toHaveBeenCalledTimes(1);
  });

  it("does nothing in the desktop app, whose backend runs locally and never sleeps", () => {
    setElectron(true);
    renderHook(() => useBackendHeartbeat());
    vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS * 2);
    expect(pingBackend).not.toHaveBeenCalled();
  });
});
