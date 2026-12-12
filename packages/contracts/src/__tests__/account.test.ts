import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  AccountIdentitiesWireSchema,
  SendEmailCodeBodySchema,
  VerifyEmailCodeBodySchema,
  IdentityProviderParamSchema,
  GithubLinkFinishBodySchema,
  SetPasswordBodySchema,
} from "../account.js";
import { ERROR_CODES } from "../error.js";

describe("account bindings contract", () => {
  test("parses the bindings envelope", () => {
    const r = AccountIdentitiesWireSchema.safeParse({
      identities: [{ provider: "email", display: "a@example.com", verifiedAt: "2026-12-12T00:00:00Z", createdAt: "2026-12-12T00:00:00Z" }],
      pendingEmail: null,
      passwordSet: true,
    });
    assert.equal(r.success, true);
  });

  test("a code is exactly 6 digits", () => {
    const ok = VerifyEmailCodeBodySchema.safeParse({ email: "a@example.com", code: "012345" });
    assert.equal(ok.success, true);
    for (const code of ["12345", "1234567", "12a456", " 123456"]) {
      assert.equal(VerifyEmailCodeBodySchema.safeParse({ email: "a@example.com", code }).success, false, code);
    }
  });

  test("send-code trims the address and rejects a malformed one", () => {
    const r = SendEmailCodeBodySchema.safeParse({ email: "  a@example.com " });
    assert.equal(r.success && r.data.email, "a@example.com");
    assert.equal(SendEmailCodeBodySchema.safeParse({ email: "nope" }).success, false);
  });

  test("only known providers can be unbound", () => {
    assert.equal(IdentityProviderParamSchema.safeParse({ provider: "github" }).success, true);
    assert.equal(IdentityProviderParamSchema.safeParse({ provider: "phone" }).success, false);
  });

  test("the new error codes carry their statuses", () => {
    assert.equal(ERROR_CODES.INVALID_CODE.status, 400);
    assert.equal(ERROR_CODES.CODE_EXPIRED.status, 400);
    assert.equal(ERROR_CODES.CODE_SEND_LIMITED.status, 429);
    assert.equal(ERROR_CODES.EMAIL_UNAVAILABLE.status, 503);
    assert.equal(ERROR_CODES.PASSWORD_REQUIRED.status, 409);
  });
});

describe("GitHub linking and first password", () => {
  test("accepts a parked link code and rejects an empty one", () => {
    assert.equal(GithubLinkFinishBodySchema.safeParse({ code: "abc" }).success, true);
    assert.equal(GithubLinkFinishBodySchema.safeParse({ code: "" }).success, false);
  });

  test("applies the sign-up password rule to a first password", () => {
    assert.equal(SetPasswordBodySchema.safeParse({ new_password: "goodpass1" }).success, true);
    assert.equal(SetPasswordBodySchema.safeParse({ new_password: "short1" }).success, false);
  });

  test("has an error code for an account that already has a password", () => {
    assert.equal(ERROR_CODES.PASSWORD_ALREADY_SET.status, 409);
  });
});
