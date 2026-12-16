import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, renderHook } from "@testing-library/react";

let pingImpl: (timeoutMs?: number) => Promise<boolean> = async () => true;
const pingBackend = vi.fn((timeoutMs?: number) => pingImpl(timeoutMs));

vi.mock("@/api/client", () => ({
  api: { pingBackend: (ms?: number) => pingBackend(ms) },
}));

import { useConnectionMonitor, PROBE_SLOW_MS } from "../useConnectionMonitor";
import { markOnline, requestConnectionCheck, resetConnectionState, useConnectionStore } from "@/lib/connection";

const status = () => useConnectionStore.getState().status;

beforeEach(() => {
  vi.useFakeTimers();
  resetConnectionState();
  pingBackend.mockClear();
  pingImpl = async () => true;
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useConnectionMonitor", () => {
  it("probes once on start and stays online when the backend answers", async () => {
    renderHook(() => useConnectionMonitor(() => {}));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(pingBackend).toHaveBeenCalledTimes(1);
    expect(status()).toBe("online");
  });

  it("shows 'connecting' once a probe has hung for 3 s, before it times out", async () => {
    pingImpl = () => new Promise((r) => setTimeout(() => r(false), 10_000));
    renderHook(() => useConnectionMonitor(() => {}));
    await act(() => vi.advanceTimersByTimeAsync(PROBE_SLOW_MS - 100));
    expect(status()).toBe("online");
    await act(() => vi.advanceTimersByTimeAsync(200));
    expect(status()).toBe("connecting");
  });

  it("keeps retrying while unreachable, then recovers and reloads once", async () => {
    pingImpl = async () => false;
    const onRecovered = vi.fn();
    renderHook(() => useConnectionMonitor(onRecovered));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(status()).toBe("connecting");
    // retries at +2 s, +4 s, +8 s
    await act(() => vi.advanceTimersByTimeAsync(2_000 + 4_000 + 8_000));
    expect(pingBackend).toHaveBeenCalledTimes(4);
    expect(onRecovered).not.toHaveBeenCalled();

    pingImpl = async () => true;
    await act(() => vi.advanceTimersByTimeAsync(15_000));
    expect(status()).toBe("online");
    expect(onRecovered).toHaveBeenCalledTimes(1);

    // No more probing once back online.
    const calls = pingBackend.mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(120_000));
    expect(pingBackend.mock.calls.length).toBe(calls);
  });

  it("settles at one probe every 30 s for a long outage", async () => {
    pingImpl = async () => false;
    renderHook(() => useConnectionMonitor(() => {}));
    await act(() => vi.advanceTimersByTimeAsync(0));
    await act(() => vi.advanceTimersByTimeAsync(2_000 + 4_000 + 8_000 + 15_000 + 30_000));
    const calls = pingBackend.mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(pingBackend.mock.calls.length).toBe(calls + 1);
  });

  it("a real API answer (markOnline) also counts as recovery", async () => {
    pingImpl = async () => false;
    const onRecovered = vi.fn();
    renderHook(() => useConnectionMonitor(onRecovered));
    await act(() => vi.advanceTimersByTimeAsync(0));
    act(() => markOnline());
    expect(onRecovered).toHaveBeenCalledTimes(1);
  });

  it("probes at once when a request hints at trouble or the user presses Retry", async () => {
    renderHook(() => useConnectionMonitor(() => {}));
    await act(() => vi.advanceTimersByTimeAsync(0));
    pingBackend.mockClear();
    act(() => requestConnectionCheck());
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(pingBackend).toHaveBeenCalledTimes(1);
  });

  it("probes at once when the browser comes back online", async () => {
    pingImpl = async () => false;
    renderHook(() => useConnectionMonitor(() => {}));
    await act(() => vi.advanceTimersByTimeAsync(0));
    pingBackend.mockClear();
    pingImpl = async () => true;
    await act(async () => {
      window.dispatchEvent(new Event("online"));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(pingBackend).toHaveBeenCalledTimes(1);
    expect(status()).toBe("online");
  });

  it("does not run two probes at the same time", async () => {
    pingImpl = () => new Promise((r) => setTimeout(() => r(true), 1_000));
    renderHook(() => useConnectionMonitor(() => {}));
    act(() => {
      requestConnectionCheck();
      requestConnectionCheck();
    });
    expect(pingBackend).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(1_000));
  });
});
