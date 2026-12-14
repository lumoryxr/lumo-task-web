/**
 * Admin access needs a VERIFIED email (review finding L1).
 *
 * `users.email` is only a display mirror; legacy accounts can still hold an
 * address that was typed but never proved. Admin power must come from the
 * verified email identity, so typing an operator's address can never grant it.
 */
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { req, setupDb, newUserWithToken } from "../helpers/index.js";
import { execute } from "../../db/client.js";
import { isAdminUser } from "../../lib/admin.js";

const orig = process.env.LUMO_ADMIN_EMAILS;
const ADMIN = "ops-boss@example.com";

before(async () => {
  await setupDb();
  process.env.LUMO_ADMIN_EMAILS = `${ADMIN}, Other@Example.com`;
});
after(() => {
  if (orig === undefined) delete process.env.LUMO_ADMIN_EMAILS;
  else process.env.LUMO_ADMIN_EMAILS = orig;
});

describe("admin check", () => {
  test("an unverified legacy users.email equal to an admin address grants nothing", async () => {
    const u = await newUserWithToken("legacyfake");
    // Simulate the legacy state: address typed, never confirmed, no identity.
    await execute("DELETE FROM user_identities WHERE user_id = :id AND provider = 'email'", { id: u.userId });
    await execute("UPDATE users SET email = :e, email_verified = 0 WHERE id = :id", { e: ADMIN.toUpperCase(), id: u.userId });
    assert.equal(await isAdminUser(u.userId), false);
    const res = await req("GET", "/v1/admin/ops/overview", { token: u.token });
    assert.equal(res.status, 403);
  });

  test("a verified email identity on the allow-list is an admin (case-insensitive)", async () => {
    const u = await newUserWithToken("realadmin");
    await execute("DELETE FROM user_identities WHERE user_id = :id AND provider = 'email'", { id: u.userId });
    const { bindEmail } = await import("../../lib/identities.js");
    await bindEmail(u.userId, "other@example.com");
    assert.equal(await isAdminUser(u.userId), true);
    const res = await req("GET", "/v1/admin/ops/overview", { token: u.token });
    assert.equal(res.status, 200);
  });

  test("a verified email that is not on the list is not an admin", async () => {
    const u = await newUserWithToken("plainuser");
    assert.equal(await isAdminUser(u.userId), false);
  });
});
