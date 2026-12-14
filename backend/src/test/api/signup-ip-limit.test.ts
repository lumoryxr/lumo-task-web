/**
 * Per-IP daily new-account cap (lib/signupLimit.ts):
 *   POST /v1/auth/register and a first-time GitHub sign-in share one count per
 *   client IP per UTC day; signing in to an existing account never counts.
 */
import { test, describe, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { req, setupDb, uniqueUsername } from "../helpers/index.js";
import { execute } from "../../db/client.js";
import { githubOauth } from "../../lib/githubOauth.js";
import { takeSignupSlot, secondsUntilUtcMidnight, signupIpDailyLimit } from "../../lib/signupLimit.js";

const IP_HEADER = "x-test-client-ip";
const realExchange = githubOauth.exchangeCode;
const realFetchUser = githubOauth.fetchGithubUser;

function register(ip: string) {
  return req("POST", "/v1/auth/register", {
    body: { username: uniqueUsername(), password: "password123" },
    headers: { [IP_HEADER]: ip },
  });
}

async function githubCallback(ip: string, id: string): Promise<string> {
  githubOauth.fetchGithubUser = async () => ({ id, login: `gh${id}` });
  const start = await req("GET", "/v1/auth/github/start");
  const state = decodeURIComponent((start.headers.get("location") ?? "").match(/[?&]state=([^&]+)/)![1]);
  const cookie = (start.headers.get("set-cookie") ?? "").split(";")[0];
  const cb = await req("GET", `/v1/auth/github/callback?code=abc&state=${state}`, { headers: { [IP_HEADER]: ip, cookie } });
  assert.equal(cb.status, 302);
  return cb.headers.get("location") ?? "";
}

before(async () => {
  await setupDb();
});

beforeEach(async () => {
  process.env.LUMO_CLIENT_IP_HEADER = IP_HEADER;
  process.env.LUMO_SIGNUP_IP_DAILY_LIMIT = "2";
  await execute("DELETE FROM signup_ip_daily");
});

after(() => {
  delete process.env.LUMO_CLIENT_IP_HEADER;
  delete process.env.LUMO_SIGNUP_IP_DAILY_LIMIT;
  delete process.env.LUMO_GITHUB_CLIENT_ID;
  delete process.env.LUMO_GITHUB_CLIENT_SECRET;
  githubOauth.exchangeCode = realExchange;
  githubOauth.fetchGithubUser = realFetchUser;
});

describe("POST /v1/auth/register — per-IP daily cap", () => {
  test("allows the limit, then refuses with 429 SIGNUP_LIMITED and Retry-After", async () => {
    assert.equal((await register("8.8.8.8")).status, 201);
    assert.equal((await register("8.8.8.8")).status, 201);
    const third = await register("8.8.8.8");
    assert.equal(third.status, 429);
    assert.equal(third.body.error.code, "SIGNUP_LIMITED");
    const retry = Number(third.headers.get("retry-after"));
    assert.ok(retry >= 1 && retry <= 86_400, `Retry-After ${retry}`);
  });

  test("counts each IP on its own", async () => {
    await register("8.8.8.8");
    await register("8.8.8.8");
    assert.equal((await register("1.1.1.1")).status, 201);
  });

  test("a taken username doesn't use a slot", async () => {
    const name = uniqueUsername();
    const body = { username: name, password: "password123" };
    const headers = { [IP_HEADER]: "8.8.4.4" };
    assert.equal((await req("POST", "/v1/auth/register", { body, headers })).status, 201);
    assert.equal((await req("POST", "/v1/auth/register", { body, headers })).status, 409);
    assert.equal((await register("8.8.4.4")).status, 201, "the 409 must not have counted");
  });

  test("never caps an internal or unknown IP (a wrong proxy setting must not stop all sign-ups)", async () => {
    for (let i = 0; i < 4; i++) assert.equal((await register("10.0.0.7")).status, 201);
    delete process.env.LUMO_CLIENT_IP_HEADER;
    for (let i = 0; i < 3; i++) {
      const res = await req("POST", "/v1/auth/register", { body: { username: uniqueUsername(), password: "password123" } });
      assert.equal(res.status, 201);
    }
  });

  test("LUMO_SIGNUP_IP_DAILY_LIMIT=0 turns the cap off", async () => {
    process.env.LUMO_SIGNUP_IP_DAILY_LIMIT = "0";
    for (let i = 0; i < 4; i++) assert.equal((await register("9.9.9.9")).status, 201);
  });
});

describe("GitHub sign-in — per-IP daily cap", () => {
  beforeEach(() => {
    process.env.LUMO_GITHUB_CLIENT_ID = "test-client-id";
    process.env.LUMO_GITHUB_CLIENT_SECRET = "test-client-secret";
    githubOauth.exchangeCode = async () => "gh-access-token";
  });

  test("a new GitHub account counts; past the cap it goes back to login with error=signup_limited", async () => {
    await register("4.4.4.4");
    const first = await githubCallback("4.4.4.4", "770001");
    assert.match(first, /#\/oauth\/github\?code=/);
    const refused = await githubCallback("4.4.4.4", "770002");
    assert.match(refused, /#\/login\?error=signup_limited$/);
  });

  test("signing in to an existing GitHub account is never capped", async () => {
    assert.match(await githubCallback("5.5.5.5", "770010"), /#\/oauth\/github\?code=/);
    await register("5.5.5.5");
    // The cap is used up, but this GitHub account already exists.
    assert.match(await githubCallback("5.5.5.5", "770010"), /#\/oauth\/github\?code=/);
  });
});

describe("lib/signupLimit", () => {
  test("a new UTC day starts a new count", async () => {
    const today = new Date("2026-12-14T23:59:00Z");
    assert.equal((await takeSignupSlot("6.6.6.6", today)).ok, true);
    assert.equal((await takeSignupSlot("6.6.6.6", today)).ok, true);
    const refused = await takeSignupSlot("6.6.6.6", today);
    assert.deepEqual(refused, { ok: false, retryAfterSec: 60 });
    assert.equal((await takeSignupSlot("6.6.6.6", new Date("2026-12-15T00:00:01Z"))).ok, true);
  });

  test("parallel attempts can't go over the cap", async () => {
    const results = await Promise.all(Array.from({ length: 6 }, () => takeSignupSlot("7.7.7.7")));
    assert.equal(results.filter((r) => r.ok).length, 2);
  });

  test("stores a hash, never the address", async () => {
    await takeSignupSlot("8.8.8.8");
    const { query } = await import("../../db/client.js");
    const rows = await query<{ ip_hash: string }>("SELECT ip_hash FROM signup_ip_daily");
    assert.ok(rows.length > 0);
    for (const r of rows) assert.ok(!r.ip_hash.includes("8.8.8.8") && /^[0-9a-f]{64}$/.test(r.ip_hash));
  });

  test("default and bad values fall back to 10", () => {
    delete process.env.LUMO_SIGNUP_IP_DAILY_LIMIT;
    assert.equal(signupIpDailyLimit(), 10);
    process.env.LUMO_SIGNUP_IP_DAILY_LIMIT = "abc";
    assert.equal(signupIpDailyLimit(), 10);
    assert.equal(secondsUntilUtcMidnight(new Date("2026-12-14T00:00:00Z")), 86_400);
  });
});
