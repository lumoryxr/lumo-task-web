/**
 * API · Retired email-verification links
 *   GET /v1/auth/verify-email — links mailed before code-based binding verify
 *   nothing; the browser is sent to the app's notice page.
 */
import { test, describe, before } from "node:test";
import assert from "node:assert/strict";
import { setupDb } from "../helpers/index.js";
import { app } from "../../app.js";

before(async () => {
  await setupDb();
});

describe("GET /v1/auth/verify-email (retired)", () => {
  test("redirects to the app's notice page and verifies nothing", async () => {
    const res = await app.request("/v1/auth/verify-email?token=anything", {
      method: "GET",
      headers: { "x-forwarded-host": "app.example.com", "x-forwarded-proto": "https" },
    });
    assert.equal(res.status, 302);
    assert.match(res.headers.get("location") ?? "", /#\/verify-email\?status=retired$/);
  });

  test("the old POST endpoints are gone", async () => {
    for (const path of ["/v1/auth/verify-email", "/v1/auth/resend-verification", "/v1/auth/bind-email"]) {
      const res = await app.request(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: "x", email: "a@example.com" }),
      });
      assert.equal(res.status, 404, path);
    }
  });
});
