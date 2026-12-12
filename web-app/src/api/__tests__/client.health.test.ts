import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

beforeEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("api.pingBackend (health check heartbeat)", () => {
  it("GETs the backend's /health at the server root (not under /v1), with no token and no cache", async () => {
    localStorage.setItem("lumo.token", "jwt");
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 } as Response);
    vi.stubGlobal("fetch", fetchMock);
    const { api } = await import("../client");

    await expect(api.pingBackend()).resolves.toBe(true);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(/\/health$/);
    expect(url).not.toMatch(/\/v1\/health$/);
    expect(init.method).toBe("GET");
    expect(init.cache).toBe("no-store");
    expect(new Headers(init.headers).get("authorization")).toBeNull();
  });

  it("resolves false on a non-2xx answer", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 503 } as Response));
    const { api } = await import("../client");
    await expect(api.pingBackend()).resolves.toBe(false);
  });

  it("resolves false (never throws) when the network fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    const { api } = await import("../client");
    await expect(api.pingBackend()).resolves.toBe(false);
  });
});
