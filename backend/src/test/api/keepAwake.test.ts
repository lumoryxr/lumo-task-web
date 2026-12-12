/**
 * Keep-awake self-ping (lib/keepAwake.ts).
 *
 * Render's free web service sleeps after ~15 minutes without inbound traffic.
 * GitHub's scheduled "Keep Render backend awake" workflow can't be relied on
 * (scheduled runs in this repo start many hours late), so the backend pings its
 * own public URL on a timer instead. These tests pin when it turns on, which
 * URL it hits and that a failed ping never throws.
 */
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { keepAwakeConfig, pingOnce, startKeepAwake } from "../../lib/keepAwake.js";

describe("keepAwakeConfig", () => {
  test("off when not on Render and no override URL", () => {
    assert.equal(keepAwakeConfig({}), null);
  });

  test("on Render it targets RENDER_EXTERNAL_URL/health every 10 minutes", () => {
    const cfg = keepAwakeConfig({ RENDER_EXTERNAL_URL: "https://lumo-task-backend-8h1q.onrender.com/" });
    assert.deepEqual(cfg, {
      url: "https://lumo-task-backend-8h1q.onrender.com/health",
      intervalMs: 10 * 60_000,
    });
  });

  test("LUMO_KEEP_AWAKE_URL overrides the Render URL", () => {
    const cfg = keepAwakeConfig({
      RENDER_EXTERNAL_URL: "https://a.onrender.com",
      LUMO_KEEP_AWAKE_URL: "https://b.example.com",
    });
    assert.equal(cfg?.url, "https://b.example.com/health");
  });

  test("LUMO_KEEP_AWAKE=0/false/off turns it off", () => {
    for (const v of ["0", "false", "off", "OFF"]) {
      assert.equal(keepAwakeConfig({ RENDER_EXTERNAL_URL: "https://a.onrender.com", LUMO_KEEP_AWAKE: v }), null);
    }
  });

  test("ignores a non-https target", () => {
    assert.equal(keepAwakeConfig({ RENDER_EXTERNAL_URL: "http://a.onrender.com" }), null);
    assert.equal(keepAwakeConfig({ LUMO_KEEP_AWAKE_URL: "not a url" }), null);
  });

  test("interval override is clamped to 1..14 minutes", () => {
    const base = { RENDER_EXTERNAL_URL: "https://a.onrender.com" };
    assert.equal(keepAwakeConfig({ ...base, LUMO_KEEP_AWAKE_INTERVAL_MINUTES: "5" })?.intervalMs, 5 * 60_000);
    assert.equal(keepAwakeConfig({ ...base, LUMO_KEEP_AWAKE_INTERVAL_MINUTES: "60" })?.intervalMs, 14 * 60_000);
    assert.equal(keepAwakeConfig({ ...base, LUMO_KEEP_AWAKE_INTERVAL_MINUTES: "0" })?.intervalMs, 60_000);
    assert.equal(keepAwakeConfig({ ...base, LUMO_KEEP_AWAKE_INTERVAL_MINUTES: "abc" })?.intervalMs, 10 * 60_000);
  });
});

describe("pingOnce", () => {
  test("true on a 2xx answer, sends an identifying user agent", async () => {
    let seen: { url: string; ua: string | null } | null = null;
    const fake = (async (url: string, init?: RequestInit) => {
      seen = { url, ua: new Headers(init?.headers).get("user-agent") };
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    assert.equal(await pingOnce("https://a.onrender.com/health", fake), true);
    assert.deepEqual(seen, { url: "https://a.onrender.com/health", ua: "lumo-keep-awake" });
  });

  test("false on a non-2xx answer", async () => {
    const fake = (async () => new Response("", { status: 503 })) as unknown as typeof fetch;
    assert.equal(await pingOnce("https://a.onrender.com/health", fake), false);
  });

  test("false (never throws) when the request fails", async () => {
    const fake = (async () => {
      throw new Error("ECONNRESET");
    }) as unknown as typeof fetch;
    assert.equal(await pingOnce("https://a.onrender.com/health", fake), false);
  });
});

describe("startKeepAwake", () => {
  test("returns null and schedules nothing when off", () => {
    assert.equal(startKeepAwake({ env: {} }), null);
  });

  test("pings on every tick and stop() clears the timer", async () => {
    const calls: string[] = [];
    const fake = (async (url: string) => {
      calls.push(url);
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    const handle = startKeepAwake({
      env: { RENDER_EXTERNAL_URL: "https://a.onrender.com", LUMO_KEEP_AWAKE_INTERVAL_MINUTES: "1" },
      fetchImpl: fake,
      intervalMsOverride: 5,
    });
    assert.ok(handle);
    await new Promise((r) => setTimeout(r, 30));
    handle.stop();
    const n = calls.length;
    assert.ok(n >= 2, `expected at least 2 pings, got ${n}`);
    assert.ok(calls.every((u) => u === "https://a.onrender.com/health"));
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(calls.length, n, "no pings after stop()");
  });
});
