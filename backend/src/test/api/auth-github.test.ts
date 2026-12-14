/**
 * API · GitHub OAuth login (#15)
 *   GET  /v1/auth/github/config    — env-gated capability flag
 *   GET  /v1/auth/github/start     — 501 unconfigured · 302 authorize when set
 *   GET  /v1/auth/github/callback  — state validation · new-vs-existing account
 *   POST /v1/auth/github/exchange  — one-time session handoff (single-use)
 *
 * The GitHub HTTP layer is mocked via the `githubOauth` seam — no real network
 * call is ever made. Env credentials are toggled per test to exercise both the
 * configured and unconfigured paths.
 */
import { test, describe, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { req, setupDb } from "../helpers/index.js";
import { githubOauth } from "../../lib/githubOauth.js";

const CLIENT_ID = "test-client-id";
const CLIENT_SECRET = "test-client-secret";

function enableGithub() {
  process.env.LUMO_GITHUB_CLIENT_ID = CLIENT_ID;
  process.env.LUMO_GITHUB_CLIENT_SECRET = CLIENT_SECRET;
}
function disableGithub() {
  delete process.env.LUMO_GITHUB_CLIENT_ID;
  delete process.env.LUMO_GITHUB_CLIENT_SECRET;
}

/** Extract a query param from a redirect Location (handles the `#` SPA fragment). */
function paramFromLocation(location: string | null, key: string): string | null {
  if (!location) return null;
  const m = location.match(new RegExp(`[?&]${key}=([^&]+)`));
  return m ? decodeURIComponent(m[1]) : null;
}

/** Drive /start and return the minted single-use state plus this browser's cookie. */
async function startLogin(): Promise<{ state: string; cookie: string; setCookie: string }> {
  const res = await req("GET", "/v1/auth/github/start");
  assert.equal(res.status, 302, "start should redirect when configured");
  const state = paramFromLocation(res.headers.get("location"), "state");
  assert.ok(state, "authorize URL must carry a state");
  const setCookie = res.headers.get("set-cookie") ?? "";
  const m = setCookie.match(/lumo_gh_oauth=([^;]+)/);
  assert.ok(m, "start must set the browser-binding cookie");
  return { state: state!, cookie: `lumo_gh_oauth=${m![1]}`, setCookie };
}

/** Start a login and come back to the callback from the same browser. */
async function loginCallback(): Promise<Awaited<ReturnType<typeof req>>> {
  const { state, cookie } = await startLogin();
  return req("GET", `/v1/auth/github/callback?code=abc&state=${state}`, { headers: { cookie } });
}

const realExchange = githubOauth.exchangeCode;
const realFetchUser = githubOauth.fetchGithubUser;

before(async () => {
  await setupDb();
});

after(() => {
  // Restore the real GitHub client + clear env so nothing leaks past this file.
  githubOauth.exchangeCode = realExchange;
  githubOauth.fetchGithubUser = realFetchUser;
  disableGithub();
});

describe("GET /v1/auth/github/config", () => {
  test("githubEnabled=false when the server has no credentials", async () => {
    disableGithub();
    const { status, body } = await req("GET", "/v1/auth/github/config");
    assert.equal(status, 200);
    assert.equal(body.githubEnabled, false);
  });

  test("githubEnabled=true once both env credentials are set", async () => {
    enableGithub();
    const { status, body } = await req("GET", "/v1/auth/github/config");
    assert.equal(status, 200);
    assert.equal(body.githubEnabled, true);
  });
});

describe("GET /v1/auth/github/start", () => {
  test("501 OAUTH_NOT_CONFIGURED when unconfigured", async () => {
    disableGithub();
    const { status, body } = await req("GET", "/v1/auth/github/start");
    assert.equal(status, 501);
    assert.equal(body.error.code, "OAUTH_NOT_CONFIGURED");
  });

  test("302 to the GitHub authorize URL (scope read:user + state) when configured", async () => {
    enableGithub();
    const { status, headers } = await req("GET", "/v1/auth/github/start");
    assert.equal(status, 302);
    const loc = headers.get("location") ?? "";
    assert.ok(loc.startsWith("https://github.com/login/oauth/authorize"), `unexpected authorize URL: ${loc}`);
    assert.match(loc, /scope=read%3Auser/);
    assert.ok(paramFromLocation(loc, "state"), "state param missing");
    assert.match(loc, new RegExp(`client_id=${CLIENT_ID}`));
  });
});

describe("GET /v1/auth/github/callback", () => {
  beforeEach(() => {
    enableGithub();
    githubOauth.exchangeCode = async () => "fake-access-token";
  });

  test("redirects to /login?error=oauth when state is unknown/expired (never a raw JSON page)", async () => {
    // The callback is a browser navigation, so an invalid state must land the
    // user on the login screen, not a bare JSON error body.
    const res = await req("GET", "/v1/auth/github/callback?code=abc&state=bogus-state");
    assert.equal(res.status, 302);
    assert.match(res.headers.get("location") ?? "", /#\/login\?error=oauth/);
  });

  test("/start binds the login to this browser with an HttpOnly, SameSite=Lax cookie", async () => {
    const { setCookie } = await startLogin();
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=Lax/i);
    assert.match(setCookie, /Path=\/v1\/auth\/github/);
    assert.match(setCookie, /Max-Age=600/);
  });

  test("a login callback without the starting browser's cookie is refused (login CSRF)", async () => {
    githubOauth.fetchGithubUser = async () => ({ id: "900900", login: "octoCsrf" });
    const { state, cookie } = await startLogin();
    // The attacker's link opened in a victim's browser: no cookie.
    const noCookie = await req("GET", `/v1/auth/github/callback?code=abc&state=${state}`);
    assert.equal(noCookie.status, 302);
    assert.match(noCookie.headers.get("location") ?? "", /#\/login\?error=oauth$/);
    // The state is spent, so the attacker can't use it afterwards either.
    const replay = await req("GET", `/v1/auth/github/callback?code=abc&state=${state}`, { headers: { cookie } });
    assert.match(replay.headers.get("location") ?? "", /#\/login\?error=oauth$/);
  });

  test("a login callback carrying another browser's cookie is refused", async () => {
    githubOauth.fetchGithubUser = async () => ({ id: "900901", login: "octoOther" });
    const mine = await startLogin();
    const other = await startLogin();
    const cb = await req("GET", `/v1/auth/github/callback?code=abc&state=${mine.state}`, { headers: { cookie: other.cookie } });
    assert.match(cb.headers.get("location") ?? "", /#\/login\?error=oauth$/);
  });

  test("the callback clears the binding cookie", async () => {
    githubOauth.fetchGithubUser = async () => ({ id: "900902", login: "octoClear" });
    const cb = await loginCallback();
    assert.match(cb.headers.get("location") ?? "", /#\/oauth\/github\?code=/);
    assert.match(cb.headers.get("set-cookie") ?? "", /lumo_gh_oauth=;.*Max-Age=0/i);
  });

  test("new GitHub identity creates an account; the same identity logs back into it", async () => {
    githubOauth.fetchGithubUser = async () => ({ id: "900100", login: "octoNew" });

    // First sign-in → creates the account and hands off a session code.
    const cb1 = await loginCallback();
    assert.equal(cb1.status, 302);
    const handoff1 = paramFromLocation(cb1.headers.get("location"), "code");
    assert.ok(handoff1, "callback must hand off a one-time code");
    assert.match(cb1.headers.get("location") ?? "", /#\/oauth\/github\?code=/);

    const ex1 = await req("POST", "/v1/auth/github/exchange", { body: { code: handoff1 } });
    assert.equal(ex1.status, 200);
    assert.ok(ex1.body.token, "exchange must return a token");
    assert.ok(ex1.body.refreshToken, "exchange must return a refresh token");
    const firstUserId = ex1.body.user.id;
    assert.ok(ex1.body.user.username, "derived username missing");
    assert.equal(ex1.body.user.email, null, "GitHub email is not auto-trusted");
    assert.equal(ex1.body.user.emailVerified, false);

    // Second sign-in with the SAME GitHub id → logs into the SAME account.
    const cb2 = await loginCallback();
    const handoff2 = paramFromLocation(cb2.headers.get("location"), "code");
    const ex2 = await req("POST", "/v1/auth/github/exchange", { body: { code: handoff2 } });
    assert.equal(ex2.status, 200);
    assert.equal(ex2.body.user.id, firstUserId, "same GitHub identity must map to one account");
  });

  test("redirects to /login?error=oauth when the token exchange fails upstream", async () => {
    githubOauth.exchangeCode = async () => {
      throw new Error("boom");
    };
    githubOauth.fetchGithubUser = async () => ({ id: "900199", login: "shouldNotRun" });
    const cb = await loginCallback();
    assert.equal(cb.status, 302);
    assert.match(cb.headers.get("location") ?? "", /#\/login\?error=oauth/);
  });
});

describe("POST /v1/auth/github/exchange", () => {
  beforeEach(() => {
    enableGithub();
    githubOauth.exchangeCode = async () => "fake-access-token";
    githubOauth.fetchGithubUser = async () => ({ id: "900200", login: "octoExch" });
  });

  test("a handoff code is single-use", async () => {
    const cb = await loginCallback();
    const handoff = paramFromLocation(cb.headers.get("location"), "code");

    const first = await req("POST", "/v1/auth/github/exchange", { body: { code: handoff } });
    assert.equal(first.status, 200);

    const second = await req("POST", "/v1/auth/github/exchange", { body: { code: handoff } });
    assert.equal(second.status, 400, "a consumed handoff must be rejected");
    assert.equal(second.body.error.code, "OAUTH_STATE_INVALID");
  });

  test("400 for an unknown handoff code", async () => {
    const { status, body } = await req("POST", "/v1/auth/github/exchange", { body: { code: "nope-nope" } });
    assert.equal(status, 400);
    assert.equal(body.error.code, "OAUTH_STATE_INVALID");
  });
});

describe("githubOauth.configStatus (startup log summary)", () => {
  const NAMES = [
    "LUMO_GITHUB_CLIENT_ID",
    "LUMO_GITHUB_CLIENT_SECRET",
    "LUMO_GITHUB_CALLBACK_URL",
    "GITHUB_CLIENT_ID",
    "GITHUB_CLIENT_SECRET",
    "GITHUB_CALLBACK_URL",
  ];
  let saved: Record<string, string | undefined> = {};
  beforeEach(() => {
    saved = Object.fromEntries(NAMES.map((n) => [n, process.env[n]]));
    for (const n of NAMES) delete process.env[n];
  });
  after(() => {
    for (const n of NAMES) {
      if (saved[n] === undefined) delete process.env[n];
      else process.env[n] = saved[n];
    }
    disableGithub();
  });

  test("all three set → enabled, nothing missing", () => {
    enableGithub();
    process.env.LUMO_GITHUB_CALLBACK_URL = "https://api.example.com/v1/auth/github/callback";
    const s = githubOauth.configStatus();
    assert.equal(s.enabled, true);
    assert.deepEqual(s.missing, []);
    assert.deepEqual(s.ignoredLookalikes, []);
  });

  test("nothing set → disabled, lists all three names", () => {
    const s = githubOauth.configStatus();
    assert.equal(s.enabled, false);
    assert.deepEqual(s.missing, [
      "LUMO_GITHUB_CLIENT_ID",
      "LUMO_GITHUB_CLIENT_SECRET",
      "LUMO_GITHUB_CALLBACK_URL",
    ]);
  });

  test("blank values count as missing", () => {
    process.env.LUMO_GITHUB_CLIENT_ID = "   ";
    process.env.LUMO_GITHUB_CLIENT_SECRET = CLIENT_SECRET;
    const s = githubOauth.configStatus();
    assert.equal(s.enabled, false);
    assert.ok(s.missing.includes("LUMO_GITHUB_CLIENT_ID"));
  });

  test("unprefixed GITHUB_* names are reported as ignored look-alikes", () => {
    process.env.GITHUB_CLIENT_ID = CLIENT_ID;
    process.env.GITHUB_CLIENT_SECRET = CLIENT_SECRET;
    const s = githubOauth.configStatus();
    assert.equal(s.enabled, false, "unprefixed names must not enable the login");
    assert.deepEqual(s.ignoredLookalikes, ["GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET"]);
  });

  test("never returns a configured value", () => {
    enableGithub();
    const s = JSON.stringify(githubOauth.configStatus());
    assert.ok(!s.includes(CLIENT_ID) && !s.includes(CLIENT_SECRET));
  });
});
