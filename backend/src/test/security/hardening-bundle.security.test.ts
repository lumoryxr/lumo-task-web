/**
 * Security · hardening bundle
 *   1. Per-username sign-in failure limit (guesses spread across many IPs).
 *   2. LLM provider errors never carry the API key into logs or Error text.
 *   3. Private outbound targets are decided by deploy mode, not database mode.
 *   4. Production config warnings.
 *
 * Own process (Node test isolation), so re-enabling the limiters and changing
 * env here can't leak into other suites.
 */
import { test, describe, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { req, setupDb, newUserWithToken } from "../helpers/index.js";
import { resetLoginGuardForTests, loginFailLimit, DEFAULT_LOGIN_FAIL_LIMIT } from "../../lib/loginGuard.js";
import { scrubSecrets, safeUrlForLog } from "../../lib/secretScrub.js";
import { allowPrivateOutbound } from "../../lib/deployMode.js";
import { productionConfigWarnings } from "../../lib/deployWarnings.js";
import { callLLM } from "../../lib/ai-client.js";

const saved = { ...process.env };

before(async () => {
  await setupDb();
});
after(() => {
  for (const k of ["LUMO_DISABLE_RATE_LIMIT", "LUMO_LOGIN_FAIL_LIMIT", "LUMO_ALLOW_PRIVATE_OUTBOUND", "NODE_ENV"]) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

/** A distinct trusted-peer IP per call, so the per-IP limiter never trips. */
let ipSeq = 0;
function freshIp() {
  ipSeq++;
  return `198.51.${Math.floor(ipSeq / 250)}.${(ipSeq % 250) + 1}`;
}
function signin(username: string, password: string) {
  return req("POST", "/v1/auth/signin", {
    body: { username, password },
    headers: { "x-forwarded-for": `10.9.9.9, ${freshIp()}` },
  });
}

describe("Security · per-username sign-in failure limit", () => {
  beforeEach(() => {
    delete process.env.LUMO_DISABLE_RATE_LIMIT;
    process.env.LUMO_LOGIN_FAIL_LIMIT = "3";
    resetLoginGuardForTests();
  });

  test("failures from many IPs lock the username; even the right password is refused", async () => {
    const u = await newUserWithToken("lockme");
    for (let i = 0; i < 3; i++) {
      const r = await signin(u.username, `wrong-${i}`);
      assert.equal(r.status, 401);
    }
    const locked = await signin(u.username, "password123"); // the right password
    assert.equal(locked.status, 429);
    assert.equal(locked.body?.error?.code, "LOGIN_LOCKED");
    assert.ok(Number(locked.headers.get("retry-after")) > 0, "Retry-After set");
  });

  test("a successful sign-in clears earlier failures", async () => {
    const u = await newUserWithToken("clearme");
    for (let i = 0; i < 2; i++) assert.equal((await signin(u.username, `wrong-${i}`)).status, 401);
    assert.equal((await signin(u.username, "password123")).status, 200);
    for (let i = 0; i < 2; i++) assert.equal((await signin(u.username, `wrong-${i}`)).status, 401);
    assert.equal((await signin(u.username, "password123")).status, 200, "count restarted after success");
  });

  test("unknown usernames lock the same way (no enumeration signal)", async () => {
    const ghost = `ghost${Date.now()}`;
    for (let i = 0; i < 3; i++) assert.equal((await signin(ghost, "x-wrong-1")).status, 401);
    const r = await signin(ghost, "x-wrong-1");
    assert.equal(r.status, 429);
    assert.equal(r.body?.error?.code, "LOGIN_LOCKED");
  });

  test("other usernames are unaffected", async () => {
    const a = `alpha${Date.now()}`;
    for (let i = 0; i < 4; i++) await signin(a, "nope-nope-1");
    const r = await signin(`beta${Date.now()}`, "nope-nope-1");
    assert.equal(r.status, 401);
  });

  test("LUMO_LOGIN_FAIL_LIMIT=0 turns the guard off; bad values fall back to the default", async () => {
    process.env.LUMO_LOGIN_FAIL_LIMIT = "0";
    const g = `off${Date.now()}`;
    for (let i = 0; i < 6; i++) assert.equal((await signin(g, "nope-nope-1")).status, 401);
    process.env.LUMO_LOGIN_FAIL_LIMIT = "banana";
    assert.equal(loginFailLimit(), DEFAULT_LOGIN_FAIL_LIMIT);
  });
});

describe("Security · secret scrubbing", () => {
  test("removes the known key, its echoed tail, sk- shapes, Bearer tokens and URL queries", () => {
    const key = "sk-live-ABCDEFGHIJKLMNOP1234567890";
    const text =
      `Incorrect API key provided: sk-li****7890. Bearer ${key} ` +
      `see https://api.example.com/v1/x?key=AIzaSyA1234567890abcdefghijk&y=2 ` +
      `token ${"a".repeat(40)}`;
    const out = scrubSecrets(text, [key]);
    assert.ok(!out.includes(key));
    assert.ok(!out.includes("567890"), "echoed tail removed");
    assert.ok(!out.includes("AIza"));
    assert.ok(!out.includes("?key="));
    assert.ok(!out.includes("a".repeat(40)));
    assert.ok(out.includes("Incorrect API key provided"), "useful words kept");
  });

  test("caps length", () => {
    assert.ok(scrubSecrets("x ".repeat(1000)).length <= 301);
  });

  test("safeUrlForLog keeps origin and path only", () => {
    assert.equal(safeUrlForLog("https://u:p@api.x.com/v1/chat?key=abc#f"), "https://api.x.com/v1/chat");
    assert.equal(safeUrlForLog("not a url"), "[url]");
  });
});

describe("Security · LLM error does not leak the key", () => {
  test("a provider error that echoes the key is scrubbed in the thrown Error", async () => {
    const key = "sk-test-SECRETSECRETSECRET123456";
    const server = http.createServer((_rq, rs) => {
      rs.writeHead(401, { "content-type": "application/json" });
      rs.end(JSON.stringify({ error: { message: `Incorrect API key provided: ${key}` } }));
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as AddressInfo).port;
    process.env.LUMO_ALLOW_PRIVATE_OUTBOUND = "1"; // reach the local stub
    try {
      await assert.rejects(
        callLLM(
          { provider: "custom", apiKey: key, baseUrl: `http://127.0.0.1:${port}/v1?token=${key}`, model: "m" },
          [{ role: "user", content: "hi" }],
        ),
        (err: Error) => {
          assert.match(err.message, /LLM API error 401/);
          assert.ok(!err.message.includes(key), `key leaked: ${err.message}`);
          assert.ok(!err.message.includes("SECRET"), `key fragment leaked: ${err.message}`);
          assert.ok(!err.message.includes("token="), "query string dropped");
          return true;
        },
      );
    } finally {
      delete process.env.LUMO_ALLOW_PRIVATE_OUTBOUND;
      server.close();
    }
  });
});

describe("Security · private outbound decided by deploy mode", () => {
  test("explicit flag wins; production is strict; otherwise the old database rule", () => {
    process.env.LUMO_ALLOW_PRIVATE_OUTBOUND = "1";
    assert.equal(allowPrivateOutbound(), true);
    process.env.LUMO_ALLOW_PRIVATE_OUTBOUND = "0";
    assert.equal(allowPrivateOutbound(), false);
    delete process.env.LUMO_ALLOW_PRIVATE_OUTBOUND;
    process.env.NODE_ENV = "production";
    assert.equal(allowPrivateOutbound(), false, "a production server never allows private targets by default");
    process.env.NODE_ENV = "test";
    // Test env uses TURSO_DATABASE_URL → "cloud" → strict, as before.
    assert.equal(allowPrivateOutbound(), false);
  });
});

describe("Security · production config warnings", () => {
  test("warns about a missing app base URL and a server allowing private outbound", () => {
    const w = productionConfigWarnings({ NODE_ENV: "production", LUMO_ALLOW_PRIVATE_OUTBOUND: "1" });
    assert.equal(w.length, 2);
    assert.match(w[0], /LUMO_APP_BASE_URL/);
    assert.match(w[1], /LUMO_ALLOW_PRIVATE_OUTBOUND/);
  });
  test("quiet when configured, and outside production", () => {
    assert.deepEqual(productionConfigWarnings({ NODE_ENV: "production", LUMO_APP_BASE_URL: "https://web.example.com" }), []);
    assert.deepEqual(
      productionConfigWarnings({ NODE_ENV: "production", LUMO_ALLOWED_ORIGINS: "https://web.example.com" }),
      [],
      "the allowed web origin is enough",
    );
    assert.deepEqual(
      productionConfigWarnings({
        NODE_ENV: "production",
        LUMO_APP_BASE_URL: "https://web.example.com/",
        LUMO_ALLOWED_ORIGINS: "https://other.example.com, https://web.example.com",
      }),
      [],
    );
    assert.deepEqual(productionConfigWarnings({ NODE_ENV: "development" }), []);
  });
  test("warns when the app base URL isn't an origin the web app may call the API from", () => {
    // The Dec 14 incident: the app address pointed at the marketing site, so
    // sign-in returns and AI-app consent landed there.
    const w = productionConfigWarnings({
      NODE_ENV: "production",
      LUMO_APP_BASE_URL: "https://www.example.com",
      LUMO_ALLOWED_ORIGINS: "https://task.example.com",
    });
    assert.equal(w.length, 1);
    assert.match(w[0], /LUMO_APP_BASE_URL/);
    assert.match(w[0], /LUMO_ALLOWED_ORIGINS/);
  });
  test("a suffix pattern in LUMO_ALLOWED_ORIGINS covers the app base URL", () => {
    assert.deepEqual(
      productionConfigWarnings({
        NODE_ENV: "production",
        LUMO_APP_BASE_URL: "https://lumo.example.pages.dev",
        LUMO_ALLOWED_ORIGINS: ".example.pages.dev",
      }),
      [],
    );
  });
});
