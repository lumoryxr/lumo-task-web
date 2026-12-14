import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  OAuthDecisionBodySchema,
  OAuthClientRegistrationBodySchema,
  OAuthTokenResponseSchema,
  scopesForAccess,
  API_ROUTES,
} from "../index.js";

describe("oauth contract", () => {
  test("approving needs an access level; denying doesn't", () => {
    assert.equal(OAuthDecisionBodySchema.safeParse({ approve: true }).success, false);
    assert.equal(OAuthDecisionBodySchema.safeParse({ approve: true, access: "read" }).success, true);
    assert.equal(OAuthDecisionBodySchema.safeParse({ approve: false }).success, true);
    assert.equal(OAuthDecisionBodySchema.safeParse({ approve: true, access: "admin" }).success, false);
  });

  test("registration keeps known metadata and drops the rest", () => {
    const r = OAuthClientRegistrationBodySchema.parse({
      redirect_uris: ["https://claude.ai/api/mcp/auth_callback"],
      client_name: "  Claude  ",
      jwks_uri: "https://x.example/jwks",
    });
    assert.equal(r.client_name, "Claude");
    assert.equal("jwks_uri" in r, false);
    assert.equal(OAuthClientRegistrationBodySchema.safeParse({ redirect_uris: [] }).success, false);
  });

  test("write access always includes read", () => {
    assert.deepEqual(scopesForAccess("read"), ["lumo.read"]);
    assert.deepEqual(scopesForAccess("write"), ["lumo.read", "lumo.write"]);
  });

  test("token response is a Bearer token", () => {
    assert.equal(
      OAuthTokenResponseSchema.safeParse({
        access_token: "a", token_type: "Bearer", expires_in: 3600, refresh_token: "r", scope: "lumo.read",
      }).success,
      true,
    );
  });

  test("the token and revoke endpoints are documented as form-encoded", () => {
    for (const path of ["/oauth/token", "/oauth/revoke"]) {
      const route = API_ROUTES.find((r) => r.path === path);
      assert.equal(route?.requestContentType, "application/x-www-form-urlencoded");
    }
  });
});
