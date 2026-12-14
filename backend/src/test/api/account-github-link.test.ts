/**
 * API · Binding GitHub from the account page, and a first password
 *   POST /v1/account/identities/github/link-start
 *   GET  /v1/auth/github/callback        (link purpose)
 *   POST /v1/account/identities/github/link-finish
 *   POST /v1/account/password/set
 *
 * GitHub's HTTP layer is mocked through the `githubOauth` seam.
 */
import { test, describe, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { req, setupDb, uniqueUsername } from "../helpers/index.js";
import { githubOauth } from "../../lib/githubOauth.js";
import { execute, queryOne } from "../../db/client.js";
import { bindGithub } from "../../lib/identities.js";
import { app } from "../../app.js";

const realExchange = githubOauth.exchangeCode;
const realFetchUser = githubOauth.fetchGithubUser;
let ghSeq = 700000;

function enableGithub() {
  process.env.LUMO_GITHUB_CLIENT_ID = "test-client-id";
  process.env.LUMO_GITHUB_CLIENT_SECRET = "test-client-secret";
}
function disableGithub() {
  delete process.env.LUMO_GITHUB_CLIENT_ID;
  delete process.env.LUMO_GITHUB_CLIENT_SECRET;
}
function param(location: string | null, key: string): string | null {
  const m = location?.match(new RegExp(`[?&]${key}=([^&]+)`));
  return m ? decodeURIComponent(m[1]) : null;
}

async function user(prefix = "ghl") {
  const { status, body } = await req("POST", "/v1/auth/register", {
    body: { username: uniqueUsername(prefix), password: "password123" },
  });
  assert.equal(status, 201);
  return { userId: body.user.id as string, token: body.token as string };
}

/** Pretend GitHub signs in as this account on the next callback. */
function githubAs(id: string, login = `octo${id}`) {
  githubOauth.exchangeCode = async () => "fake-access-token";
  githubOauth.fetchGithubUser = async () => ({ id, login });
}

/** link-start → callback; returns the parked code from the redirect. */
async function startAndCallback(token: string): Promise<string> {
  const start = await req("POST", "/v1/account/identities/github/link-start", { token });
  assert.equal(start.status, 200, JSON.stringify(start.body));
  const state = param(start.body.url, "state");
  assert.ok(state);
  const cb = await req("GET", `/v1/auth/github/callback?code=abc&state=${state}`);
  assert.equal(cb.status, 302);
  const location = cb.headers.get("location") ?? "";
  assert.match(location, /#\/account\?githubLink=/);
  const code = param(location, "githubLink");
  assert.ok(code && code !== "error", location);
  return code!;
}

before(async () => {
  await setupDb();
});

after(() => {
  githubOauth.exchangeCode = realExchange;
  githubOauth.fetchGithubUser = realFetchUser;
  disableGithub();
});

beforeEach(() => {
  enableGithub();
});

describe("Linking GitHub from the account page", () => {
  test("start → GitHub → finish binds GitHub to the account that started it", async () => {
    const u = await user();
    const gid = String(ghSeq++);
    githubAs(gid, "octoLinker");
    const code = await startAndCallback(u.token);

    const fin = await req("POST", "/v1/account/identities/github/link-finish", { token: u.token, body: { code } });
    assert.equal(fin.status, 200, JSON.stringify(fin.body));
    const gh = fin.body.identities.find((i: { provider: string }) => i.provider === "github");
    assert.equal(gh.display, "octoLinker");

    const row = await queryOne<{ github_user_id: string }>("SELECT github_user_id FROM users WHERE id = :id", { id: u.userId });
    assert.equal(row?.github_user_id, gid);
    const me = await req("GET", "/v1/user", { token: u.token });
    assert.equal(me.body.githubLinked, true);

    // The parked code is single-use.
    const again = await req("POST", "/v1/account/identities/github/link-finish", { token: u.token, body: { code } });
    assert.equal(again.status, 400);
    assert.equal(again.body.error.code, "OAUTH_STATE_INVALID");
  });

  test("another account can't claim a link it didn't start", async () => {
    const a = await user("gha");
    const b = await user("ghb");
    githubAs(String(ghSeq++));
    const code = await startAndCallback(a.token);

    const stolen = await req("POST", "/v1/account/identities/github/link-finish", { token: b.token, body: { code } });
    assert.equal(stolen.status, 400);
    assert.equal(stolen.body.error.code, "OAUTH_STATE_INVALID");
    // …and A can still claim it.
    const ok = await req("POST", "/v1/account/identities/github/link-finish", { token: a.token, body: { code } });
    assert.equal(ok.status, 200);
  });

  test("a GitHub account bound elsewhere is refused with GITHUB_ALREADY_LINKED", async () => {
    const owner = await user("gho");
    const other = await user("ght");
    const gid = String(ghSeq++);
    await bindGithub(owner.userId, gid, "taken");
    githubAs(gid);
    const code = await startAndCallback(other.token);
    const res = await req("POST", "/v1/account/identities/github/link-finish", { token: other.token, body: { code } });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, "GITHUB_ALREADY_LINKED");
  });

  test("an expired parked code is refused", async () => {
    const u = await user();
    githubAs(String(ghSeq++));
    const code = await startAndCallback(u.token);
    await execute("UPDATE github_link_handoffs SET created_at = :old WHERE code = :code", {
      old: new Date(Date.now() - 11 * 60_000).toISOString(),
      code,
    });
    const res = await req("POST", "/v1/account/identities/github/link-finish", { token: u.token, body: { code } });
    assert.equal(res.status, 400);
  });

  test("link-start refuses an account that already has GitHub, and needs a session", async () => {
    const u = await user();
    await bindGithub(u.userId, String(ghSeq++), "mine");
    const res = await req("POST", "/v1/account/identities/github/link-start", { token: u.token });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, "GITHUB_ALREADY_LINKED");
    const anon = await req("POST", "/v1/account/identities/github/link-start");
    assert.equal(anon.status, 401);
  });

  test("link-start is 501 when GitHub isn't configured", async () => {
    disableGithub();
    const u = await user();
    const res = await req("POST", "/v1/account/identities/github/link-start", { token: u.token });
    assert.equal(res.status, 501);
  });

  test("a failed GitHub exchange sends the browser back to the account page with an error", async () => {
    const u = await user();
    const start = await req("POST", "/v1/account/identities/github/link-start", { token: u.token });
    githubOauth.exchangeCode = async () => {
      throw new Error("upstream");
    };
    const cb = await req("GET", `/v1/auth/github/callback?code=abc&state=${param(start.body.url, "state")}`);
    assert.equal(cb.status, 302);
    assert.match(cb.headers.get("location") ?? "", /#\/account\?githubLink=error$/);
  });

  test("a login state still signs in, not links", async () => {
    githubAs(String(ghSeq++), "plainLogin");
    const start = await req("GET", "/v1/auth/github/start");
    const cookie = (start.headers.get("set-cookie") ?? "").split(";")[0];
    const cb = await req("GET", `/v1/auth/github/callback?code=abc&state=${param(start.headers.get("location"), "state")}`, { headers: { cookie } });
    assert.match(cb.headers.get("location") ?? "", /#\/oauth\/github\?code=/);
  });

  test("the old POST /v1/auth/github/link is gone", async () => {
    const u = await user();
    const res = await app.request("/v1/auth/github/link?code=abc&state=x", {
      method: "POST",
      headers: { Authorization: `Bearer ${u.token}` },
    });
    assert.equal(res.status, 404);
  });
});

describe("POST /v1/account/password/set", () => {
  test("gives a GitHub-made account its first password, which then signs in", async () => {
    const u = await user("nopw");
    await execute("UPDATE users SET password_set = 0 WHERE id = :id", { id: u.userId });
    const set = await req("POST", "/v1/account/password/set", {
      token: u.token,
      body: { new_password: "brand-new-pass-1" },
    });
    assert.equal(set.status, 200, JSON.stringify(set.body));
    const me = await req("GET", "/v1/user", { token: u.token });
    assert.equal(me.body.passwordSet, true);
    const row = await queryOne<{ username: string }>("SELECT username FROM users WHERE id = :id", { id: u.userId });
    const signin = await req("POST", "/v1/auth/signin", {
      body: { username: row!.username, password: "brand-new-pass-1" },
    });
    assert.equal(signin.status, 200);
  });

  test("refuses an account that already has a password", async () => {
    const u = await user("haspw");
    const res = await req("POST", "/v1/account/password/set", {
      token: u.token,
      body: { new_password: "another-pass-123" },
    });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, "PASSWORD_ALREADY_SET");
  });

  test("enforces the password rules", async () => {
    const u = await user("weak");
    await execute("UPDATE users SET password_set = 0 WHERE id = :id", { id: u.userId });
    const res = await req("POST", "/v1/account/password/set", { token: u.token, body: { new_password: "short" } });
    assert.equal(res.status, 400);
  });
});
