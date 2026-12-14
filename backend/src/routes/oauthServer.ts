/**
 * The public OAuth 2.1 endpoints AI apps talk to (discovery, registration,
 * authorize, token, revoke). Mounted at the app root because OAuth clients look
 * for them there. Bodies and errors follow the OAuth RFCs, not Lumo's own
 * envelope; the logic lives in lib/oauthServer.ts.
 */
import { Hono, type Context } from "hono";
import {
  OAUTH_SCOPES,
  OAuthClientRegistrationBodySchema,
  OAuthAuthorizeQuerySchema,
  OAuthTokenBodySchema,
  OAuthRevokeBodySchema,
  type OAuthProtectedResourceMetadata,
  type OAuthAuthorizationServerMetadata,
} from "@lumo/contracts";
import type { Variables } from "../env.js";
import { validate } from "../lib/validate.js";
import { createRateLimiter } from "../lib/rateLimit.js";
import { getClientIp } from "../lib/clientIp.js";
import { apiBaseUrl, appBaseUrl, spaRouteUrl } from "../lib/appBaseUrl.js";
import { log } from "../lib/logger.js";
import {
  OAuthError,
  registerClient,
  getClient,
  redirectUriMatches,
  accessFromScope,
  sameResource,
  createAuthorizationRequest,
  buildRedirect,
  authenticateClient,
  parseBasicAuth,
  exchangeCode,
  refreshTokens,
  revokeToken,
} from "../lib/oauthServer.js";

type Env = { Variables: Variables };
const app = new Hono<Env>();

/** The MCP endpoint is the one protected resource; the API origin is the issuer. */
export function mcpResourceUrl(c: Context): string {
  return `${apiBaseUrl(c)}/mcp`;
}

const byIp = (c: Context<Env>) => getClientIp(c);
// Each AI app registers once when it is added; 20 an hour per IP is plenty.
const registerLimit = createRateLimiter<Env>(20, 60 * 60_000, byIp);
const authorizeLimit = createRateLimiter<Env>(30, 60_000, byIp);
const tokenLimit = createRateLimiter<Env>(60, 60_000, byIp);

function oauthError(c: Context, err: OAuthError) {
  if (err.status === 401) c.header("WWW-Authenticate", 'Basic realm="lumo"');
  c.header("Cache-Control", "no-store");
  return c.json({ error: err.error, error_description: err.description }, err.status);
}

function unexpected(c: Context<Env>, route: string, err: unknown) {
  log("error", {
    requestId: c.get("requestId"),
    route,
    msg: err instanceof Error ? err.message : String(err),
  });
  return c.json({ error: "server_error", error_description: "Internal server error" }, 500);
}

// ── Discovery ─────────────────────────────────────────────────────────────────

function protectedResourceMetadata(c: Context): OAuthProtectedResourceMetadata {
  return {
    resource: mcpResourceUrl(c),
    authorization_servers: [apiBaseUrl(c)],
    scopes_supported: [...OAUTH_SCOPES],
    bearer_methods_supported: ["header"],
    resource_name: "Lumo",
    resource_documentation: "https://github.com/lumoryxr/lumo-task-web/blob/main/docs/mcp/README.md",
  };
}

app.get("/.well-known/oauth-protected-resource", (c) => c.json(protectedResourceMetadata(c)));
app.get("/.well-known/oauth-protected-resource/mcp", (c) => c.json(protectedResourceMetadata(c)));

app.get("/.well-known/oauth-authorization-server", (c) => {
  const base = apiBaseUrl(c);
  const doc: OAuthAuthorizationServerMetadata = {
    issuer: base,
    authorization_endpoint: `${base}/oauth/authorize`,
    token_endpoint: `${base}/oauth/token`,
    registration_endpoint: `${base}/oauth/register`,
    revocation_endpoint: `${base}/oauth/revoke`,
    scopes_supported: [...OAUTH_SCOPES],
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
    revocation_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
    authorization_response_iss_parameter_supported: true,
    service_documentation: "https://github.com/lumoryxr/lumo-task-web/blob/main/docs/mcp/README.md",
  };
  return c.json(doc);
});

// ── Registration ──────────────────────────────────────────────────────────────

app.post("/oauth/register", registerLimit, async (c) => {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return oauthError(c, new OAuthError("invalid_client_metadata", "The body must be a JSON object"));
  }
  const parsed = OAuthClientRegistrationBodySchema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const where = first?.path.join(".") || "body";
    const code = where.startsWith("redirect_uris") ? "invalid_redirect_uri" : "invalid_client_metadata";
    return oauthError(c, new OAuthError(code, `${where}: ${first?.message ?? "invalid"}`));
  }
  try {
    const client = await registerClient(parsed.data);
    c.header("Cache-Control", "no-store");
    return c.json(client, 201);
  } catch (err) {
    if (err instanceof OAuthError) return oauthError(c, err);
    return unexpected(c, "POST /oauth/register", err);
  }
});

// ── Authorization ─────────────────────────────────────────────────────────────

/**
 * Shown when the request can't safely be sent back to the app (unknown client
 * or redirect URI). Static text only: nothing from the request is echoed.
 */
const AUTHORIZE_ERROR_HTML = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Lumo · 连接没有成功</title>
<style>body{font-family:system-ui,-apple-system,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1.5rem;line-height:1.6;color:#222}h1{font-size:1.25rem}p{color:#555}</style>
</head><body>
<h1>这个连接链接无效</h1>
<p>发起连接的 AI 应用没有在 Lumo 登记，或者回跳地址不对。请回到那个应用，重新添加 Lumo。</p>
<h1>This connection link is not valid</h1>
<p>The AI app that sent you here isn't registered with Lumo, or its return address doesn't match. Go back to the app and add Lumo again.</p>
</body></html>`;

function authorizeErrorPage(c: Context) {
  c.header("Cache-Control", "no-store");
  return c.html(AUTHORIZE_ERROR_HTML, 400);
}

app.get("/oauth/authorize", authorizeLimit, validate("query", OAuthAuthorizeQuerySchema), async (c) => {
  const q = c.req.valid("query");
  try {
    const client = q.client_id ? await getClient(q.client_id) : null;
    if (!client) return authorizeErrorPage(c);
    const redirectUri = q.redirect_uri ?? (client.redirectUris.length === 1 ? client.redirectUris[0] : undefined);
    if (!redirectUri || !redirectUriMatches(client.redirectUris, redirectUri)) return authorizeErrorPage(c);

    const issuer = apiBaseUrl(c);
    const back = (error: string, description: string) =>
      c.redirect(buildRedirect(redirectUri, { error, error_description: description, state: q.state, iss: issuer }), 302);

    if (q.response_type !== "code") return back("unsupported_response_type", "Only response_type=code is supported");
    if (!q.code_challenge) return back("invalid_request", "code_challenge is required (PKCE)");
    if ((q.code_challenge_method ?? "plain") !== "S256") {
      return back("invalid_request", "code_challenge_method must be S256");
    }
    if (!/^[A-Za-z0-9\-_]{43}$/.test(q.code_challenge)) {
      return back("invalid_request", "code_challenge must be a base64url SHA-256 (43 characters)");
    }
    const resource = mcpResourceUrl(c);
    if (q.resource && !sameResource(q.resource, resource)) {
      return back("invalid_target", `resource must be ${resource}`);
    }

    const id = await createAuthorizationRequest({
      client,
      redirectUri,
      codeChallenge: q.code_challenge,
      access: accessFromScope(q.scope),
      state: q.state,
      resource,
    });
    c.header("Cache-Control", "no-store");
    return c.redirect(spaRouteUrl(appBaseUrl(c), `/oauth/consent?request=${encodeURIComponent(id)}`), 302);
  } catch (err) {
    return unexpected(c, "GET /oauth/authorize", err);
  }
});

// ── Token & revocation (form-encoded) ─────────────────────────────────────────

async function readForm(c: Context): Promise<Record<string, string>> {
  const type = c.req.header("content-type") ?? "";
  if (!type.toLowerCase().startsWith("application/x-www-form-urlencoded")) {
    throw new OAuthError("invalid_request", "The body must be application/x-www-form-urlencoded");
  }
  const params = new URLSearchParams(await c.req.text());
  const out: Record<string, string> = {};
  for (const [k, v] of params) {
    if (k in out) throw new OAuthError("invalid_request", `Parameter ${k} appears more than once`);
    out[k] = v;
  }
  return out;
}

function firstIssue(error: { issues: Array<{ path: PropertyKey[]; message: string }> }): string {
  const i = error.issues[0];
  return i ? `${i.path.map(String).join(".") || "body"}: ${i.message}` : "Invalid request";
}

app.post("/oauth/token", tokenLimit, async (c) => {
  c.header("Cache-Control", "no-store");
  c.header("Pragma", "no-cache");
  try {
    const parsed = OAuthTokenBodySchema.safeParse(await readForm(c));
    if (!parsed.success) throw new OAuthError("invalid_request", firstIssue(parsed.error));
    const b = parsed.data;
    const client = await authenticateClient(b.client_id, b.client_secret, parseBasicAuth(c.req.header("authorization")));
    if (b.grant_type === "authorization_code") {
      return c.json(
        await exchangeCode(client, {
          code: b.code,
          redirectUri: b.redirect_uri,
          codeVerifier: b.code_verifier,
          resource: b.resource,
        }),
      );
    }
    if (b.grant_type === "refresh_token") {
      return c.json(await refreshTokens(client, { refreshToken: b.refresh_token, resource: b.resource, scope: b.scope }));
    }
    throw new OAuthError("unsupported_grant_type", "grant_type must be authorization_code or refresh_token");
  } catch (err) {
    if (err instanceof OAuthError) return oauthError(c, err);
    return unexpected(c, "POST /oauth/token", err);
  }
});

app.post("/oauth/revoke", tokenLimit, async (c) => {
  try {
    const parsed = OAuthRevokeBodySchema.safeParse(await readForm(c));
    if (!parsed.success) throw new OAuthError("invalid_request", firstIssue(parsed.error));
    const b = parsed.data;
    const basic = parseBasicAuth(c.req.header("authorization"));
    let clientId: string | null = null;
    if (basic || b.client_id) {
      clientId = (await authenticateClient(b.client_id, b.client_secret, basic)).id;
    }
    await revokeToken(b.token, clientId);
    return c.body(null, 200);
  } catch (err) {
    if (err instanceof OAuthError) return oauthError(c, err);
    return unexpected(c, "POST /oauth/revoke", err);
  }
});

export default app;
