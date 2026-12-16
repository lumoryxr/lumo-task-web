import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

function makeRes(status: number, body: unknown = {}): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: String(status),
    headers: { get: () => null },
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

beforeEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.resetModules();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function load() {
  const client = await import("../client");
  const conn = await import("@/lib/connection");
  return { ...client, ...conn };
}

describe("API client — connection signals", () => {
  it("a real answer marks the app online again", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(makeRes(200, { items: [], nextCursor: null })));
    const { api, useConnectionStore, markConnecting } = await load();
    markConnecting();
    await api.listPeople().catch(() => undefined);
    expect(useConnectionStore.getState().status).toBe("online");
  });

  it("an app error (e.g. 404) still counts as the backend being there", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(makeRes(404, { error: "nope" })));
    const { api, useConnectionStore, markConnecting } = await load();
    markConnecting();
    await api.listPeople().catch(() => undefined);
    expect(useConnectionStore.getState().status).toBe("online");
  });

  it("a network failure asks for a connection check and throws a typed ConnectionError", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    const { api, useConnectionStore, ConnectionError, isConnectionError } = await load();
    const p = api.listPeople();
    const caught = p.catch((e) => e);
    await vi.runAllTimersAsync();
    const err = await caught;
    expect(err).toBeInstanceOf(ConnectionError);
    expect(String(err.message)).toMatch(/无法连接到服务器/);
    expect(isConnectionError(err)).toBe(true);
    expect(useConnectionStore.getState().checkRequests).toBeGreaterThan(0);
  });

  it("a gateway error (503) asks for a check and counts as a connection error", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(makeRes(503, { error: "down" })));
    const { api, useConnectionStore, isConnectionError } = await load();
    const caught = api.listPeople().catch((e) => e);
    await vi.runAllTimersAsync();
    expect(isConnectionError(await caught)).toBe(true);
    expect(useConnectionStore.getState().checkRequests).toBeGreaterThan(0);
  });

  it("an ordinary app error is not a connection error", async () => {
    const { ApiError } = await import("@/api/ApiError");
    const { isConnectionError, RequestTimeoutError } = await load();
    expect(isConnectionError(new ApiError("bad", { status: 400 }))).toBe(false);
    expect(isConnectionError(new ApiError("boom", { status: 500 }))).toBe(false);
    expect(isConnectionError(new Error("x"))).toBe(false);
    expect(isConnectionError(new RequestTimeoutError("u", 15_000))).toBe(true);
  });

  it("a request still waiting after 3 s asks for a check", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise((resolve) => setTimeout(() => resolve(makeRes(200, { items: [], nextCursor: null })), 5_000))),
    );
    const { api, useConnectionStore } = await load();
    const p = api.listPeople();
    await vi.advanceTimersByTimeAsync(2_900);
    expect(useConnectionStore.getState().checkRequests).toBe(0);
    await vi.advanceTimersByTimeAsync(200);
    expect(useConnectionStore.getState().checkRequests).toBe(1);
    await vi.advanceTimersByTimeAsync(2_000);
    await p;
  });

  it("a fast request asks for nothing", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(makeRes(200, { items: [], nextCursor: null })));
    const { api, useConnectionStore } = await load();
    await api.listPeople();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(useConnectionStore.getState().checkRequests).toBe(0);
  });

  it("pingBackend gives up after its timeout instead of hanging", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
          }),
      ),
    );
    const { api } = await load();
    const p = api.pingBackend(10_000);
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(p).resolves.toBe(false);
  });
});
