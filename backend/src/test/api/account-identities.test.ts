/**
 * API · Account identities + verification codes (account binding groundwork)
 *   lib/verificationCode — 6-digit codes: TTL, attempts, single use, send limits
 *   lib/identities       — verified email / GitHub bindings and their mirrors
 *   POST /v1/auth/forgot-password — only a VERIFIED email gets a reset link
 *   migration            — password_set, identity backfill
 */
import { test, describe, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { req, setupDb, uniqueEmail, uniqueUsername, newUserWithToken } from "../helpers/index.js";
import { drainOutbox } from "../../lib/email.js";
import { queryOne, execute } from "../../db/client.js";
import {
  issueCode,
  verifyCode,
  CODE_MAX_ATTEMPTS,
  CODE_TTL_MS,
  RESEND_COOLDOWN_MS,
  MAX_SENDS_PER_USER_PER_HOUR,
  MAX_SENDS_PER_TARGET_PER_DAY,
} from "../../lib/verificationCode.js";
import {
  bindEmail,
  bindGithub,
  findOwner,
  getIdentity,
  listIdentities,
  normalizeEmail,
  unbind,
} from "../../lib/identities.js";
import { runMigrations } from "../../db/migrate.js";

before(async () => {
  await setupDb();
});

beforeEach(() => {
  drainOutbox();
});

/** A registered account with no email bound. */
async function bareUser(prefix = "idn") {
  const username = uniqueUsername(prefix);
  const { status, body } = await req("POST", "/v1/auth/register", { body: { username, password: "password123" } });
  assert.equal(status, 201);
  return { userId: body.user.id as string, token: body.token as string, username };
}

function wrongCode(code: string): string {
  return code === "000000" ? "111111" : "000000";
}

describe("verification codes", () => {
  test("a fresh code is 6 digits and verifies once", async () => {
    const u = await bareUser("vc-ok");
    const target = uniqueEmail("vc-ok");
    const issued = await issueCode({ userId: u.userId, purpose: "bind_email", channel: "email", target });
    assert.ok(issued.ok);
    if (!issued.ok) return;
    assert.match(issued.code, /^\d{6}$/);
    assert.equal(issued.expiresIn, CODE_TTL_MS / 1000);

    const ok = await verifyCode({ userId: u.userId, purpose: "bind_email", target, code: issued.code });
    assert.deepEqual(ok, { ok: true });
    const again = await verifyCode({ userId: u.userId, purpose: "bind_email", target, code: issued.code });
    assert.equal(again.ok, false, "a code is single use");
  });

  test("the code is never stored in plain text", async () => {
    const u = await bareUser("vc-hash");
    const target = uniqueEmail("vc-hash");
    const issued = await issueCode({ userId: u.userId, purpose: "bind_email", channel: "email", target });
    assert.ok(issued.ok);
    if (!issued.ok) return;
    const row = await queryOne<{ code_hash: string }>("SELECT code_hash FROM verification_codes WHERE id = :id", {
      id: issued.id,
    });
    assert.ok(row);
    assert.notEqual(row!.code_hash, issued.code);
    assert.ok(!row!.code_hash.includes(issued.code));
  });

  test("wrong codes count down, and the last wrong try burns the code", async () => {
    const u = await bareUser("vc-bad");
    const target = uniqueEmail("vc-bad");
    const issued = await issueCode({ userId: u.userId, purpose: "bind_email", channel: "email", target });
    assert.ok(issued.ok);
    if (!issued.ok) return;
    const bad = wrongCode(issued.code);
    for (let i = 1; i < CODE_MAX_ATTEMPTS; i++) {
      const r = await verifyCode({ userId: u.userId, purpose: "bind_email", target, code: bad });
      assert.deepEqual(r, { ok: false, reason: "invalid", attemptsLeft: CODE_MAX_ATTEMPTS - i });
    }
    const last = await verifyCode({ userId: u.userId, purpose: "bind_email", target, code: bad });
    assert.deepEqual(last, { ok: false, reason: "too_many_attempts" });
    // Even the right code no longer works.
    const right = await verifyCode({ userId: u.userId, purpose: "bind_email", target, code: issued.code });
    assert.equal(right.ok, false);
  });

  test("an expired code is rejected", async () => {
    const u = await bareUser("vc-exp");
    const target = uniqueEmail("vc-exp");
    const t0 = Date.now();
    const issued = await issueCode({ userId: u.userId, purpose: "bind_email", channel: "email", target }, t0);
    assert.ok(issued.ok);
    if (!issued.ok) return;
    const r = await verifyCode(
      { userId: u.userId, purpose: "bind_email", target, code: issued.code },
      t0 + CODE_TTL_MS + 1,
    );
    assert.deepEqual(r, { ok: false, reason: "expired" });
  });

  test("a code only works for the address it was sent to", async () => {
    const u = await bareUser("vc-target");
    const target = uniqueEmail("vc-target");
    const issued = await issueCode({ userId: u.userId, purpose: "bind_email", channel: "email", target });
    assert.ok(issued.ok);
    if (!issued.ok) return;
    const r = await verifyCode({
      userId: u.userId,
      purpose: "bind_email",
      target: uniqueEmail("other"),
      code: issued.code,
    });
    assert.deepEqual(r, { ok: false, reason: "not_found" });
  });

  test("60 s cooldown per address, and a new code voids the older one", async () => {
    const u = await bareUser("vc-cool");
    const target = uniqueEmail("vc-cool");
    const t0 = Date.now();
    const first = await issueCode({ userId: u.userId, purpose: "bind_email", channel: "email", target }, t0);
    assert.ok(first.ok);
    const tooSoon = await issueCode({ userId: u.userId, purpose: "bind_email", channel: "email", target }, t0 + 1000);
    assert.equal(tooSoon.ok, false);
    if (!tooSoon.ok) {
      assert.equal(tooSoon.reason, "cooldown");
      assert.ok(tooSoon.retryAfter > 0 && tooSoon.retryAfter <= RESEND_COOLDOWN_MS / 1000);
    }
    const second = await issueCode(
      { userId: u.userId, purpose: "bind_email", channel: "email", target },
      t0 + RESEND_COOLDOWN_MS + 1,
    );
    assert.ok(second.ok && first.ok);
    if (!first.ok || !second.ok) return;
    if (first.code !== second.code) {
      const old = await verifyCode(
        { userId: u.userId, purpose: "bind_email", target, code: first.code },
        t0 + RESEND_COOLDOWN_MS + 2,
      );
      assert.equal(old.ok, false, "the older code is void once a new one is sent");
    }
    const fresh = await verifyCode(
      { userId: u.userId, purpose: "bind_email", target, code: second.code },
      t0 + RESEND_COOLDOWN_MS + 2,
    );
    assert.deepEqual(fresh, { ok: true });
  });

  test("an account can send at most 5 codes an hour", async () => {
    const u = await bareUser("vc-hour");
    const t0 = Date.now();
    for (let i = 0; i < MAX_SENDS_PER_USER_PER_HOUR; i++) {
      const r = await issueCode(
        { userId: u.userId, purpose: "bind_email", channel: "email", target: uniqueEmail(`vc-hour${i}`) },
        t0 + i * 1000,
      );
      assert.ok(r.ok, `send ${i + 1} should pass`);
    }
    const over = await issueCode(
      { userId: u.userId, purpose: "bind_email", channel: "email", target: uniqueEmail("vc-hour-x") },
      t0 + 10_000,
    );
    assert.equal(over.ok, false);
    if (!over.ok) assert.equal(over.reason, "user_limit");
  });

  test("one address gets at most 10 codes a day, across accounts", async () => {
    const target = uniqueEmail("vc-day");
    const t0 = Date.now();
    for (let i = 0; i < MAX_SENDS_PER_TARGET_PER_DAY; i++) {
      const u = await bareUser(`vc-day${i}`);
      const r = await issueCode(
        { userId: u.userId, purpose: "bind_email", channel: "email", target },
        t0 + i * (RESEND_COOLDOWN_MS + 1),
      );
      assert.ok(r.ok, `send ${i + 1} should pass`);
    }
    const u = await bareUser("vc-day-x");
    const over = await issueCode(
      { userId: u.userId, purpose: "bind_email", channel: "email", target },
      t0 + MAX_SENDS_PER_TARGET_PER_DAY * (RESEND_COOLDOWN_MS + 1),
    );
    assert.equal(over.ok, false);
    if (!over.ok) assert.equal(over.reason, "target_limit");
  });
});

describe("identities", () => {
  test("binding an email stores it lowercased, keeps the display, and sets the mirror", async () => {
    const u = await bareUser("bind");
    const lower = uniqueEmail("bind");
    const email = lower[0].toUpperCase() + lower.slice(1);
    const r = await bindEmail(u.userId, email);
    assert.deepEqual(r, { ok: true, replaced: null });

    const idn = await getIdentity(u.userId, "email");
    assert.equal(idn?.provider_uid, normalizeEmail(email));
    assert.equal(idn?.display, email);
    assert.equal(await findOwner("email", email.toUpperCase()), u.userId);

    const me = await req("GET", "/v1/user", { token: u.token });
    assert.equal(me.body.email, email);
    assert.equal(me.body.emailVerified, true);
  });

  test("an address verified by one account can't be bound by another", async () => {
    const a = await bareUser("own-a");
    const b = await bareUser("own-b");
    const email = uniqueEmail("own");
    assert.equal((await bindEmail(a.userId, email)).ok, true);
    assert.deepEqual(await bindEmail(b.userId, email.toUpperCase()), { ok: false, reason: "taken" });
  });

  test("changing the email reports the old address and replaces the binding", async () => {
    const u = await bareUser("change");
    const first = uniqueEmail("change1");
    const second = uniqueEmail("change2");
    await bindEmail(u.userId, first);
    const r = await bindEmail(u.userId, second);
    assert.deepEqual(r, { ok: true, replaced: first });
    assert.equal((await listIdentities(u.userId)).filter((i) => i.provider === "email").length, 1);
    assert.equal(await findOwner("email", first), null, "the old address is free again");
  });

  test("proving an address takes it from an account that only typed it", async () => {
    const squatter = await bareUser("squat");
    const owner = await bareUser("real");
    const email = uniqueEmail("contested");
    // Legacy flow: the squatter typed the address but never verified it.
    const typed = await req("POST", "/v1/auth/bind-email", { token: squatter.token, body: { email } });
    assert.equal(typed.status, 200);

    assert.equal((await bindEmail(owner.userId, email)).ok, true);
    const s = await queryOne<{ email: string | null }>("SELECT email FROM users WHERE id = :id", { id: squatter.userId });
    assert.equal(s?.email, null);
  });

  test("the legacy bind-email refuses an address another account has verified", async () => {
    const a = await bareUser("legacy-a");
    const b = await bareUser("legacy-b");
    const email = uniqueEmail("legacy");
    await bindEmail(a.userId, email);
    const r = await req("POST", "/v1/auth/bind-email", { token: b.token, body: { email: email.toUpperCase() } });
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, "EMAIL_TAKEN");
  });

  test("unbinding clears the identity and its mirror", async () => {
    const u = await bareUser("unbind");
    const email = uniqueEmail("unbind");
    await bindEmail(u.userId, email);
    assert.equal(await unbind(u.userId, "email"), true);
    assert.equal(await getIdentity(u.userId, "email"), undefined);
    const me = await req("GET", "/v1/user", { token: u.token });
    assert.equal(me.body.email, null);
    assert.equal(me.body.emailVerified, false);
  });

  test("a GitHub account binds to one Lumo account only", async () => {
    const a = await bareUser("gh-a");
    const b = await bareUser("gh-b");
    const gid = String(Date.now());
    assert.equal((await bindGithub(a.userId, gid, "octo")).ok, true);
    assert.deepEqual(await bindGithub(b.userId, gid, "octo"), { ok: false, reason: "taken" });
    const row = await queryOne<{ github_user_id: string | null }>("SELECT github_user_id FROM users WHERE id = :id", {
      id: a.userId,
    });
    assert.equal(row?.github_user_id, gid);
    assert.equal(await unbind(a.userId, "github"), true);
    assert.equal(await findOwner("github", gid), null);
  });
});

describe("POST /v1/auth/forgot-password only trusts verified emails", () => {
  test("an address that was typed but never verified gets no reset mail", async () => {
    const u = await bareUser("fp-unverified");
    const email = uniqueEmail("fp-unverified");
    await req("POST", "/v1/auth/bind-email", { token: u.token, body: { email } });
    drainOutbox();
    const r = await req("POST", "/v1/auth/forgot-password", { body: { email } });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { ok: true });
    assert.equal(drainOutbox().length, 0);
  });

  test("a verified address gets the mail, matched case-insensitively", async () => {
    const u = await newUserWithToken("fp-case");
    drainOutbox();
    const r = await req("POST", "/v1/auth/forgot-password", { body: { email: u.email.toUpperCase() } });
    assert.equal(r.status, 200);
    const mails = drainOutbox();
    assert.equal(mails.length, 1);
    assert.equal(mails[0].to, u.email, "sent to the bound address");
  });
});

describe("password_set", () => {
  test("a password account has password_set = 1", async () => {
    const u = await bareUser("pw");
    const row = await queryOne<{ password_set: number }>("SELECT password_set FROM users WHERE id = :id", {
      id: u.userId,
    });
    assert.equal(row?.password_set, 1);
  });
});

describe("migration backfill", () => {
  test("verified legacy emails and GitHub ids become identities; re-running is safe", async () => {
    const u = await bareUser("mig");
    const email = uniqueEmail("mig");
    const gid = `mig-${Date.now()}`;
    // Simulate pre-identities data: mirrors set, no identity rows.
    await execute("UPDATE users SET email = :e, email_verified = 1, github_user_id = :g WHERE id = :id", {
      e: email,
      g: gid,
      id: u.userId,
    });
    await execute("DELETE FROM user_identities WHERE user_id = :id", { id: u.userId });

    await runMigrations();
    await runMigrations();

    const ids = await listIdentities(u.userId);
    assert.deepEqual(ids.map((i) => i.provider).sort(), ["email", "github"]);
    assert.equal(await findOwner("email", email), u.userId);
    assert.equal(await findOwner("github", gid), u.userId);
  });

  test("an unverified legacy email is not backfilled", async () => {
    const u = await bareUser("mig-unv");
    const email = uniqueEmail("mig-unv");
    await execute("UPDATE users SET email = :e, email_verified = 0 WHERE id = :id", { e: email, id: u.userId });
    await runMigrations();
    assert.equal(await findOwner("email", email), null);
  });
});
