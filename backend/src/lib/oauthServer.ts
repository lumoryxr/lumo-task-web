/**
 * OAuth 2.1 authorization server for AI apps that connect to Lumo over MCP.
 *
 * Flow (all of it in this file; the routes only translate HTTP):
 *
 *   1. The app registers itself (open Dynamic Client Registration). A public
 *      client gets only a `client_id`; a client that asks for
 *      `client_secret_post`/`client_secret_basic` also gets a secret.
 *   2. `/oauth/authorize` checks the client and redirect URI and stores the
 *      request (10 minutes); the browser goes to the web app's consent page.
 *   3. The signed-in user approves (read, or read and write) or denies. Approval
 *      mints a one-time code (1 minute) bound to the PKCE challenge, redirect
 *      URI, resource and the account's session version.
 *   4. `/oauth/token` swaps the code (with the PKCE verifier) for an access
 *      token (1 hour) and a refresh token (30 days, rotating) under one grant.
 *      A new grant for the same app and account replaces the old one.
 *   5. Presenting a used refresh token or a used code ends the grant (theft).
 *      Disconnecting in the app, deleting the account, or a password change
 *      (session version bump) ends it too.
 *
 * Every secret is stored only as its SHA-256 hash. Tokens are opaque and carry a
 * prefix (`lumo_at_`, `lumo_rt_`) so secret scanners can spot a leaked one.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { nanoid } from "nanoid";
import {
  OAUTH_SCOPES,
  scopesForAccess,
  type OAuthAccess,
  type OAuthClientRegistrationBody,
  type OAuthClientRegistrationResponse,
  type OAuthTokenResponse,
  type OAuthGrantWire,
  type OAuthAuthorizationRequestWire,
  type OAuthClientSummary,
} from "@lumo/contracts";
import { query, queryOne, execute, batch } from "../db/client.js";
import { audit } from "./audit.js";

export const REQUEST_TTL_MS = 10 * 60 * 1000;
export const CODE_TTL_MS = 60 * 1000;
export const ACCESS_TTL_MS = 60 * 60 * 1000;
export const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** A client with no grant that hasn't been used for this long is removed. */
export const CLIENT_IDLE_MS = 30 * 24 * 60 * 60 * 1000;
/** `last_used_at` on a grant is refreshed at most this often (it is only for display). */
const LAST_USED_RESOLUTION_MS = 5 * 60 * 1000;

const TOKEN_AUTH_METHODS = ["none", "client_secret_post", "client_secret_basic"] as const;
type TokenAuthMethod = (typeof TOKEN_AUTH_METHODS)[number];

/** An OAuth protocol error: `error` is the RFC code, `status` the HTTP status. */
export class OAuthError extends Error {
  constructor(
    readonly error: string,
    readonly description: string,
    readonly status: 400 | 401 = 400,
  ) {
    super(description);
  }
}

// ── Small helpers ─────────────────────────────────────────────────────────────

export function sha256(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

function randomToken(prefix: string): string {
  return prefix + randomBytes(32).toString("base64url");
}

function nowIso(now = Date.now()): string {
  return new Date(now).toISOString();
}

/** `https://x/mcp/` and `https://x/mcp` name the same resource. */
export function sameResource(a: string, b: string): boolean {
  return a.replace(/\/+$/, "") === b.replace(/\/+$/, "");
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const FORBIDDEN_SCHEMES = new Set(["javascript:", "data:", "file:", "vbscript:", "blob:", "about:"]);

/**
 * Which redirect URIs a client may register:
 *  • https (no fragment, no credentials) — web clients such as claude.ai;
 *  • http on a loopback host — local tools (Claude Code, VS Code, Inspector);
 *  • a private-use scheme such as `cursor://…` — desktop apps (RFC 8252 §7.1).
 * Plain http to any other host is refused: the code would travel in the clear.
 */
export function checkRedirectUri(uri: string): string | null {
  let u: URL;
  try {
    u = new URL(uri);
  } catch {
    return "is not an absolute URL";
  }
  if (u.hash) return "must not contain a fragment";
  if (u.username || u.password) return "must not contain credentials";
  if (FORBIDDEN_SCHEMES.has(u.protocol)) return `may not use the ${u.protocol} scheme`;
  if (u.protocol === "https:") return null;
  if (u.protocol === "http:") {
    return LOOPBACK_HOSTS.has(u.hostname) ? null : "must use https unless it points at localhost";
  }
  if (!/^[a-z][a-z0-9+.-]*:$/.test(u.protocol)) return "has an invalid scheme";
  return null;
}

/**
 * Does the redirect URI in a request match one the client registered? Exact
 * match, except that a loopback http URI may use any port (RFC 8252 §7.3),
 * since a native app picks a free port each time.
 */
export function redirectUriMatches(registered: string[], presented: string): boolean {
  if (registered.includes(presented)) return true;
  let p: URL;
  try {
    p = new URL(presented);
  } catch {
    return false;
  }
  if (p.protocol !== "http:" || !LOOPBACK_HOSTS.has(p.hostname)) return false;
  return registered.some((r) => {
    let u: URL;
    try {
      u = new URL(r);
    } catch {
      return false;
    }
    return (
      u.protocol === "http:" &&
      u.hostname === p.hostname &&
      u.pathname === p.pathname &&
      u.search === p.search
    );
  });
}

/** What the consent page shows as "sends you back to": host, or scheme+host for an app scheme. */
export function redirectHost(uri: string): string {
  try {
    const u = new URL(uri);
    if (u.protocol === "https:" || u.protocol === "http:") return u.host;
    return `${u.protocol}//${u.host}`;
  } catch {
    return uri;
  }
}

/** The most access a `scope` string asks for. No Lumo scope at all means "everything". */
export function accessFromScope(scope: string | undefined): OAuthAccess {
  const parts = (scope ?? "").split(/\s+/).filter(Boolean);
  if (parts.includes("lumo.write")) return "write";
  if (parts.includes("lumo.read")) return "read";
  return "write";
}

export function scopeString(access: OAuthAccess): string {
  return scopesForAccess(access).join(" ");
}

/** RFC 7636: verifier is 43–128 unreserved characters; S256 = base64url(sha256(verifier)). */
export function pkceMatches(verifier: string, challenge: string): boolean {
  if (!/^[A-Za-z0-9\-._~]{43,128}$/.test(verifier)) return false;
  const computed = createHash("sha256").update(verifier).digest("base64url");
  const a = Buffer.from(computed);
  const b = Buffer.from(challenge);
  return a.length === b.length && timingSafeEqual(a, b);
}

// ── Clients ───────────────────────────────────────────────────────────────────

interface ClientRow {
  client_id: string;
  secret_hash: string | null;
  name: string | null;
  redirect_uris: string;
  token_auth: string;
  created_at: string;
  last_used_at: string | null;
}

export interface OAuthClient {
  id: string;
  name: string | null;
  redirectUris: string[];
  tokenAuth: TokenAuthMethod;
  secretHash: string | null;
}

function toClient(row: ClientRow): OAuthClient {
  return {
    id: row.client_id,
    name: row.name,
    redirectUris: JSON.parse(row.redirect_uris) as string[],
    tokenAuth: (TOKEN_AUTH_METHODS as readonly string[]).includes(row.token_auth)
      ? (row.token_auth as TokenAuthMethod)
      : "none",
    secretHash: row.secret_hash,
  };
}

export async function getClient(clientId: string): Promise<OAuthClient | null> {
  const row = await queryOne<ClientRow>("SELECT * FROM mcp_oauth_clients WHERE client_id = :id", { id: clientId });
  return row ? toClient(row) : null;
}

function clientSummary(client: OAuthClient, redirectUri: string): OAuthClientSummary {
  return { id: client.id, name: client.name, redirectHost: redirectHost(redirectUri) };
}

export async function registerClient(body: OAuthClientRegistrationBody): Promise<OAuthClientRegistrationResponse> {
  for (const uri of body.redirect_uris) {
    const problem = checkRedirectUri(uri);
    if (problem) throw new OAuthError("invalid_redirect_uri", `redirect_uri ${problem}: ${uri}`);
  }
  const method = (body.token_endpoint_auth_method ?? "none") as TokenAuthMethod;
  if (!(TOKEN_AUTH_METHODS as readonly string[]).includes(method)) {
    throw new OAuthError(
      "invalid_client_metadata",
      `token_endpoint_auth_method must be one of ${TOKEN_AUTH_METHODS.join(", ")}`,
    );
  }
  const grantTypes = body.grant_types ?? ["authorization_code", "refresh_token"];
  if (!grantTypes.every((g) => g === "authorization_code" || g === "refresh_token")) {
    throw new OAuthError("invalid_client_metadata", "only authorization_code and refresh_token are supported");
  }
  const responseTypes = body.response_types ?? ["code"];
  if (!responseTypes.every((r) => r === "code")) {
    throw new OAuthError("invalid_client_metadata", "only response_type code is supported");
  }

  const now = Date.now();
  const clientId = "lumo_client_" + nanoid(20);
  const secret = method === "none" ? undefined : randomToken("lumo_cs_");
  const name = body.client_name?.trim() || null;
  await execute(
    `INSERT INTO mcp_oauth_clients (client_id, secret_hash, name, redirect_uris, token_auth, created_at)
     VALUES (:id, :secret, :name, :uris, :auth, :now)`,
    {
      id: clientId,
      secret: secret ? sha256(secret) : null,
      name,
      uris: JSON.stringify(body.redirect_uris),
      auth: method,
      now: nowIso(now),
    },
  );
  audit("oauth.client.registered", { clientId, clientName: name, tokenAuth: method });

  return {
    client_id: clientId,
    ...(secret ? { client_secret: secret, client_secret_expires_at: 0 } : {}),
    client_id_issued_at: Math.floor(now / 1000),
    ...(name ? { client_name: name } : {}),
    redirect_uris: body.redirect_uris,
    grant_types: grantTypes,
    response_types: responseTypes,
    token_endpoint_auth_method: method,
    scope: OAUTH_SCOPES.join(" "),
  };
}

/**
 * Authenticate the client at the token / revocation endpoint. `basic` is the
 * decoded `Authorization: Basic` pair when present. A public client is
 * identified by its id alone (PKCE protects the code).
 */
export async function authenticateClient(
  bodyClientId: string | undefined,
  bodySecret: string | undefined,
  basic: { id: string; secret: string } | null,
): Promise<OAuthClient> {
  const clientId = basic?.id ?? bodyClientId;
  if (!clientId) throw new OAuthError("invalid_client", "client_id is required", 401);
  if (basic && bodyClientId && bodyClientId !== basic.id) {
    throw new OAuthError("invalid_client", "client_id does not match the Authorization header", 401);
  }
  const client = await getClient(clientId);
  if (!client) throw new OAuthError("invalid_client", "Unknown client", 401);
  if (client.tokenAuth !== "none") {
    const presented = basic?.secret ?? bodySecret;
    if (!presented || !client.secretHash) throw new OAuthError("invalid_client", "client_secret is required", 401);
    const a = Buffer.from(sha256(presented));
    const b = Buffer.from(client.secretHash);
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new OAuthError("invalid_client", "Wrong client_secret", 401);
    }
  }
  return client;
}

/** Decode `Authorization: Basic base64(id:secret)` (RFC 6749 §2.3.1 form-encodes both). */
export function parseBasicAuth(header: string | undefined): { id: string; secret: string } | null {
  if (!header?.startsWith("Basic ")) return null;
  try {
    const decoded = Buffer.from(header.slice(6).trim(), "base64").toString("utf8");
    const i = decoded.indexOf(":");
    if (i < 0) return null;
    return {
      id: decodeURIComponent(decoded.slice(0, i).replace(/\+/g, " ")),
      secret: decodeURIComponent(decoded.slice(i + 1).replace(/\+/g, " ")),
    };
  } catch {
    return null;
  }
}

// ── Authorization requests (consent) ──────────────────────────────────────────

export interface NewAuthorizationRequest {
  client: OAuthClient;
  redirectUri: string;
  codeChallenge: string;
  access: OAuthAccess;
  state: string | undefined;
  resource: string;
}

export async function createAuthorizationRequest(r: NewAuthorizationRequest): Promise<string> {
  const id = "lumo_ar_" + nanoid(24);
  const now = Date.now();
  await execute(
    `INSERT INTO mcp_oauth_requests (id, client_id, redirect_uri, code_challenge, access, state, resource, created_at, expires_at)
     VALUES (:id, :cid, :uri, :cc, :access, :state, :resource, :now, :exp)`,
    {
      id,
      cid: r.client.id,
      uri: r.redirectUri,
      cc: r.codeChallenge,
      access: r.access,
      state: r.state ?? null,
      resource: r.resource,
      now: nowIso(now),
      exp: nowIso(now + REQUEST_TTL_MS),
    },
  );
  return id;
}

interface RequestRow {
  id: string;
  client_id: string;
  redirect_uri: string;
  code_challenge: string;
  access: string;
  state: string | null;
  resource: string;
  expires_at: string;
  used_at: string | null;
}

async function liveRequest(id: string): Promise<{ row: RequestRow; client: OAuthClient } | null> {
  const row = await queryOne<RequestRow>(
    "SELECT * FROM mcp_oauth_requests WHERE id = :id AND used_at IS NULL AND expires_at > :now",
    { id, now: nowIso() },
  );
  if (!row) return null;
  const client = await getClient(row.client_id);
  return client ? { row, client } : null;
}

export async function readAuthorizationRequest(id: string): Promise<OAuthAuthorizationRequestWire | null> {
  const live = await liveRequest(id);
  if (!live) return null;
  return {
    id: live.row.id,
    client: clientSummary(live.client, live.row.redirect_uri),
    requestedAccess: live.row.access === "read" ? "read" : "write",
    expiresAt: live.row.expires_at,
  };
}

/** Build the client's redirect URI with the response parameters (RFC 9207 adds `iss`). */
export function buildRedirect(redirectUri: string, params: Record<string, string | null | undefined>): string {
  const u = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) {
    if (v !== null && v !== undefined) u.searchParams.set(k, v);
  }
  return u.toString();
}

export type DecisionResult =
  | { ok: true; redirectTo: string }
  | { ok: false; reason: "not_found" | "access_exceeds_request" };

/**
 * Answer a pending authorization as the signed-in user. Approving mints the
 * one-time code; denying sends `access_denied`. Either way the request is used
 * up, so the same consent page can't be answered twice.
 */
export async function decideAuthorizationRequest(
  id: string,
  userId: string,
  sessionVersion: number,
  decision: { approve: boolean; access?: OAuthAccess },
  issuer: string,
): Promise<DecisionResult> {
  const live = await liveRequest(id);
  if (!live) return { ok: false, reason: "not_found" };
  const { row, client } = live;
  if (decision.approve && decision.access === "write" && row.access === "read") {
    return { ok: false, reason: "access_exceeds_request" };
  }
  const claimed = await execute(
    "UPDATE mcp_oauth_requests SET used_at = :now WHERE id = :id AND used_at IS NULL",
    { id, now: nowIso() },
  );
  if (claimed.changes !== 1) return { ok: false, reason: "not_found" };

  if (!decision.approve) {
    audit("oauth.consent.denied", { userId, clientId: client.id });
    return {
      ok: true,
      redirectTo: buildRedirect(row.redirect_uri, {
        error: "access_denied",
        error_description: "The user did not allow access",
        state: row.state,
        iss: issuer,
      }),
    };
  }

  const access: OAuthAccess = decision.access ?? "read";
  const code = randomToken("lumo_code_");
  const now = Date.now();
  await execute(
    `INSERT INTO mcp_oauth_codes
       (code_hash, client_id, user_id, access, redirect_uri, code_challenge, resource, session_version, expires_at)
     VALUES (:hash, :cid, :uid, :access, :uri, :cc, :resource, :sv, :exp)`,
    {
      hash: sha256(code),
      cid: client.id,
      uid: userId,
      access,
      uri: row.redirect_uri,
      cc: row.code_challenge,
      resource: row.resource,
      sv: sessionVersion,
      exp: nowIso(now + CODE_TTL_MS),
    },
  );
  audit("oauth.consent.approved", { userId, clientId: client.id, access });
  return { ok: true, redirectTo: buildRedirect(row.redirect_uri, { code, state: row.state, iss: issuer }) };
}

// ── Tokens ────────────────────────────────────────────────────────────────────

interface CodeRow {
  code_hash: string;
  client_id: string;
  user_id: string;
  access: string;
  redirect_uri: string;
  code_challenge: string;
  resource: string;
  session_version: number;
  expires_at: string;
  used_at: string | null;
  grant_id: string | null;
}

interface GrantRow {
  id: string;
  user_id: string;
  client_id: string;
  access: string;
  resource: string;
  session_version: number;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}

async function userSessionVersion(userId: string): Promise<number | null> {
  const u = await queryOne<{ session_version: number }>("SELECT session_version FROM users WHERE id = :id", {
    id: userId,
  });
  return u ? Number(u.session_version ?? 0) : null;
}

async function issueTokens(grantId: string, userId: string, access: OAuthAccess, now: number): Promise<OAuthTokenResponse> {
  const accessToken = randomToken("lumo_at_");
  const refreshToken = randomToken("lumo_rt_");
  await batch([
    {
      sql: `INSERT INTO mcp_oauth_tokens (token_hash, grant_id, user_id, kind, created_at, expires_at)
            VALUES (:hash, :gid, :uid, 'access', :now, :exp)`,
      args: { hash: sha256(accessToken), gid: grantId, uid: userId, now: nowIso(now), exp: nowIso(now + ACCESS_TTL_MS) },
    },
    {
      sql: `INSERT INTO mcp_oauth_tokens (token_hash, grant_id, user_id, kind, created_at, expires_at)
            VALUES (:hash, :gid, :uid, 'refresh', :now, :exp)`,
      args: { hash: sha256(refreshToken), gid: grantId, uid: userId, now: nowIso(now), exp: nowIso(now + REFRESH_TTL_MS) },
    },
    {
      sql: "UPDATE mcp_oauth_grants SET last_used_at = :now WHERE id = :gid",
      args: { gid: grantId, now: nowIso(now) },
    },
  ]);
  return {
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: Math.floor(ACCESS_TTL_MS / 1000),
    refresh_token: refreshToken,
    scope: scopeString(access),
  };
}

/** End a grant: mark it revoked and drop its tokens. */
export async function endGrant(grantId: string, reason: string): Promise<void> {
  const grant = await queryOne<GrantRow>("SELECT * FROM mcp_oauth_grants WHERE id = :id", { id: grantId });
  await batch([
    {
      sql: "UPDATE mcp_oauth_grants SET revoked_at = :now WHERE id = :id AND revoked_at IS NULL",
      args: { id: grantId, now: nowIso() },
    },
    { sql: "DELETE FROM mcp_oauth_tokens WHERE grant_id = :id", args: { id: grantId } },
  ]);
  if (grant) audit("oauth.grant.ended", { userId: grant.user_id, clientId: grant.client_id, grantId, reason });
}

export async function exchangeCode(
  client: OAuthClient,
  p: { code?: string; redirectUri?: string; codeVerifier?: string; resource?: string },
): Promise<OAuthTokenResponse> {
  if (!p.code) throw new OAuthError("invalid_request", "code is required");
  if (!p.codeVerifier) throw new OAuthError("invalid_request", "code_verifier is required");
  if (!p.redirectUri) throw new OAuthError("invalid_request", "redirect_uri is required");

  const hash = sha256(p.code);
  const row = await queryOne<CodeRow>("SELECT * FROM mcp_oauth_codes WHERE code_hash = :hash", { hash });
  if (!row) throw new OAuthError("invalid_grant", "Unknown or expired code");
  if (row.used_at) {
    // A code presented twice: someone else may hold it. End what it produced.
    if (row.grant_id) await endGrant(row.grant_id, "code_reused");
    throw new OAuthError("invalid_grant", "This code was already used");
  }
  if (row.expires_at <= nowIso()) throw new OAuthError("invalid_grant", "The code expired");
  if (row.client_id !== client.id) throw new OAuthError("invalid_grant", "The code was issued to another client");
  if (row.redirect_uri !== p.redirectUri) throw new OAuthError("invalid_grant", "redirect_uri does not match");
  if (!pkceMatches(p.codeVerifier, row.code_challenge)) throw new OAuthError("invalid_grant", "code_verifier does not match");
  if (p.resource && !sameResource(p.resource, row.resource)) {
    throw new OAuthError("invalid_target", "resource does not match the authorization");
  }
  const sv = await userSessionVersion(row.user_id);
  if (sv === null || sv !== Number(row.session_version)) {
    throw new OAuthError("invalid_grant", "The account signed out everywhere since this code was issued");
  }

  const now = Date.now();
  const grantId = "lumo_grant_" + nanoid(20);
  const claimed = await execute(
    "UPDATE mcp_oauth_codes SET used_at = :now, grant_id = :gid WHERE code_hash = :hash AND used_at IS NULL",
    { hash, now: nowIso(now), gid: grantId },
  );
  if (claimed.changes !== 1) throw new OAuthError("invalid_grant", "This code was already used");

  // Reconnecting the same app replaces its earlier connection.
  const previous = await query<{ id: string }>(
    "SELECT id FROM mcp_oauth_grants WHERE user_id = :uid AND client_id = :cid AND revoked_at IS NULL",
    { uid: row.user_id, cid: client.id },
  );
  for (const g of previous) await endGrant(g.id, "replaced");

  const access: OAuthAccess = row.access === "write" ? "write" : "read";
  await batch([
    {
      sql: `INSERT INTO mcp_oauth_grants (id, user_id, client_id, access, resource, session_version, created_at)
            VALUES (:id, :uid, :cid, :access, :resource, :sv, :now)`,
      args: { id: grantId, uid: row.user_id, cid: client.id, access, resource: row.resource, sv, now: nowIso(now) },
    },
    { sql: "UPDATE mcp_oauth_clients SET last_used_at = :now WHERE client_id = :cid", args: { cid: client.id, now: nowIso(now) } },
  ]);
  audit("oauth.grant.created", { userId: row.user_id, clientId: client.id, grantId, access });
  return issueTokens(grantId, row.user_id, access, now);
}

interface TokenRow {
  token_hash: string;
  grant_id: string;
  user_id: string;
  kind: string;
  expires_at: string;
  used_at: string | null;
}

export async function refreshTokens(
  client: OAuthClient,
  p: { refreshToken?: string; resource?: string; scope?: string },
): Promise<OAuthTokenResponse> {
  if (!p.refreshToken) throw new OAuthError("invalid_request", "refresh_token is required");
  const hash = sha256(p.refreshToken);
  const tok = await queryOne<TokenRow>(
    "SELECT * FROM mcp_oauth_tokens WHERE token_hash = :hash AND kind = 'refresh'",
    { hash },
  );
  if (!tok) throw new OAuthError("invalid_grant", "Unknown, expired or revoked refresh token");
  const grant = await queryOne<GrantRow>("SELECT * FROM mcp_oauth_grants WHERE id = :id", { id: tok.grant_id });
  if (!grant || grant.revoked_at) throw new OAuthError("invalid_grant", "This connection was ended");
  if (grant.client_id !== client.id) throw new OAuthError("invalid_grant", "The token was issued to another client");
  if (tok.used_at) {
    await endGrant(grant.id, "refresh_reused");
    throw new OAuthError("invalid_grant", "This refresh token was already used; the connection was ended");
  }
  if (tok.expires_at <= nowIso()) throw new OAuthError("invalid_grant", "The refresh token expired");
  if (p.resource && !sameResource(p.resource, grant.resource)) {
    throw new OAuthError("invalid_target", "resource does not match the grant");
  }
  const access: OAuthAccess = grant.access === "write" ? "write" : "read";
  if (access === "read" && (p.scope ?? "").split(/\s+/).includes("lumo.write")) {
    throw new OAuthError("invalid_scope", "The grant is read-only");
  }
  const sv = await userSessionVersion(grant.user_id);
  if (sv === null || sv !== Number(grant.session_version)) {
    await endGrant(grant.id, "session_version");
    throw new OAuthError("invalid_grant", "The account signed out everywhere; connect again");
  }

  const now = Date.now();
  const claimed = await execute(
    "UPDATE mcp_oauth_tokens SET used_at = :now WHERE token_hash = :hash AND used_at IS NULL",
    { hash, now: nowIso(now) },
  );
  if (claimed.changes !== 1) {
    await endGrant(grant.id, "refresh_reused");
    throw new OAuthError("invalid_grant", "This refresh token was already used; the connection was ended");
  }
  // The used refresh token stays (marked) so a replay is recognised; old access tokens expire on their own.
  return issueTokens(grant.id, grant.user_id, access, now);
}

/** RFC 7009. Revoking either token of a grant ends the grant. Unknown tokens are not an error. */
export async function revokeToken(rawToken: string, clientId: string | null): Promise<void> {
  const tok = await queryOne<TokenRow>("SELECT * FROM mcp_oauth_tokens WHERE token_hash = :hash", {
    hash: sha256(rawToken),
  });
  if (!tok) return;
  const grant = await queryOne<GrantRow>("SELECT * FROM mcp_oauth_grants WHERE id = :id", { id: tok.grant_id });
  if (!grant) return;
  if (clientId && grant.client_id !== clientId) return;
  await endGrant(grant.id, "client_revoked");
}

export interface AccessTokenInfo {
  userId: string;
  grantId: string;
  clientId: string;
  access: OAuthAccess;
  sessionVersion: number;
}

/**
 * Check an access token presented to the MCP endpoint. Null for anything that
 * shouldn't work: unknown, expired, a refresh token, an ended grant, another
 * resource, or an account that signed out everywhere since.
 */
export async function verifyAccessToken(rawToken: string, resource: string): Promise<AccessTokenInfo | null> {
  if (!rawToken.startsWith("lumo_at_")) return null;
  const row = await queryOne<TokenRow & GrantRow & { grant_revoked_at: string | null; grant_sv: number; current_sv: number | null }>(
    `SELECT t.token_hash, t.grant_id, t.kind, t.expires_at,
            g.user_id, g.client_id, g.access, g.resource, g.last_used_at,
            g.revoked_at AS grant_revoked_at, g.session_version AS grant_sv,
            u.session_version AS current_sv
       FROM mcp_oauth_tokens t
       JOIN mcp_oauth_grants g ON g.id = t.grant_id
       LEFT JOIN users u ON u.id = g.user_id
      WHERE t.token_hash = :hash`,
    { hash: sha256(rawToken) },
  );
  if (!row || row.kind !== "access") return null;
  const now = Date.now();
  if (row.expires_at <= nowIso(now) || row.grant_revoked_at) return null;
  if (!sameResource(row.resource, resource)) return null;
  if (row.current_sv === null || Number(row.current_sv) !== Number(row.grant_sv)) return null;

  if (!row.last_used_at || Date.parse(row.last_used_at) < now - LAST_USED_RESOLUTION_MS) {
    await execute("UPDATE mcp_oauth_grants SET last_used_at = :now WHERE id = :id", { id: row.grant_id, now: nowIso(now) });
  }
  return {
    userId: row.user_id,
    grantId: row.grant_id,
    clientId: row.client_id,
    access: row.access === "write" ? "write" : "read",
    sessionVersion: Number(row.grant_sv),
  };
}

// ── Connected apps (account page) ─────────────────────────────────────────────

/** Grants still in force: not ended, with a refresh token that still works. */
export async function listGrants(userId: string): Promise<OAuthGrantWire[]> {
  const now = nowIso();
  const rows = await query<GrantRow & { name: string | null; redirect_uris: string }>(
    `SELECT g.*, c.name, c.redirect_uris
       FROM mcp_oauth_grants g
       JOIN mcp_oauth_clients c ON c.client_id = g.client_id
      WHERE g.user_id = :uid AND g.revoked_at IS NULL
        AND EXISTS (SELECT 1 FROM mcp_oauth_tokens t
                     WHERE t.grant_id = g.id AND t.kind = 'refresh' AND t.used_at IS NULL AND t.expires_at > :now)
      ORDER BY g.created_at DESC`,
    { uid: userId, now },
  );
  return rows.map((r) => {
    const uris = JSON.parse(r.redirect_uris) as string[];
    return {
      id: r.id,
      client: { id: r.client_id, name: r.name, redirectHost: redirectHost(uris[0] ?? "") },
      access: r.access === "write" ? "write" : "read",
      createdAt: r.created_at,
      lastUsedAt: r.last_used_at,
    };
  });
}

/** Disconnect one app from the account. False when it isn't this account's live grant. */
export async function revokeGrantForUser(userId: string, grantId: string): Promise<boolean> {
  const g = await queryOne<{ id: string }>(
    "SELECT id FROM mcp_oauth_grants WHERE id = :id AND user_id = :uid AND revoked_at IS NULL",
    { id: grantId, uid: userId },
  );
  if (!g) return false;
  await endGrant(grantId, "user_disconnected");
  return true;
}

// ── Housekeeping ──────────────────────────────────────────────────────────────

/**
 * Remove what can no longer be used: expired requests and codes, expired
 * tokens, ended or lapsed grants, and clients with no grant left that nobody
 * has used for {@link CLIENT_IDLE_MS}. Runs at boot and daily.
 */
export async function pruneOAuthServer(now = Date.now()): Promise<number> {
  const hourAgo = nowIso(now - 60 * 60 * 1000);
  const dayAgo = nowIso(now - 24 * 60 * 60 * 1000);
  const nowS = nowIso(now);
  const idleCutoff = nowIso(now - CLIENT_IDLE_MS);
  let removed = 0;
  removed += (await execute("DELETE FROM mcp_oauth_requests WHERE expires_at < :t", { t: hourAgo })).changes;
  removed += (await execute("DELETE FROM mcp_oauth_codes WHERE expires_at < :t", { t: hourAgo })).changes;
  removed += (await execute("DELETE FROM mcp_oauth_tokens WHERE expires_at < :t", { t: dayAgo })).changes;
  // A grant with no working refresh token left can't come back; end it quietly.
  removed += (
    await execute(
      `DELETE FROM mcp_oauth_grants
        WHERE (revoked_at IS NOT NULL AND revoked_at < :day)
           OR (created_at < :day AND NOT EXISTS (
                 SELECT 1 FROM mcp_oauth_tokens t
                  WHERE t.grant_id = mcp_oauth_grants.id AND t.kind = 'refresh'
                    AND t.used_at IS NULL AND t.expires_at > :now))`,
      { day: dayAgo, now: nowS },
    )
  ).changes;
  removed += (
    await execute(
      `DELETE FROM mcp_oauth_tokens
        WHERE NOT EXISTS (SELECT 1 FROM mcp_oauth_grants g WHERE g.id = mcp_oauth_tokens.grant_id)`,
    )
  ).changes;
  removed += (
    await execute(
      `DELETE FROM mcp_oauth_clients
        WHERE COALESCE(last_used_at, created_at) < :idle
          AND NOT EXISTS (SELECT 1 FROM mcp_oauth_grants g WHERE g.client_id = mcp_oauth_clients.client_id)`,
      { idle: idleCutoff },
    )
  ).changes;
  return removed;
}
