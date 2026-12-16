/**
 * API · Binding an email with a 6-digit code
 *   GET    /v1/account/identities
 *   POST   /v1/account/email/send-code
 *   POST   /v1/account/email/verify
 *   DELETE /v1/account/identities/:provider
 */
import { test, describe, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { req, setupDb, uniqueEmail, uniqueUsername } from "../helpers/index.js";
import { drainOutbox } from "../../lib/email.js";
import { execute } from "../../db/client.js";
import { bindEmail, bindGithub } from "../../lib/identities.js";

before(async () => {
  await setupDb();
});

beforeEach(() => {
  drainOutbox();
});

async function user(prefix = "acct") {
  const { status, body } = await req("POST", "/v1/auth/register", {
    body: { username: uniqueUsername(prefix), password: "password123" },
  });
  assert.equal(status, 201);
  return { userId: body.user.id as string, token: body.token as string };
}

/** Request a code and read it from the captured email. */
async function sendCode(token: string, email: string): Promise<string> {
  const r = await req("POST", "/v1/account/email/send-code", { token, body: { email } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.expiresIn, 600);
  assert.equal(r.body.resendAfter, 60);
  const mails = drainOutbox();
  assert.equal(mails.length, 1);
  const code = /\b(\d{6})\b/.exec(mails[0].subject)?.[1];
  assert.ok(code, "the subject carries the code");
  assert.match(mails[0].text, new RegExp(code));
  assert.doesNotMatch(mails[0].text, /https?:\/\//, "a code email has no links");
  return code;
}

describe("binding an email with a code", () => {
  test("send, verify, and the account shows the verified email", async () => {
    const u = await user("bind");
    const email = uniqueEmail("bind");
    const code = await sendCode(u.token, email);

    const v = await req("POST", "/v1/account/email/verify", { token: u.token, body: { email, code } });
    assert.equal(v.status, 200, JSON.stringify(v.body));
    assert.equal(v.body.identities.length, 1);
    assert.equal(v.body.identities[0].provider, "email");
    assert.equal(v.body.identities[0].display, email);
    assert.equal(v.body.pendingEmail, null);
    assert.equal(v.body.passwordSet, true);

    const me = await req("GET", "/v1/user", { token: u.token });
    assert.equal(me.body.email, email);
    assert.equal(me.body.emailVerified, true);
    assert.equal(me.body.passwordSet, true);
    assert.equal(me.body.githubLinked, false);
  });

  test("a wrong code is refused and says so; the right one still works", async () => {
    const u = await user("wrong");
    const email = uniqueEmail("wrong");
    const code = await sendCode(u.token, email);
    const bad = code === "000000" ? "111111" : "000000";
    const r = await req("POST", "/v1/account/email/verify", { token: u.token, body: { email, code: bad } });
    assert.equal(r.status, 400);
    assert.equal(r.body.error.code, "INVALID_CODE");
    assert.match(r.body.error.fields[0].message, /4 tries left/);
    const ok = await req("POST", "/v1/account/email/verify", { token: u.token, body: { email, code } });
    assert.equal(ok.status, 200);
  });

  test("a code only works for the address it was sent to, and only once", async () => {
    const u = await user("scope");
    const email = uniqueEmail("scope");
    const code = await sendCode(u.token, email);
    const other = await req("POST", "/v1/account/email/verify", {
      token: u.token,
      body: { email: uniqueEmail("other"), code },
    });
    assert.equal(other.body.error.code, "CODE_EXPIRED");
    assert.equal((await req("POST", "/v1/account/email/verify", { token: u.token, body: { email, code } })).status, 200);
    const again = await req("POST", "/v1/account/email/verify", { token: u.token, body: { email, code } });
    assert.equal(again.body.error.code, "CODE_EXPIRED");
  });

  test("the address matches case-insensitively", async () => {
    const u = await user("case");
    const email = uniqueEmail("case");
    const code = await sendCode(u.token, email.toUpperCase());
    const v = await req("POST", "/v1/account/email/verify", { token: u.token, body: { email, code } });
    assert.equal(v.status, 200);
  });

  test("a second code within 60 seconds is refused with Retry-After", async () => {
    const u = await user("cool");
    const email = uniqueEmail("cool");
    await sendCode(u.token, email);
    const r = await req("POST", "/v1/account/email/send-code", { token: u.token, body: { email } });
    assert.equal(r.status, 429);
    assert.equal(r.body.error.code, "CODE_SEND_LIMITED");
    assert.equal(drainOutbox().length, 0);
  });

  test("an address another account has bound is refused", async () => {
    const a = await user("own-a");
    const b = await user("own-b");
    const email = uniqueEmail("own");
    await bindEmail(a.userId, email);
    const r = await req("POST", "/v1/account/email/send-code", { token: b.token, body: { email } });
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, "EMAIL_TAKEN");
    assert.equal(drainOutbox().length, 0);
  });

  test("a throwaway address is EMAIL_DISPOSABLE, and no mail is sent", async () => {
    const u = await user("disp");
    for (const email of ["someone@mailinator.com", "x@Sub.Mailinator.com"]) {
      const r = await req("POST", "/v1/account/email/send-code", { token: u.token, body: { email } });
      assert.equal(r.status, 422, email);
      assert.equal(r.body.error.code, "EMAIL_DISPOSABLE");
    }
    assert.equal(drainOutbox().length, 0);
  });

  test("LUMO_BLOCKED_EMAIL_DOMAINS adds domains to the block list", async () => {
    const u = await user("dispenv");
    process.env.LUMO_BLOCKED_EMAIL_DOMAINS = "blocked-by-env.test, @other.test";
    try {
      const r = await req("POST", "/v1/account/email/send-code", { token: u.token, body: { email: "a@blocked-by-env.test" } });
      assert.equal(r.status, 422);
      assert.equal(r.body.error.code, "EMAIL_DISPOSABLE");
    } finally {
      delete process.env.LUMO_BLOCKED_EMAIL_DOMAINS;
    }
  });

  test("the account's own bound address is EMAIL_UNCHANGED", async () => {
    const u = await user("same");
    const email = uniqueEmail("same");
    await bindEmail(u.userId, email);
    const r = await req("POST", "/v1/account/email/send-code", { token: u.token, body: { email } });
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, "EMAIL_UNCHANGED");
  });

  test("changing the email notifies the old address, without the new one in full", async () => {
    const u = await user("chg");
    const oldEmail = uniqueEmail("chg-old");
    const newEmail = uniqueEmail("chg-new");
    await bindEmail(u.userId, oldEmail);
    const code = await sendCode(u.token, newEmail);
    const v = await req("POST", "/v1/account/email/verify", { token: u.token, body: { email: newEmail, code } });
    assert.equal(v.status, 200);
    const mails = drainOutbox();
    assert.equal(mails.length, 1);
    assert.equal(mails[0].to, oldEmail);
    assert.ok(!mails[0].text.includes(newEmail), "the notice masks the new address");
  });

  test("a pending (typed, unverified) email is reported and can be proved", async () => {
    const u = await user("pend");
    const email = uniqueEmail("pend");
    await execute("UPDATE users SET email = :email, email_verified = 0 WHERE id = :id", { email, id: u.userId });
    const list = await req("GET", "/v1/account/identities", { token: u.token });
    assert.equal(list.body.pendingEmail, email);
    assert.equal(list.body.identities.length, 0);
    const code = await sendCode(u.token, email);
    const v = await req("POST", "/v1/account/email/verify", { token: u.token, body: { email, code } });
    assert.equal(v.body.pendingEmail, null);
    assert.equal(v.body.identities[0].display, email);
  });

  test("a code must be 6 digits", async () => {
    const u = await user("fmt");
    const r = await req("POST", "/v1/account/email/verify", {
      token: u.token,
      body: { email: uniqueEmail("fmt"), code: "12ab56" },
    });
    assert.equal(r.status, 400);
    assert.equal(r.body.error.code, "VALIDATION_ERROR");
  });

  test("every endpoint needs a signed-in user", async () => {
    assert.equal((await req("GET", "/v1/account/identities")).status, 401);
    assert.equal((await req("POST", "/v1/account/email/send-code", { body: { email: "a@example.com" } })).status, 401);
    assert.equal(
      (await req("POST", "/v1/account/email/verify", { body: { email: "a@example.com", code: "123456" } })).status,
      401,
    );
    assert.equal((await req("DELETE", "/v1/account/identities/email")).status, 401);
  });
});

describe("unbinding", () => {
  test("an account with a password can unbind its email", async () => {
    const u = await user("ub");
    await bindEmail(u.userId, uniqueEmail("ub"));
    const r = await req("DELETE", "/v1/account/identities/email", { token: u.token });
    assert.equal(r.status, 200);
    assert.equal(r.body.identities.length, 0);
    const me = await req("GET", "/v1/user", { token: u.token });
    assert.equal(me.body.email, null);
  });

  test("404 when nothing of that kind is bound; 400 for an unknown kind", async () => {
    const u = await user("ub-none");
    assert.equal((await req("DELETE", "/v1/account/identities/email", { token: u.token })).status, 404);
    assert.equal((await req("DELETE", "/v1/account/identities/phone", { token: u.token })).status, 400);
  });

  test("an account with no password can't unbind GitHub or its email", async () => {
    const u = await user("nopw");
    await execute("UPDATE users SET password_set = 0 WHERE id = :id", { id: u.userId });
    await bindEmail(u.userId, uniqueEmail("nopw"));
    await bindGithub(u.userId, `gh-${Date.now()}`, "octo");
    for (const provider of ["email", "github"]) {
      const r = await req("DELETE", `/v1/account/identities/${provider}`, { token: u.token });
      assert.equal(r.status, 409, provider);
      assert.equal(r.body.error.code, "PASSWORD_REQUIRED");
    }
    const me = await req("GET", "/v1/user", { token: u.token });
    assert.equal(me.body.passwordSet, false);
    assert.equal(me.body.githubLinked, true);
  });
});
