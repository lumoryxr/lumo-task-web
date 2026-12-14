/**
 * Unit · isDisposableEmail — throwaway-mail domains can't unlock the free AI tier.
 */
import { test, describe, afterEach } from "node:test";
import assert from "node:assert/strict";
import { isDisposableEmail } from "../../lib/disposableEmail.js";

afterEach(() => {
  delete process.env.LUMO_BLOCKED_EMAIL_DOMAINS;
});

describe("isDisposableEmail", () => {
  test("known throwaway services and their subdomains are blocked", () => {
    assert.equal(isDisposableEmail("a@mailinator.com"), true);
    assert.equal(isDisposableEmail("a@MAILINATOR.COM"), true);
    assert.equal(isDisposableEmail("a@x.y.mailinator.com"), true);
    assert.equal(isDisposableEmail("a@guerrillamail.com"), true);
  });

  test("everyday providers are allowed", () => {
    for (const d of ["gmail.com", "qq.com", "163.com", "126.com", "outlook.com", "hotmail.com", "icloud.com", "yahoo.com", "foxmail.com", "proton.me"]) {
      assert.equal(isDisposableEmail(`someone@${d}`), false, d);
    }
  });

  test("a look-alike that only ends with a blocked name is allowed", () => {
    assert.equal(isDisposableEmail("a@lumo-not-mailinator.com"), false);
  });

  test("extra domains come from LUMO_BLOCKED_EMAIL_DOMAINS", () => {
    assert.equal(isDisposableEmail("a@corp-temp.example"), false);
    process.env.LUMO_BLOCKED_EMAIL_DOMAINS = " Corp-Temp.example , @other.example";
    assert.equal(isDisposableEmail("a@corp-temp.example"), true);
    assert.equal(isDisposableEmail("a@mx.other.example"), true);
  });

  test("malformed input is not treated as disposable", () => {
    assert.equal(isDisposableEmail("no-at-sign"), false);
    assert.equal(isDisposableEmail("a@"), false);
  });
});
