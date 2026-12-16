/**
 * API · Deleting the account needs proof that the caller is the owner
 *   DELETE /v1/user                     { password } | { code } | { github_code }
 *   POST   /v1/account/reauth/send-code
 *   POST   /v1/account/reauth/github-start
 *   GET    /v1/auth/github/callback     (reauth purpose)
 *
 * GitHub's HTTP layer is mocked through the `githubOauth` seam.
 */
import { test, describe, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { req, setupDb, uniqueEmail, uniqueUsername } from "../helpers/index.js";
import { githubOauth } from "../../lib/githubOauth.js";
import { drainOutbox } from "../../lib/email.js";
import { execute, queryOne } from "../../db/client.js";
import { bindEmail, bindGithub } from "../../lib/identities.js";

const realExchange = githubOauth.exchangeCode;
const realFetchUser = githubOauth.fetchGithubUser;
let ghSeq = 910000;

function param(location: string | null, key: string): string | null {
  const m = location?.match(new RegExp(`[?&]${key}=([^&]+)`));
  return m ? decodeURIComponent(m[1]) : null;
}

async function user(prefix = "delra") {
  const { status, body } = await req("POST", "/v1/auth/register", {
    body: { username: uniqueUsername(prefix), password: "password123" },
  });
  assert.equal(status, 201);
  return { userId: body.user.id as string, token: body.token as string };
}

/** An account as if made through GitHub: no password, GitHub bound. */
async function githubOnlyUser(prefix = "delgh") {
  const u = await user(prefix);
  await execute("UPDATE users SET password_set = 0 WHERE id = :id", { id: u.userId });
  const gid = String(ghSeq++);
  await bindGithub(u.userId, gid, `octo${gid}`);
  return { ...u, gid };
}

function githubAs(id: string) {
  githubOauth.exchangeCode = async () => "fake-access-token";
  githubOauth.fetchGithubUser = async () => ({ id, login: `octo${id}` });
}

async function githubReauthCode(token: string): Promise<string> {
  const start = await req("POST", "/v1/account/reauth/github-start", { token });
  assert.equal(start.status, 200, JSON.stringify(start.body));
  const state = param(start.body.url, "state");
  const cb = await req("GET", `/v1/auth/github/callback?code=abc&state=${state}`);
  assert.equal(cb.status, 302);
  const location = cb.headers.get("location") ?? "";
  assert.match(location, /#\/account\?githubReauth=/);
  const code = param(location, "githubReauth");
  assert.ok(code && code !== "error", location);
  return code!;
}

async function gone(userId: string): Promise<boolean> {
  return !(await queryOne("SELECT id FROM users WHERE id = :id", { id: userId }));
}

before(async () => {
  await setupDb();
});

beforeEach(() => {
  drainOutbox();
  process.env.LUMO_GITHUB_CLIENT_ID = "test-client-id";
  process.env.LUMO_GITHUB_CLIENT_SECRET = "test-client-secret";
});

after(() => {
  githubOauth.exchangeCode = realExchange;
  githubOauth.fetchGithubUser = realFetchUser;
  delete process.env.LUMO_GITHUB_CLIENT_ID;
  delete process.env.LUMO_GITHUB_CLIENT_SECRET;
});

describe("deleting the account needs re-authentication", () => {
  test("a session alone can't delete the account", async () => {
    const u = await user();
    const r = await req("DELETE", "/v1/user", { token: u.token });
    assert.equal(r.status, 400);
    assert.equal(await gone(u.userId), false);
  });

  test("a wrong password is refused and nothing is deleted", async () => {
    const u = await user();
    const r = await req("DELETE", "/v1/user", { token: u.token, body: { password: "not-the-password" } });
    assert.equal(r.status, 403);
    assert.equal(r.body.error.code, "REAUTH_FAILED");
    assert.equal(await gone(u.userId), false);
  });

  test("two kinds of proof at once are refused", async () => {
    const u = await user();
    const r = await req("DELETE", "/v1/user", { token: u.token, body: { password: "password123", code: "123456" } });
    assert.equal(r.status, 400);
    assert.equal(await gone(u.userId), false);
  });

  test("the right password deletes the account", async () => {
    const u = await user();
    const r = await req("DELETE", "/v1/user", { token: u.token, body: { password: "password123" } });
    assert.equal(r.status, 200);
    assert.equal(await gone(u.userId), true);
  });

  test("an account without a password confirms with a code sent to its email", async () => {
    const u = await githubOnlyUser("delcode");
    const email = uniqueEmail("delcode");
    await bindEmail(u.userId, email);

    const noPw = await req("DELETE", "/v1/user", { token: u.token, body: { password: "password123" } });
    assert.equal(noPw.status, 400, "a password can't be used when the account has none");

    const sent = await req("POST", "/v1/account/reauth/send-code", { token: u.token });
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    const mails = drainOutbox();
    assert.equal(mails.length, 1);
    assert.equal(mails[0].to, email);
    assert.match(mails[0].text, /删除/);
    const code = /\b(\d{6})\b/.exec(mails[0].subject)?.[1];
    assert.ok(code);

    const wrong = await req("DELETE", "/v1/user", { token: u.token, body: { code: code === "000000" ? "111111" : "000000" } });
    assert.equal(wrong.status, 403);
    assert.equal(await gone(u.userId), false);

    const ok = await req("DELETE", "/v1/user", { token: u.token, body: { code } });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(await gone(u.userId), true);
  });

  test("a code for binding an email doesn't confirm a delete", async () => {
    const u = await user("delbind");
    const email = uniqueEmail("delbind");
    const s = await req("POST", "/v1/account/email/send-code", { token: u.token, body: { email } });
    assert.equal(s.status, 200);
    const code = /\b(\d{6})\b/.exec(drainOutbox()[0].subject)?.[1];
    const r = await req("DELETE", "/v1/user", { token: u.token, body: { code } });
    assert.equal(r.status, 400, "no verified email yet, so a code can't be used");
    assert.equal(await gone(u.userId), false);
  });

  test("send-code needs a verified email", async () => {
    const u = await user("delnomail");
    const r = await req("POST", "/v1/account/reauth/send-code", { token: u.token });
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, "NOT_ENABLED");
  });

  test("an account with only GitHub confirms by signing in to that GitHub again", async () => {
    const u = await githubOnlyUser("delghok");
    githubAs(u.gid);
    const code = await githubReauthCode(u.token);

    // The confirmation can't bind GitHub through the link flow.
    const asLink = await req("POST", "/v1/account/identities/github/link-finish", { token: u.token, body: { code } });
    assert.equal(asLink.status, 400);

    const r = await req("DELETE", "/v1/user", { token: u.token, body: { github_code: code } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(await gone(u.userId), true);
  });

  test("signing in to a different GitHub account doesn't count", async () => {
    const u = await githubOnlyUser("delghother");
    githubAs(String(ghSeq++));
    const code = await githubReauthCode(u.token);
    const r = await req("DELETE", "/v1/user", { token: u.token, body: { github_code: code } });
    assert.equal(r.status, 403);
    assert.equal(r.body.error.code, "REAUTH_FAILED");
    assert.equal(await gone(u.userId), false);
  });

  test("another account can't use someone's GitHub confirmation, and it works once", async () => {
    const a = await githubOnlyUser("delgha");
    const b = await githubOnlyUser("delghb");
    githubAs(a.gid);
    const code = await githubReauthCode(a.token);
    const stolen = await req("DELETE", "/v1/user", { token: b.token, body: { github_code: code } });
    assert.equal(stolen.status, 403);
    assert.equal(await gone(b.userId), false);
  });

  test("an old GitHub confirmation has expired", async () => {
    const u = await githubOnlyUser("delghold");
    githubAs(u.gid);
    const code = await githubReauthCode(u.token);
    await execute("UPDATE github_link_handoffs SET created_at = :t WHERE code = :c", {
      t: new Date(Date.now() - 11 * 60_000).toISOString(),
      c: code,
    });
    const r = await req("DELETE", "/v1/user", { token: u.token, body: { github_code: code } });
    assert.equal(r.status, 403);
    assert.equal(await gone(u.userId), false);
  });

  test("a link code can't confirm a delete", async () => {
    const u = await user("dellink");
    const gid = String(ghSeq++);
    githubAs(gid);
    const start = await req("POST", "/v1/account/identities/github/link-start", { token: u.token });
    const state = param(start.body.url, "state");
    const cb = await req("GET", `/v1/auth/github/callback?code=abc&state=${state}`);
    const code = param(cb.headers.get("location"), "githubLink")!;
    await bindGithub(u.userId, gid, `octo${gid}`);
    const r = await req("DELETE", "/v1/user", { token: u.token, body: { github_code: code } });
    assert.equal(r.status, 403);
    assert.equal(await gone(u.userId), false);
  });
});
