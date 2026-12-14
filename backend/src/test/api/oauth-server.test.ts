/**
 * API · OAuth 2.1 authorization server for AI apps (MCP)
 *
 * Walks the whole flow an AI client takes — discovery, registration,
 * authorize, consent, token, refresh, revoke — and the ways it must fail:
 * wrong PKCE verifier, reused code, reused refresh token, other client,
 * mismatched redirect or resource, a password change in between, and a
 * disconnect from the account page.
 */
import { test, describe, before } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import {
  OAuthProtectedResourceMetadataSchema,
  OAuthAuthorizationServerMetadataSchema,
  OAuthClientRegistrationResponseSchema,
  OAuthTokenResponseSchema,
  OAuthErrorSchema,
  OAuthAuthorizationRequestWireSchema,
  OAuthGrantListResponseSchema,
} from "@lumo/contracts";
import { app } from "../../app.js";
import { req, setupDb, newUserWithToken } from "../helpers/index.js";
import { execute } from "../../db/client.js";
import {
  verifyAccessToken,
  pruneOAuthServer,
  checkRedirectUri,
  redirectUriMatches,
  accessFromScope,
  parseBasicAuth,
} from "../../lib/oauthServer.js";

const HOST = "lumo.test";
const BASE = `https://${HOST}`;
const RESOURCE = `${BASE}/mcp`;
const CLAUDE_CB = "https://claude.ai/api/mcp/auth_callback";
const H = { Host: HOST, "X-Forwarded-Proto": "https" };

function pkce() {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

async function raw(method: string, path: string, init: { headers?: Record<string, string>; body?: string } = {}) {
  return app.request(path, { method, headers: { ...H, ...(init.headers ?? {}) }, body: init.body });
}

async function form(path: string, fields: Record<string, string | undefined>, headers: Record<string, string> = {}) {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) if (v !== undefined) body.set(k, v);
  const res = await raw("POST", path, {
    headers: { "Content-Type": "application/x-www-form-urlencoded", ...headers },
    body: body.toString(),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
}

async function register(meta: Record<string, unknown> = {}) {
  const res = await raw("POST", "/oauth/register", {
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_name: "Claude", redirect_uris: [CLAUDE_CB], ...meta }),
  });
  return { status: res.status, body: (await res.json()) as any };
}

function authorizeUrl(clientId: string, challenge: string, extra: Record<string, string> = {}) {
  const q = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: CLAUDE_CB,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state: "st-123",
    resource: RESOURCE,
    scope: "lumo.read lumo.write",
    ...extra,
  });
  return `/oauth/authorize?${q}`;
}

/** Run authorize → consent approve and return the code from the redirect. */
async function approve(
  userToken: string,
  clientId: string,
  challenge: string,
  access: "read" | "write" = "write",
  extra: Record<string, string> = {},
) {
  const res = await raw("GET", authorizeUrl(clientId, challenge, extra));
  assert.equal(res.status, 302);
  const loc = res.headers.get("location")!;
  const requestId = new URLSearchParams(loc.split("?")[1]).get("request")!;
  const dec = await req("POST", `/v1/oauth/requests/${requestId}/decision`, {
    token: userToken,
    headers: H,
    body: { approve: true, access },
  });
  assert.equal(dec.status, 200, JSON.stringify(dec.body));
  const back = new URL(dec.body.redirectTo);
  return { code: back.searchParams.get("code")!, back, requestId };
}

async function connect(userToken: string, access: "read" | "write" = "write") {
  const { body: client } = await register();
  const { verifier, challenge } = pkce();
  const { code } = await approve(userToken, client.client_id, challenge, access);
  const tok = await form("/oauth/token", {
    grant_type: "authorization_code",
    code,
    redirect_uri: CLAUDE_CB,
    code_verifier: verifier,
    client_id: client.client_id,
    resource: RESOURCE,
  });
  assert.equal(tok.status, 200, JSON.stringify(tok.body));
  return { client, tokens: tok.body, verifier, code };
}

let user: { token: string; userId: string };

before(async () => {
  await setupDb();
  user = await newUserWithToken("oauthsrv");
});

describe("OAuth · discovery", () => {
  test("protected resource metadata names the MCP URL and this server", async () => {
    for (const path of ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"]) {
      const res = await raw("GET", path);
      assert.equal(res.status, 200);
      const doc = OAuthProtectedResourceMetadataSchema.parse(await res.json());
      assert.equal(doc.resource, RESOURCE);
      assert.deepEqual(doc.authorization_servers, [BASE]);
      assert.deepEqual(doc.scopes_supported, ["lumo.read", "lumo.write"]);
    }
  });

  test("authorization server metadata advertises PKCE S256, DCR and iss", async () => {
    const res = await raw("GET", "/.well-known/oauth-authorization-server");
    const doc = OAuthAuthorizationServerMetadataSchema.parse(await res.json());
    assert.equal(doc.issuer, BASE);
    assert.equal(doc.token_endpoint, `${BASE}/oauth/token`);
    assert.equal(doc.registration_endpoint, `${BASE}/oauth/register`);
    assert.deepEqual(doc.code_challenge_methods_supported, ["S256"]);
    assert.equal(doc.authorization_response_iss_parameter_supported, true);
  });
});

describe("OAuth · registration", () => {
  test("a public client gets an id and no secret", async () => {
    const { status, body } = await register();
    assert.equal(status, 201);
    const c = OAuthClientRegistrationResponseSchema.parse(body);
    assert.match(c.client_id, /^lumo_client_/);
    assert.equal(c.client_secret, undefined);
    assert.equal(c.token_endpoint_auth_method, "none");
  });

  test("a confidential client gets a secret once", async () => {
    const { body } = await register({ token_endpoint_auth_method: "client_secret_post" });
    assert.match(body.client_secret, /^lumo_cs_/);
    assert.equal(body.client_secret_expires_at, 0);
  });

  test("redirect URIs: https, loopback http and app schemes pass; others are refused", async () => {
    assert.equal(checkRedirectUri("https://chatgpt.com/connector_platform_oauth_redirect"), null);
    assert.equal(checkRedirectUri("http://localhost:33418/callback"), null);
    assert.equal(checkRedirectUri("http://127.0.0.1/callback"), null);
    assert.equal(checkRedirectUri("cursor://anysphere.cursor-retrieval/oauth/callback"), null);
    assert.ok(checkRedirectUri("http://evil.example/cb"));
    assert.ok(checkRedirectUri("javascript:alert(1)"));
    assert.ok(checkRedirectUri("https://x.example/cb#frag"));
    assert.ok(checkRedirectUri("https://user:pw@x.example/cb"));
    assert.ok(checkRedirectUri("not a url"));

    const bad = await register({ redirect_uris: ["http://evil.example/cb"] });
    assert.equal(bad.status, 400);
    assert.equal(OAuthErrorSchema.parse(bad.body).error, "invalid_redirect_uri");
  });

  test("unsupported metadata is refused the OAuth way", async () => {
    const r1 = await register({ token_endpoint_auth_method: "private_key_jwt" });
    assert.equal(r1.status, 400);
    assert.equal(r1.body.error, "invalid_client_metadata");
    const r2 = await register({ grant_types: ["client_credentials"] });
    assert.equal(r2.body.error, "invalid_client_metadata");
    const r3 = await register({ redirect_uris: [] });
    assert.equal(r3.body.error, "invalid_redirect_uri");
    const r4 = await raw("POST", "/oauth/register", { headers: { "Content-Type": "application/json" }, body: "nope" });
    assert.equal(r4.status, 400);
  });

  test("a loopback redirect matches on any port", () => {
    const reg = ["http://localhost/callback"];
    assert.ok(redirectUriMatches(reg, "http://localhost:51234/callback"));
    assert.ok(!redirectUriMatches(reg, "http://localhost:51234/other"));
    assert.ok(!redirectUriMatches(reg, "http://127.0.0.1:51234/callback"));
    assert.ok(!redirectUriMatches(["https://claude.ai/cb"], "https://claude.ai:444/cb"));
  });
});

describe("OAuth · authorize", () => {
  test("unknown client or redirect shows an error page, never a redirect", async () => {
    const { challenge } = pkce();
    const unknown = await raw("GET", authorizeUrl("lumo_client_nope", challenge));
    assert.equal(unknown.status, 400);
    assert.match(await unknown.text(), /not valid/);

    const { body: c } = await register();
    const other = await raw("GET", authorizeUrl(c.client_id, challenge, { redirect_uri: "https://evil.example/cb" }));
    assert.equal(other.status, 400);
    assert.equal(other.headers.get("location"), null);
  });

  test("protocol errors go back to the app with state and iss", async () => {
    const { body: c } = await register();
    const { challenge } = pkce();
    const cases: Array<[Record<string, string>, string]> = [
      [{ response_type: "token" }, "unsupported_response_type"],
      [{ code_challenge_method: "plain" }, "invalid_request"],
      [{ code_challenge: "short" }, "invalid_request"],
      [{ resource: "https://other.example/mcp" }, "invalid_target"],
    ];
    for (const [extra, error] of cases) {
      const res = await raw("GET", authorizeUrl(c.client_id, challenge, extra));
      assert.equal(res.status, 302);
      const back = new URL(res.headers.get("location")!);
      assert.equal(back.origin + back.pathname, CLAUDE_CB);
      assert.equal(back.searchParams.get("error"), error, JSON.stringify(extra));
      assert.equal(back.searchParams.get("state"), "st-123");
      assert.equal(back.searchParams.get("iss"), BASE);
    }
  });

  test("a good request goes to the web app's consent page", async () => {
    const { body: c } = await register();
    const { challenge } = pkce();
    const res = await raw("GET", authorizeUrl(c.client_id, challenge));
    assert.equal(res.status, 302);
    assert.match(res.headers.get("location")!, new RegExp(`^${BASE}/#/oauth/consent\\?request=lumo_ar_`));
  });

  test("scope maps to the most access asked for", () => {
    assert.equal(accessFromScope("lumo.read"), "read");
    assert.equal(accessFromScope("lumo.read lumo.write"), "write");
    assert.equal(accessFromScope(undefined), "write");
    assert.equal(accessFromScope("offline_access"), "write");
  });
});

describe("OAuth · consent", () => {
  test("the consent page reads the request; it needs a signed-in user", async () => {
    const { body: c } = await register();
    const { challenge } = pkce();
    const res = await raw("GET", authorizeUrl(c.client_id, challenge, { scope: "lumo.read" }));
    const id = new URLSearchParams(res.headers.get("location")!.split("?")[1]).get("request")!;

    assert.equal((await req("GET", `/v1/oauth/requests/${id}`)).status, 401);
    const r = await req("GET", `/v1/oauth/requests/${id}`, { token: user.token });
    assert.equal(r.status, 200);
    const wire = OAuthAuthorizationRequestWireSchema.parse(r.body);
    assert.equal(wire.client.name, "Claude");
    assert.equal(wire.client.redirectHost, "claude.ai");
    assert.equal(wire.requestedAccess, "read");

    const tooMuch = await req("POST", `/v1/oauth/requests/${id}/decision`, {
      token: user.token,
      body: { approve: true, access: "write" },
    });
    assert.equal(tooMuch.status, 400);
    assert.equal(tooMuch.body.error.code, "ACCESS_EXCEEDS_REQUEST");

    const missing = await req("POST", `/v1/oauth/requests/${id}/decision`, {
      token: user.token,
      body: { approve: true },
    });
    assert.equal(missing.status, 400);
  });

  test("denying sends access_denied and uses the request up", async () => {
    const { body: c } = await register();
    const { challenge } = pkce();
    const res = await raw("GET", authorizeUrl(c.client_id, challenge));
    const id = new URLSearchParams(res.headers.get("location")!.split("?")[1]).get("request")!;
    const d = await req("POST", `/v1/oauth/requests/${id}/decision`, {
      token: user.token,
      headers: H,
      body: { approve: false },
    });
    assert.equal(d.status, 200);
    const back = new URL(d.body.redirectTo);
    assert.equal(back.searchParams.get("error"), "access_denied");
    assert.equal(back.searchParams.get("state"), "st-123");
    assert.equal(back.searchParams.get("code"), null);

    const again = await req("POST", `/v1/oauth/requests/${id}/decision`, {
      token: user.token,
      body: { approve: true, access: "read" },
    });
    assert.equal(again.status, 404);
    assert.equal((await req("GET", `/v1/oauth/requests/${id}`, { token: user.token })).status, 404);
  });

  test("approving returns the code with state and iss", async () => {
    const { body: c } = await register();
    const { challenge } = pkce();
    const { code, back } = await approve(user.token, c.client_id, challenge);
    assert.match(code, /^lumo_code_/);
    assert.equal(back.searchParams.get("state"), "st-123");
    assert.equal(back.searchParams.get("iss"), BASE);
  });
});

describe("OAuth · token", () => {
  test("code + verifier → tokens; the access token works for /mcp only", async () => {
    const { tokens } = await connect(user.token);
    const t = OAuthTokenResponseSchema.parse(tokens);
    assert.match(t.access_token, /^lumo_at_/);
    assert.match(t.refresh_token, /^lumo_rt_/);
    assert.equal(t.scope, "lumo.read lumo.write");
    assert.equal(t.expires_in, 3600);

    const info = await verifyAccessToken(t.access_token, RESOURCE);
    assert.equal(info?.userId, user.userId);
    assert.equal(info?.access, "write");
    assert.equal(await verifyAccessToken(t.access_token, "https://other.example/mcp"), null);
    assert.equal(await verifyAccessToken(t.refresh_token, RESOURCE), null);
    assert.equal(await verifyAccessToken("garbage", RESOURCE), null);

    // An MCP token is not a session for the REST API.
    assert.equal((await req("GET", "/v1/tasks", { token: t.access_token })).status, 401);
  });

  test("read-only consent gives a read-only token", async () => {
    const { tokens } = await connect(user.token, "read");
    assert.equal(tokens.scope, "lumo.read");
    assert.equal((await verifyAccessToken(tokens.access_token, RESOURCE))?.access, "read");
  });

  test("wrong verifier, redirect, client or resource → invalid_grant / invalid_target", async () => {
    const { body: c } = await register();
    const { body: other } = await register();
    const base = async () => {
      const p = pkce();
      const { code } = await approve(user.token, c.client_id, p.challenge);
      return { code, verifier: p.verifier };
    };
    type Build = (x: { code: string; verifier: string }) => Record<string, string>;
    const cases: Array<[Build, string]> = [
      [({ code }) => ({ code, code_verifier: pkce().verifier, redirect_uri: CLAUDE_CB, client_id: c.client_id }), "invalid_grant"],
      [({ code, verifier }) => ({ code, code_verifier: verifier, redirect_uri: "https://claude.ai/other", client_id: c.client_id }), "invalid_grant"],
      [({ code, verifier }) => ({ code, code_verifier: verifier, redirect_uri: CLAUDE_CB, client_id: other.client_id }), "invalid_grant"],
      [({ code, verifier }) => ({ code, code_verifier: verifier, redirect_uri: CLAUDE_CB, client_id: c.client_id, resource: "https://x.example/mcp" }), "invalid_target"],
    ];
    for (const [build, error] of cases) {
      const x = await base();
      const r = await form("/oauth/token", { grant_type: "authorization_code", ...build(x) });
      assert.equal(r.status, 400, JSON.stringify(r.body));
      assert.equal(r.body.error, error);
    }
  });

  test("a code works once; using it again ends the connection", async () => {
    const { client, tokens, verifier, code } = await connect(user.token);
    const again = await form("/oauth/token", {
      grant_type: "authorization_code",
      code,
      redirect_uri: CLAUDE_CB,
      code_verifier: verifier,
      client_id: client.client_id,
    });
    assert.equal(again.status, 400);
    assert.equal(again.body.error, "invalid_grant");
    assert.equal(await verifyAccessToken(tokens.access_token, RESOURCE), null);
  });

  test("refresh rotates; replaying an old refresh token ends the connection", async () => {
    const { client, tokens } = await connect(user.token);
    const r1 = await form("/oauth/token", {
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
      client_id: client.client_id,
    });
    assert.equal(r1.status, 200);
    assert.notEqual(r1.body.refresh_token, tokens.refresh_token);
    assert.ok(await verifyAccessToken(r1.body.access_token, RESOURCE));

    const replay = await form("/oauth/token", {
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
      client_id: client.client_id,
    });
    assert.equal(replay.status, 400);
    assert.equal(replay.body.error, "invalid_grant");
    assert.equal(await verifyAccessToken(r1.body.access_token, RESOURCE), null);
    const after = await form("/oauth/token", {
      grant_type: "refresh_token",
      refresh_token: r1.body.refresh_token,
      client_id: client.client_id,
    });
    assert.equal(after.body.error, "invalid_grant");
  });

  test("a read-only grant can't refresh into write", async () => {
    const { client, tokens } = await connect(user.token, "read");
    const r = await form("/oauth/token", {
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
      client_id: client.client_id,
      scope: "lumo.read lumo.write",
    });
    assert.equal(r.body.error, "invalid_scope");
  });

  test("a password change (session version bump) ends AI app access", async () => {
    const u = await newUserWithToken("oauthsv");
    const { client, tokens } = await connect(u.token);
    await execute("UPDATE users SET session_version = session_version + 1 WHERE id = :id", { id: u.userId });
    assert.equal(await verifyAccessToken(tokens.access_token, RESOURCE), null);
    const r = await form("/oauth/token", {
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
      client_id: client.client_id,
    });
    assert.equal(r.body.error, "invalid_grant");
  });

  test("confidential clients must authenticate, by post or basic", async () => {
    const { body: c } = await register({ token_endpoint_auth_method: "client_secret_basic" });
    for (const [extraForm, headers, ok] of [
      [{ client_id: c.client_id }, {}, false],
      [{ client_id: c.client_id, client_secret: "lumo_cs_wrong" }, {}, false],
      [{ client_id: c.client_id, client_secret: c.client_secret }, {}, true],
      [{}, { Authorization: "Basic " + Buffer.from(`${c.client_id}:${c.client_secret}`).toString("base64") }, true],
    ] as Array<[Record<string, string>, Record<string, string>, boolean]>) {
      const p = pkce();
      const { code } = await approve(user.token, c.client_id, p.challenge);
      const r = await form(
        "/oauth/token",
        { grant_type: "authorization_code", code, redirect_uri: CLAUDE_CB, code_verifier: p.verifier, ...extraForm },
        headers,
      );
      if (ok) assert.equal(r.status, 200, JSON.stringify(r.body));
      else {
        assert.equal(r.status, 401);
        assert.equal(r.body.error, "invalid_client");
        assert.ok(r.headers.get("www-authenticate"));
      }
    }
  });

  test("malformed token requests", async () => {
    const json = await raw("POST", "/oauth/token", {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ grant_type: "authorization_code" }),
    });
    assert.equal(json.status, 400);
    assert.equal(((await json.json()) as { error: string }).error, "invalid_request");

    const { body: c } = await register();
    const grant = await form("/oauth/token", { grant_type: "password", client_id: c.client_id });
    assert.equal(grant.body.error, "unsupported_grant_type");
    const unknown = await form("/oauth/token", { grant_type: "refresh_token", refresh_token: "x", client_id: "nope" });
    assert.equal(unknown.status, 401);
    const noCode = await form("/oauth/token", { grant_type: "authorization_code", client_id: c.client_id });
    assert.equal(noCode.body.error, "invalid_request");
    const dup = await raw("POST", "/oauth/token", {
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: "grant_type=refresh_token&grant_type=authorization_code",
    });
    assert.equal(dup.status, 400);
  });

  test("Basic auth parsing", () => {
    assert.deepEqual(parseBasicAuth("Basic " + Buffer.from("a%3Ab:c+d").toString("base64")), { id: "a:b", secret: "c d" });
    assert.equal(parseBasicAuth("Bearer x"), null);
    assert.equal(parseBasicAuth(undefined), null);
  });
});

describe("OAuth · connected apps and revocation", () => {
  test("the account lists its connected app and can disconnect it", async () => {
    const u = await newUserWithToken("oauthlist");
    const { tokens } = await connect(u.token);
    // Reconnecting the same app replaces the old connection rather than adding one.
    const list = OAuthGrantListResponseSchema.parse((await req("GET", "/v1/oauth/grants", { token: u.token })).body);
    assert.equal(list.grants.length, 1);
    assert.equal(list.grants[0].client.name, "Claude");
    assert.equal(list.grants[0].access, "write");

    const stranger = await newUserWithToken("oauthstranger");
    assert.equal((await req("DELETE", `/v1/oauth/grants/${list.grants[0].id}`, { token: stranger.token })).status, 404);

    assert.equal((await req("DELETE", `/v1/oauth/grants/${list.grants[0].id}`, { token: u.token })).status, 204);
    assert.equal(await verifyAccessToken(tokens.access_token, RESOURCE), null);
    assert.equal((await req("GET", "/v1/oauth/grants", { token: u.token })).body.grants.length, 0);
    assert.equal((await req("DELETE", `/v1/oauth/grants/${list.grants[0].id}`, { token: u.token })).status, 404);
  });

  test("authorizing the same app again replaces its grant", async () => {
    const u = await newUserWithToken("oauthagain");
    const { client, tokens } = await connect(u.token);
    const p = pkce();
    const { code } = await approve(u.token, client.client_id, p.challenge);
    const t2 = await form("/oauth/token", {
      grant_type: "authorization_code",
      code,
      redirect_uri: CLAUDE_CB,
      code_verifier: p.verifier,
      client_id: client.client_id,
    });
    assert.equal(t2.status, 200);
    assert.equal(await verifyAccessToken(tokens.access_token, RESOURCE), null);
    assert.ok(await verifyAccessToken(t2.body.access_token, RESOURCE));
    assert.equal((await req("GET", "/v1/oauth/grants", { token: u.token })).body.grants.length, 1);
  });

  test("/oauth/revoke ends the grant; unknown tokens are still 200", async () => {
    const { client, tokens } = await connect(user.token);
    const wrongClient = await form("/oauth/revoke", { token: tokens.refresh_token, client_id: (await register()).body.client_id });
    assert.equal(wrongClient.status, 200);
    assert.ok(await verifyAccessToken(tokens.access_token, RESOURCE), "another client can't revoke it");

    const r = await form("/oauth/revoke", { token: tokens.refresh_token, client_id: client.client_id });
    assert.equal(r.status, 200);
    assert.equal(await verifyAccessToken(tokens.access_token, RESOURCE), null);
    assert.equal((await form("/oauth/revoke", { token: "lumo_rt_unknown" })).status, 200);
    assert.equal((await form("/oauth/revoke", {})).status, 400);
  });

  test("pruning removes expired rows and idle clients, keeps live ones", async () => {
    const u = await newUserWithToken("oauthprune");
    const { tokens } = await connect(u.token);
    const { body: idle } = await register();
    await execute("UPDATE mcp_oauth_clients SET created_at = '2020-01-01T00:00:00.000Z' WHERE client_id = :id", {
      id: idle.client_id,
    });
    const removed = await pruneOAuthServer();
    assert.ok(removed >= 1);
    assert.ok(await verifyAccessToken(tokens.access_token, RESOURCE), "live grant survives");
    const r = await raw("GET", authorizeUrl(idle.client_id, pkce().challenge));
    assert.equal(r.status, 400, "idle client is gone");
  });
});
