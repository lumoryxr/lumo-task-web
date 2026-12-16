import { z } from "zod";

/**
 * OAuth 2.1 authorization server for AI apps — the contract behind "connect
 * Lumo to Claude / ChatGPT / Cursor" over MCP.
 *
 * Lumo is its own authorization server. An AI client finds it from the MCP
 * endpoint's 401 (`WWW-Authenticate: Bearer resource_metadata=…`), reads the
 * metadata documents below, registers itself (Dynamic Client Registration,
 * RFC 7591), sends the user to `/oauth/authorize`, and swaps the code for
 * tokens at `/oauth/token` with PKCE (S256 only).
 *
 * The user approves the connection on a page of the web app, signed in as
 * themselves; the app reads and answers the pending request through the
 * bearer-authenticated `/v1/oauth/*` endpoints. The same page area lists the
 * connected apps and can disconnect them.
 *
 * Two access levels, as OAuth scopes:
 *   • `lumo.read`  — read tasks, projects, plans and stats.
 *   • `lumo.write` — also create, change, complete and delete tasks.
 * A grant with `lumo.write` always includes `lumo.read`.
 *
 * Endpoints outside `/v1` follow the OAuth RFCs for their bodies and errors
 * (`{ error, error_description }`, form-encoded requests), because that is what
 * every OAuth client expects; `/v1/oauth/*` uses Lumo's own envelope.
 */

// ── Scopes ────────────────────────────────────────────────────────────────────

export const OAUTH_SCOPES = ["lumo.read", "lumo.write"] as const;
export const OAuthScopeSchema = z.enum(OAUTH_SCOPES);
export type OAuthScope = z.infer<typeof OAuthScopeSchema>;

/** What the user lets an app do: read only, or read and write. */
export const OAuthAccessSchema = z.enum(["read", "write"]);
export type OAuthAccess = z.infer<typeof OAuthAccessSchema>;

// ── Discovery documents ───────────────────────────────────────────────────────

/** RFC 9728 protected resource metadata, served for the MCP endpoint. */
export const OAuthProtectedResourceMetadataSchema = z.object({
  resource: z.string(),
  authorization_servers: z.array(z.string()).min(1),
  scopes_supported: z.array(z.string()),
  bearer_methods_supported: z.array(z.string()),
  resource_name: z.string(),
  resource_documentation: z.string().optional(),
});
export type OAuthProtectedResourceMetadata = z.infer<typeof OAuthProtectedResourceMetadataSchema>;

/** RFC 8414 authorization server metadata. */
export const OAuthAuthorizationServerMetadataSchema = z.object({
  issuer: z.string(),
  authorization_endpoint: z.string(),
  token_endpoint: z.string(),
  registration_endpoint: z.string(),
  revocation_endpoint: z.string(),
  scopes_supported: z.array(z.string()),
  response_types_supported: z.array(z.string()),
  response_modes_supported: z.array(z.string()),
  grant_types_supported: z.array(z.string()),
  code_challenge_methods_supported: z.array(z.string()),
  token_endpoint_auth_methods_supported: z.array(z.string()),
  revocation_endpoint_auth_methods_supported: z.array(z.string()),
  /** RFC 9207: the authorization response carries `iss`. */
  authorization_response_iss_parameter_supported: z.literal(true),
  service_documentation: z.string().optional(),
});
export type OAuthAuthorizationServerMetadata = z.infer<typeof OAuthAuthorizationServerMetadataSchema>;

// ── Dynamic Client Registration (RFC 7591) ────────────────────────────────────

/**
 * What a client sends to register. Unknown metadata is accepted and dropped,
 * as RFC 7591 asks; whether each redirect URI is allowed (https, or http on a
 * loopback host for local tools) is checked by the server and answered with
 * `invalid_redirect_uri`.
 */
export const OAuthClientRegistrationBodySchema = z.object({
  redirect_uris: z.array(z.string().max(2000)).min(1).max(10),
  client_name: z.string().trim().max(200).optional(),
  client_uri: z.string().max(2000).optional(),
  logo_uri: z.string().max(2000).optional(),
  scope: z.string().max(500).optional(),
  grant_types: z.array(z.string().max(100)).max(10).optional(),
  response_types: z.array(z.string().max(100)).max(10).optional(),
  token_endpoint_auth_method: z.string().max(100).optional(),
  software_id: z.string().max(200).optional(),
  software_version: z.string().max(100).optional(),
});
export type OAuthClientRegistrationBody = z.infer<typeof OAuthClientRegistrationBodySchema>;

export const OAuthClientRegistrationResponseSchema = z.object({
  client_id: z.string(),
  /** Only for a client that asked for `client_secret_post` / `client_secret_basic`. Shown once. */
  client_secret: z.string().optional(),
  client_id_issued_at: z.number().int(),
  /** 0 = the secret does not expire. Present when a secret is issued. */
  client_secret_expires_at: z.number().int().optional(),
  client_name: z.string().optional(),
  redirect_uris: z.array(z.string()),
  grant_types: z.array(z.string()),
  response_types: z.array(z.string()),
  token_endpoint_auth_method: z.string(),
  scope: z.string(),
});
export type OAuthClientRegistrationResponse = z.infer<typeof OAuthClientRegistrationResponseSchema>;

// ── Authorization request ─────────────────────────────────────────────────────

/**
 * `GET /oauth/authorize` query. Every field is optional at the schema level so
 * the server can answer a missing or wrong one the OAuth way: an unknown
 * client or redirect URI gets an error page, anything else is reported back to
 * the client's redirect URI as `?error=…`.
 */
export const OAuthAuthorizeQuerySchema = z.object({
  response_type: z.string().max(100).optional(),
  client_id: z.string().max(200).optional(),
  redirect_uri: z.string().max(2000).optional(),
  scope: z.string().max(500).optional(),
  state: z.string().max(2000).optional(),
  code_challenge: z.string().max(200).optional(),
  code_challenge_method: z.string().max(20).optional(),
  resource: z.string().max(2000).optional(),
});
export type OAuthAuthorizeQuery = z.infer<typeof OAuthAuthorizeQuerySchema>;

// ── Token endpoint (form-encoded) ─────────────────────────────────────────────

export const OAuthTokenBodySchema = z.object({
  grant_type: z.string().max(100),
  code: z.string().max(200).optional(),
  redirect_uri: z.string().max(2000).optional(),
  code_verifier: z.string().max(200).optional(),
  refresh_token: z.string().max(200).optional(),
  client_id: z.string().max(200).optional(),
  client_secret: z.string().max(200).optional(),
  resource: z.string().max(2000).optional(),
  scope: z.string().max(500).optional(),
});
export type OAuthTokenBody = z.infer<typeof OAuthTokenBodySchema>;

export const OAuthTokenResponseSchema = z.object({
  access_token: z.string(),
  token_type: z.literal("Bearer"),
  expires_in: z.number().int().positive(),
  refresh_token: z.string(),
  scope: z.string(),
});
export type OAuthTokenResponse = z.infer<typeof OAuthTokenResponseSchema>;

/** RFC 7009 token revocation (form-encoded). Always answered 200. */
export const OAuthRevokeBodySchema = z.object({
  token: z.string().max(200),
  token_type_hint: z.string().max(50).optional(),
  client_id: z.string().max(200).optional(),
  client_secret: z.string().max(200).optional(),
});
export type OAuthRevokeBody = z.infer<typeof OAuthRevokeBodySchema>;

/** The RFC 6749 error body used by `/oauth/register`, `/oauth/token` and `/oauth/revoke`. */
export const OAuthErrorSchema = z.object({
  error: z.string(),
  error_description: z.string().optional(),
});
export type OAuthError = z.infer<typeof OAuthErrorSchema>;

// ── Consent (web app, bearer) ─────────────────────────────────────────────────

export const OAuthClientSummarySchema = z.object({
  id: z.string(),
  /** The name the app registered with. Self-declared, so the page says so. */
  name: z.string().nullable(),
  /** Host the app sends the user back to (e.g. `claude.ai`) — the part a user can check. */
  redirectHost: z.string(),
});
export type OAuthClientSummary = z.infer<typeof OAuthClientSummarySchema>;

/** A pending authorization the signed-in user is asked to approve. */
export const OAuthAuthorizationRequestWireSchema = z.object({
  id: z.string(),
  client: OAuthClientSummarySchema,
  /** The most the app asked for; the user may grant less (read only). */
  requestedAccess: OAuthAccessSchema,
  /** ISO-8601; after this the request is gone and the app has to start over. */
  expiresAt: z.string(),
});
export type OAuthAuthorizationRequestWire = z.infer<typeof OAuthAuthorizationRequestWireSchema>;

export const OAuthDecisionBodySchema = z
  .object({
    approve: z.boolean(),
    /** Required when approving. Can't exceed `requestedAccess`. */
    access: OAuthAccessSchema.optional(),
  })
  .refine((b) => !b.approve || b.access !== undefined, {
    message: "Choose read or read and write",
    path: ["access"],
  });
export type OAuthDecisionBody = z.infer<typeof OAuthDecisionBodySchema>;

export const OAuthDecisionResponseSchema = z.object({
  /** Where the browser goes next: the app's redirect URI with `code` or `error`. */
  redirectTo: z.string(),
});
export type OAuthDecisionResponse = z.infer<typeof OAuthDecisionResponseSchema>;

// ── Connected apps (web app, bearer) ──────────────────────────────────────────

export const OAuthGrantWireSchema = z.object({
  id: z.string(),
  client: OAuthClientSummarySchema,
  access: OAuthAccessSchema,
  createdAt: z.string(),
  /** Last time the app used or refreshed its access (ISO-8601), if ever. */
  lastUsedAt: z.string().nullable(),
});
export type OAuthGrantWire = z.infer<typeof OAuthGrantWireSchema>;

export const OAuthGrantListResponseSchema = z.object({
  grants: z.array(OAuthGrantWireSchema),
});
export type OAuthGrantListResponse = z.infer<typeof OAuthGrantListResponseSchema>;

/** Scopes a grant of this access level carries. */
export function scopesForAccess(access: OAuthAccess): OAuthScope[] {
  return access === "write" ? ["lumo.read", "lumo.write"] : ["lumo.read"];
}
