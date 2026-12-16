import { z } from "zod";
import {
  TaskCreateBodySchema,
  TaskUpdateBodySchema,
  TaskListQuerySchema,
  TaskWireSchema,
  TaskListResponseSchema,
  TaskCompleteResponseSchema,
  TaskProgressNoteCreateBodySchema,
  TaskProgressNoteUpdateBodySchema,
} from "./task.js";
import {
  PersonCreateBodySchema,
  PersonUpdateBodySchema,
  PersonWireSchema,
  PersonListResponseSchema,
} from "./person.js";
import {
  ProjectCreateBodySchema,
  ProjectUpdateBodySchema,
  ProjectMigrateBodySchema,
  ProjectMigrateResponseSchema,
  ProjectWireSchema,
  ProjectListResponseSchema,
} from "./project.js";
import {
  HabitCreateBodySchema,
  HabitUpdateBodySchema,
  HabitLogBodySchema,
  HabitMigrateBodySchema,
  HabitMigrateResponseSchema,
  HabitWireSchema,
  HabitLogWireSchema,
  HabitListResponseSchema,
} from "./habit.js";
import {
  CountdownCreateBodySchema,
  CountdownUpdateBodySchema,
  CountdownMigrateBodySchema,
  CountdownMigrateResponseSchema,
  CountdownWireSchema,
  CountdownListResponseSchema,
} from "./countdown.js";
import {
  RegisterBodySchema,
  SigninBodySchema,
  RecoveryResetBodySchema,
  ChangePasswordBodySchema,
  RefreshBodySchema,
  RefreshResponseSchema,
  RecoveryCodeResponseSchema,
  ForgotPasswordBodySchema,
  ResetPasswordBodySchema,
  GithubExchangeBodySchema,
  AuthSessionWireSchema,
  AuthOkResponseSchema,
} from "./auth.js";
import {
  AccountIdentitiesWireSchema,
  SendEmailCodeBodySchema,
  SendEmailCodeResponseSchema,
  VerifyEmailCodeBodySchema,
  GithubLinkStartResponseSchema,
  GithubLinkFinishBodySchema,
  SetPasswordBodySchema,
  ReauthBodySchema,
  GithubReauthStartResponseSchema,
} from "./account.js";
import {
  UserProfileWireSchema,
  DataExportWireSchema,
  DeleteAccountResponseSchema,
} from "./user.js";
import { SettingsPatchBodySchema, SettingsWireSchema } from "./settings.js";
import { AdminAuditQuerySchema, AdminAuditResponseSchema } from "./audit.js";
import { AdminOpsOverviewSchema } from "./ops.js";
import {
  FocusSessionBodySchema,
  FocusSessionResponseSchema,
  CompletedListResponseSchema,
  CompletedListQuerySchema,
  CompletedDayResponseSchema,
  ReopenResponseSchema,
} from "./focus.js";
import { StorageInfoWireSchema } from "./storage.js";
import {
  BreakdownRequestSchema,
  BreakdownResponseSchema,
  ClassifyRequestSchema,
  ClassifyResponseSchema,
  RecommendRequestSchema,
  RecommendResponseSchema,
  ParseRequestSchema,
  ParseResponseSchema,
  ChatRequestSchema,
  ChatResponseSchema,
  AiQuotaSchema,
  AdminAiUsageQuerySchema,
  AdminAiUsageResponseSchema,
  AdminAiQuotaPutBodySchema,
  AdminAiQuotaGrantBodySchema,
  AdminAiUserUsageResponseSchema,
} from "./ai.js";
import {
  SyncPullRequestSchema,
  SyncPullResponseSchema,
  SyncPushRequestSchema,
  SyncPushResponseSchema,
  SyncStatusResponseSchema,
  SyncCycleResponseSchema,
} from "./sync.js";
import {
  CreateFeedbackBodySchema,
  CreateFeedbackResponseSchema,
  FeedbackListResponseSchema,
  UpdateFeedbackObjectSchema,
  AdminFeedbackListResponseSchema,
  AdminFeedbackUpdateResponseSchema,
} from "./feedback.js";

import {
  OAuthProtectedResourceMetadataSchema,
  OAuthAuthorizationServerMetadataSchema,
  OAuthClientRegistrationBodySchema,
  OAuthClientRegistrationResponseSchema,
  OAuthAuthorizeQuerySchema,
  OAuthTokenBodySchema,
  OAuthTokenResponseSchema,
  OAuthRevokeBodySchema,
  OAuthErrorSchema,
  OAuthAuthorizationRequestWireSchema,
  OAuthDecisionBodySchema,
  OAuthDecisionResponseSchema,
  OAuthGrantListResponseSchema,
} from "./oauth.js";
import { McpAuthErrorSchema, McpJsonRpcMessageSchema, McpJsonRpcResponseSchema } from "./mcp.js";

/**
 * The API route registry — the single, executable description of the Lumo HTTP
 * surface.
 *
 * Why this exists
 * ---------------
 * "Contract-First" used to stop at the *schema* level: bodies lived in this
 * package, but the list of endpoints lived in three places that disagreed —
 * a hand-written OpenAPI document in `backend/src/routes/docs.ts`, a stale
 * `docs/openapi.yaml`, and the actual Hono router. Design and runtime drifted
 * silently; the published spec covered well under half the live surface.
 *
 * This registry collapses those into one. It is:
 *
 *   • the source the OpenAPI document is generated from
 *     ({@link buildOpenApiDocument}), served live at `GET /docs/openapi.json`
 *     and written to `docs/api/openapi.json`; and
 *   • the source a **parity test** diffs against the real mounted Hono routes
 *     (`backend/src/test/standards/api-registry.standards.test.ts`).
 *
 * The parity test fails in BOTH directions, which is what makes design ≡
 * runtime an enforced property rather than an aspiration: an endpoint added to
 * the router without a registry entry fails, and a registry entry with no live
 * route fails too.
 *
 * Adding an endpoint therefore means: schema here → entry here → route in the
 * backend → consumer in the frontend. In that order.
 */

// ── Types ─────────────────────────────────────────────────────────────────────

export type HttpMethod = "get" | "post" | "patch" | "put" | "delete";

/**
 * How a request proves who it is.
 *  • `public` — no credential (health, sign-in, OAuth handshake).
 *  • `bearer` — `Authorization: Bearer <JWT>`, enforced by `authMiddleware`.
 *  • `admin`  — `bearer` plus the admin allow-list (`requireAdmin`).
 */
export type AuthMode = "public" | "bearer" | "admin";

export interface ResponseDef {
  status: number;
  description: string;
  /** Omit for empty bodies or non-JSON payloads (see `contentType`). */
  schema?: z.ZodTypeAny;
  /** Defaults to `application/json`. */
  contentType?: string;
}

export interface RouteDef {
  method: HttpMethod;
  /**
   * The path EXACTLY as mounted on the Hono app, colon-style params included
   * (`/v1/tasks/:id`). This is the key the parity test compares, so it must
   * match the router literally; {@link buildOpenApiDocument} converts it to
   * OpenAPI's `{id}` form.
   */
  path: string;
  /** Groups endpoints in the rendered docs. */
  tag: string;
  summary: string;
  description?: string;
  auth: AuthMode;
  /** Request-body schema, for methods that take one. */
  request?: z.ZodTypeAny;
  /**
   * Media type of `request`. Defaults to `application/json`; the OAuth token
   * and revocation endpoints take `application/x-www-form-urlencoded`, as the
   * OAuth RFCs require.
   */
  requestContentType?: string;
  /** Query-string schema, where the route validates one. */
  query?: z.ZodTypeAny;
  /**
   * Success + notable failure responses. The universal envelope failures (401
   * unauthenticated, 400 validation, 500 internal) are appended automatically
   * by the generator, so list only what is specific to this endpoint.
   */
  responses: ResponseDef[];
}

// ── Shared response fragments ─────────────────────────────────────────────────

const ok = (description: string, schema?: z.ZodTypeAny): ResponseDef => ({
  status: 200,
  description,
  schema,
});
const created = (description: string, schema?: z.ZodTypeAny): ResponseDef => ({
  status: 201,
  description,
  schema,
});
const noContent = (description: string): ResponseDef => ({ status: 204, description });
const notFound = (description = "Resource not found, or not owned by the caller"): ResponseDef => ({
  status: 404,
  description,
});

// ── The registry ──────────────────────────────────────────────────────────────

/** Infrastructure endpoints — unauthenticated, used by probes and operators. */
const infraRoutes: RouteDef[] = [
  {
    method: "get",
    path: "/health",
    tag: "Infrastructure",
    summary: "Liveness probe",
    description:
      "Is the process up? Deliberately shallow — no DB call — because this is what the " +
      "platform health check polls; coupling it to the database would let a transient DB " +
      "blip restart-loop an otherwise-healthy instance. Use /ready for dependency health.",
    auth: "public",
    responses: [ok("Process is alive", z.object({ ok: z.literal(true) }))],
  },
  {
    method: "get",
    path: "/ready",
    tag: "Infrastructure",
    summary: "Readiness probe",
    description:
      "Can the process actually serve traffic (database reachable)? For load-balancer " +
      "draining and external monitoring.",
    auth: "public",
    responses: [
      ok("Ready to serve", z.object({ ok: z.literal(true), db: z.literal("up") })),
      {
        status: 503,
        description: "Database unreachable — do not route traffic here",
        schema: z.object({ ok: z.literal(false), db: z.literal("down") }),
      },
    ],
  },
  {
    method: "get",
    path: "/status",
    tag: "Infrastructure",
    summary: "Public status page",
    description:
      "A dependency-free HTML page that polls /health and /ready from the same origin. " +
      "Served by the backend itself, so it reports a degraded database while the process " +
      "is up; full-outage detection is the external uptime monitor's job.",
    auth: "public",
    responses: [ok("HTML status page", undefined)],
  },
  {
    method: "get",
    path: "/metrics",
    tag: "Infrastructure",
    summary: "Prometheus metrics",
    description:
      "Request volume, latency histograms, and in-flight concurrency. Disabled unless " +
      "LUMO_METRICS_TOKEN is set; when set, requires a matching Bearer token.",
    auth: "bearer",
    responses: [
      { status: 200, description: "Prometheus text exposition", contentType: "text/plain" },
      { status: 404, description: "Metrics disabled (LUMO_METRICS_TOKEN unset)" },
    ],
  },
  {
    method: "get",
    path: "/docs",
    tag: "Infrastructure",
    summary: "Swagger UI",
    auth: "public",
    responses: [ok("Interactive API explorer", undefined)],
  },
  {
    method: "get",
    path: "/docs/openapi.json",
    tag: "Infrastructure",
    summary: "OpenAPI document",
    description: "Generated from this registry — never hand-edited.",
    auth: "public",
    responses: [ok("OpenAPI 3.0.3 document", undefined)],
  },
];

const authRoutes: RouteDef[] = [
  {
    method: "post",
    path: "/v1/auth/register",
    tag: "Auth",
    summary: "Create an account",
    description:
      "Username-only registration; email is bound later. The one-time recovery code in " +
      "the response is returned EXACTLY once and is never recoverable afterwards.",
    auth: "public",
    request: RegisterBodySchema,
    responses: [
      created("Account created; session issued", AuthSessionWireSchema),
      { status: 409, description: "Username already taken" },
      {
        status: 429,
        description:
          "Rate limited (10 auth attempts / IP / minute), or SIGNUP_LIMITED: this IP has made " +
          "LUMO_SIGNUP_IP_DAILY_LIMIT accounts today (default 10, UTC day; Retry-After until midnight UTC)",
      },
    ],
  },
  {
    method: "post",
    path: "/v1/auth/signin",
    tag: "Auth",
    summary: "Sign in",
    auth: "public",
    request: SigninBodySchema,
    responses: [
      ok("Session issued", AuthSessionWireSchema),
      {
        status: 401,
        description:
          "Invalid credentials. Identical for an unknown username and a wrong password, " +
          "and the handler spends equivalent bcrypt time in both cases, so neither the " +
          "response nor its latency can enumerate accounts.",
      },
      {
        status: 429,
        description:
          "Rate limited per IP, or LOGIN_LOCKED: too many failed sign-ins for this username " +
          "(default 10 in 15 minutes, counted for unknown usernames too); Retry-After says when to try again",
      },
    ],
  },
  {
    method: "post",
    path: "/v1/auth/refresh",
    tag: "Auth",
    summary: "Exchange a refresh token for a new session",
    description: "Refresh tokens are single-use: the old token is revoked as the new pair is issued.",
    auth: "public",
    request: RefreshBodySchema,
    responses: [
      ok("New access + refresh token", RefreshResponseSchema),
      { status: 401, description: "Refresh token unknown, expired, or already used" },
    ],
  },
  {
    method: "post",
    path: "/v1/auth/signout",
    tag: "Auth",
    summary: "Sign out",
    description: "Revokes the caller's refresh tokens.",
    auth: "bearer",
    responses: [ok("Signed out", AuthOkResponseSchema)],
  },
  {
    method: "post",
    path: "/v1/auth/change-password",
    tag: "Auth",
    summary: "Change password",
    description: "Invalidates every existing session for the account.",
    auth: "bearer",
    request: ChangePasswordBodySchema,
    responses: [
      ok("Password changed; all sessions invalidated", AuthOkResponseSchema),
      { status: 401, description: "Current password incorrect" },
    ],
  },
  {
    method: "post",
    path: "/v1/auth/forgot-password",
    tag: "Auth",
    summary: "Request a password-reset email",
    description:
      "Always returns 200 whether or not the address exists — a distinguishable response " +
      "would turn this endpoint into an account-enumeration oracle.",
    auth: "public",
    request: ForgotPasswordBodySchema,
    responses: [ok("Accepted (response is identical for unknown addresses)", AuthOkResponseSchema)],
  },
  {
    method: "post",
    path: "/v1/auth/reset-password",
    tag: "Auth",
    summary: "Complete a password reset",
    auth: "public",
    request: ResetPasswordBodySchema,
    responses: [
      ok("Password reset; all sessions invalidated", AuthOkResponseSchema),
      { status: 400, description: "Reset token invalid, expired, or already consumed" },
    ],
  },
  {
    method: "post",
    path: "/v1/auth/recovery/reset",
    tag: "Auth",
    summary: "Reset a password using the one-time recovery code",
    description: "The offline fallback for accounts with no bound email. Consumes the code.",
    auth: "public",
    request: RecoveryResetBodySchema,
    responses: [
      ok("Password reset; recovery code consumed", AuthOkResponseSchema),
      { status: 401, description: "Username/code pair not valid" },
    ],
  },
  {
    method: "post",
    path: "/v1/auth/recovery-code/regenerate",
    tag: "Auth",
    summary: "Issue a fresh recovery code",
    description: "Invalidates the previous code. The plaintext is returned exactly once.",
    auth: "bearer",
    responses: [ok("New one-time recovery code", RecoveryCodeResponseSchema)],
  },
  {
    method: "get",
    path: "/v1/auth/verify-email",
    tag: "Auth",
    summary: "Old email-verification link (retired)",
    description:
      "Emails are now bound with a 6-digit code (see /v1/account/email/*). Links sent before " +
      "that change land here; nothing is verified, and the browser is sent to a page that " +
      "explains how to verify with a code.",
    auth: "public",
    responses: [{ status: 302, description: "Redirect into the app's notice page" }],
  },
];

const oauthRoutes: RouteDef[] = [
  {
    method: "get",
    path: "/v1/auth/github/config",
    tag: "Auth",
    summary: "Is GitHub sign-in available?",
    description: "Lets the client hide the button when the deployment has no GitHub app configured.",
    auth: "public",
    responses: [ok("Availability flag", z.object({ enabled: z.boolean() }))],
  },
  {
    method: "get",
    path: "/v1/auth/github/start",
    tag: "Auth",
    summary: "Begin the GitHub OAuth handshake",
    auth: "public",
    responses: [{ status: 302, description: "Redirect to GitHub's consent screen" }],
  },
  {
    method: "get",
    path: "/v1/auth/github/callback",
    tag: "Auth",
    summary: "GitHub OAuth callback",
    description: "Validates the state parameter, then redirects back into the app with a one-time code.",
    auth: "public",
    responses: [{ status: 302, description: "Redirect into the app" }],
  },
  {
    method: "post",
    path: "/v1/auth/github/exchange",
    tag: "Auth",
    summary: "Exchange the one-time OAuth code for a session",
    auth: "public",
    request: GithubExchangeBodySchema,
    responses: [
      ok("Session issued", AuthSessionWireSchema),
      { status: 401, description: "Code unknown, expired, or already used" },
    ],
  },
];

const accountRoutes: RouteDef[] = [
  {
    method: "get",
    path: "/v1/account/identities",
    tag: "Account",
    summary: "List the account's bound logins (email, GitHub)",
    auth: "bearer",
    responses: [ok("Bound identities", AccountIdentitiesWireSchema)],
  },
  {
    method: "post",
    path: "/v1/account/email/send-code",
    tag: "Account",
    summary: "Email a 6-digit code to the address being bound",
    description:
      "The code is valid for 10 minutes and 5 tries, and a new code replaces the previous one. " +
      "Limits: one code per 60 s, 5 per account per hour, 10 per address per day.",
    auth: "bearer",
    request: SendEmailCodeBodySchema,
    responses: [
      ok("Code sent", SendEmailCodeResponseSchema),
      { status: 409, description: "EMAIL_TAKEN (another account has it) or EMAIL_UNCHANGED" },
      { status: 422, description: "EMAIL_DISPOSABLE: a throwaway email domain" },
      { status: 429, description: "CODE_SEND_LIMITED; Retry-After says when to try again" },
      { status: 503, description: "EMAIL_UNAVAILABLE: the email could not be sent" },
    ],
  },
  {
    method: "post",
    path: "/v1/account/email/verify",
    tag: "Account",
    summary: "Prove the address with its code and bind it",
    description:
      "Binding a new address replaces the old one; the old address gets a notice that it was " +
      "replaced. An account that only typed this address unverified loses it.",
    auth: "bearer",
    request: VerifyEmailCodeBodySchema,
    responses: [
      ok("Email bound; the account's bindings", AccountIdentitiesWireSchema),
      { status: 400, description: "INVALID_CODE (wrong) or CODE_EXPIRED (expired, used, replaced or out of tries)" },
      { status: 409, description: "EMAIL_TAKEN: another account bound it meanwhile" },
    ],
  },
  {
    method: "delete",
    path: "/v1/account/identities/:provider",
    tag: "Account",
    summary: "Unbind the account's email or GitHub account",
    description:
      "Refused with PASSWORD_REQUIRED for an account with no password: its GitHub account is " +
      "its only way in and its email its only recovery route.",
    auth: "bearer",
    responses: [
      ok("Unbound; the account's bindings", AccountIdentitiesWireSchema),
      notFound("Nothing of that kind is bound"),
      { status: 409, description: "PASSWORD_REQUIRED" },
    ],
  },
  {
    method: "post",
    path: "/v1/account/identities/github/link-start",
    tag: "Account",
    summary: "Start binding a GitHub account to the signed-in account",
    description:
      "Returns GitHub's authorize URL. GitHub comes back through /v1/auth/github/callback, which " +
      "redirects the browser to /#/account?githubLink=<code> (or =error); the app then calls link-finish.",
    auth: "bearer",
    responses: [
      ok("Where to send the browser", GithubLinkStartResponseSchema),
      { status: 409, description: "GITHUB_ALREADY_LINKED: this account already has a GitHub account bound" },
      { status: 501, description: "OAUTH_NOT_CONFIGURED" },
    ],
  },
  {
    method: "post",
    path: "/v1/account/identities/github/link-finish",
    tag: "Account",
    summary: "Bind the GitHub account the callback parked for this account",
    description: "The code is single-use, lives 10 minutes and only works for the account that started the link.",
    auth: "bearer",
    request: GithubLinkFinishBodySchema,
    responses: [
      ok("GitHub bound; the account's bindings", AccountIdentitiesWireSchema),
      { status: 400, description: "OAUTH_STATE_INVALID: unknown, expired, used, or started by another account" },
      { status: 409, description: "GITHUB_ALREADY_LINKED: that GitHub account belongs to another Lumo account" },
    ],
  },
  {
    method: "post",
    path: "/v1/account/reauth/send-code",
    tag: "Account",
    summary: "Email a 6-digit code to confirm an irreversible action",
    description:
      "For accounts without a password: sends a code to the bound (verified) email. " +
      "The code is then given as `code` to the action, e.g. DELETE /v1/user.",
    auth: "bearer",
    responses: [
      ok("Code sent", SendEmailCodeResponseSchema),
      { status: 409, description: "NOT_ENABLED: the account has no verified email" },
      { status: 429, description: "CODE_SEND_LIMITED" },
      { status: 503, description: "EMAIL_UNAVAILABLE" },
    ],
  },
  {
    method: "post",
    path: "/v1/account/reauth/github-start",
    tag: "Account",
    summary: "Confirm an irreversible action by signing in to the bound GitHub again",
    description:
      "Returns GitHub's authorize URL. GitHub comes back through /v1/auth/github/callback, which " +
      "redirects the browser to /#/account?githubReauth=<code> (or =error); the app gives that code " +
      "as `github_code` to the action. It only counts for the GitHub account bound to this account.",
    auth: "bearer",
    responses: [
      ok("Where to send the browser", GithubReauthStartResponseSchema),
      { status: 409, description: "NOT_ENABLED: the account has no GitHub bound" },
      { status: 501, description: "OAUTH_NOT_CONFIGURED" },
    ],
  },
  {
    method: "post",
    path: "/v1/account/password/set",
    tag: "Account",
    summary: "Set a first password on an account that has none",
    description:
      "For accounts created through GitHub. Once set, the account can sign in with its username " +
      "and unbind GitHub or its email. Accounts that already have a password use /v1/auth/change-password.",
    auth: "bearer",
    request: SetPasswordBodySchema,
    responses: [
      ok("Password set", AuthOkResponseSchema),
      { status: 409, description: "PASSWORD_ALREADY_SET" },
    ],
  },
];

const userRoutes: RouteDef[] = [
  {
    method: "get",
    path: "/v1/user",
    tag: "User",
    summary: "Get the signed-in user's profile and usage stats",
    auth: "bearer",
    responses: [ok("Profile", UserProfileWireSchema)],
  },
  {
    method: "get",
    path: "/v1/user/export",
    tag: "User",
    summary: "Export all of the caller's data (GDPR/CCPA)",
    description:
      "Secret-bearing fields are never exported: AI keys and sync tokens are replaced by a " +
      "boolean flag, and the identity block omits the password hash and any stored tokens.",
    auth: "bearer",
    responses: [
      ok("Complete data bundle", DataExportWireSchema),
      { status: 429, description: "Rate limited — the export is expensive to build" },
    ],
  },
  {
    method: "delete",
    path: "/v1/user",
    tag: "User",
    summary: "Delete the account and every row it owns",
    description:
      "Irreversible right-to-erasure. The caller must prove it is the owner: the password if the " +
      "account has one, else a code from /v1/account/reauth/send-code, else a GitHub confirmation " +
      "from /v1/account/reauth/github-start. The caller's tokens stop working immediately because " +
      "the user row backing them is gone.",
    auth: "bearer",
    request: ReauthBodySchema,
    responses: [
      ok("Account erased", DeleteAccountResponseSchema),
      { status: 400, description: "VALIDATION_ERROR: no proof given, or a kind this account can't use" },
      { status: 403, description: "REAUTH_FAILED: wrong password, wrong or expired code, or another GitHub account" },
      { status: 429, description: "Rate limited" },
    ],
  },
];

const taskRoutes: RouteDef[] = [
  {
    method: "get",
    path: "/v1/tasks",
    tag: "Tasks",
    summary: "List tasks",
    description: "Keyset-paginated. Page through until `nextCursor` is null.",
    auth: "bearer",
    query: TaskListQuerySchema,
    responses: [ok("A page of tasks", TaskListResponseSchema)],
  },
  {
    method: "post",
    path: "/v1/tasks",
    tag: "Tasks",
    summary: "Create a task",
    auth: "bearer",
    request: TaskCreateBodySchema,
    responses: [
      created("The created task, or the existing one when the same account replays a client id", TaskWireSchema),
      { status: 409, description: "ID_TAKEN: the client-chosen id belongs to another record" },
    ],
  },
  {
    method: "get",
    path: "/v1/tasks/:id",
    tag: "Tasks",
    summary: "Get one task",
    auth: "bearer",
    responses: [ok("The task", TaskWireSchema), notFound()],
  },
  {
    method: "patch",
    path: "/v1/tasks/:id",
    tag: "Tasks",
    summary: "Update a task",
    auth: "bearer",
    request: TaskUpdateBodySchema,
    responses: [ok("The updated task", TaskWireSchema), notFound()],
  },
  {
    method: "delete",
    path: "/v1/tasks/:id",
    tag: "Tasks",
    summary: "Delete a task",
    description: "Soft delete — the row is tombstoned so the deletion propagates through sync.",
    auth: "bearer",
    responses: [noContent("Deleted"), notFound()],
  },
  {
    method: "post",
    path: "/v1/tasks/:id/complete",
    tag: "Tasks",
    summary: "Complete a task",
    description: "Writes a completion-history entry and advances any recurrence rule.",
    auth: "bearer",
    responses: [ok("Completion result", TaskCompleteResponseSchema), notFound()],
  },
  {
    method: "post",
    path: "/v1/tasks/:id/uncomplete",
    tag: "Tasks",
    summary: "Re-open a completed task",
    auth: "bearer",
    responses: [ok("The re-opened task", TaskWireSchema), notFound()],
  },
  {
    method: "post",
    path: "/v1/tasks/:id/progress-notes",
    tag: "Tasks",
    summary: "Add a progress note to a task",
    description:
      "Appends one dated note. Notes are only ever written through these endpoints — a task PATCH cannot replace or clear them. Sending an id that is already on the task returns the task unchanged, so a retry never duplicates.",
    auth: "bearer",
    request: TaskProgressNoteCreateBodySchema,
    responses: [
      created("The task with the note added", TaskWireSchema),
      { status: 400, description: "Invalid note, or the task already holds the maximum number of notes" },
      notFound(),
    ],
  },
  {
    method: "patch",
    path: "/v1/tasks/:id/progress-notes/:noteId",
    tag: "Tasks",
    summary: "Edit one progress note",
    description: "Changes the note's day and/or text; every other note is left as it is.",
    auth: "bearer",
    request: TaskProgressNoteUpdateBodySchema,
    responses: [ok("The task with the note changed", TaskWireSchema), notFound("Task or note not found")],
  },
  {
    method: "delete",
    path: "/v1/tasks/:id/progress-notes/:noteId",
    tag: "Tasks",
    summary: "Delete one progress note",
    description: "Removes only this note, when the user deletes it explicitly.",
    auth: "bearer",
    responses: [ok("The task with the note removed", TaskWireSchema), notFound("Task or note not found")],
  },
];

const peopleRoutes: RouteDef[] = [
  {
    method: "get",
    path: "/v1/people",
    tag: "People",
    summary: "List people",
    auth: "bearer",
    responses: [ok("A page of people", PersonListResponseSchema)],
  },
  {
    method: "post",
    path: "/v1/people",
    tag: "People",
    summary: "Create a person",
    auth: "bearer",
    request: PersonCreateBodySchema,
    responses: [
      created("The created person, or the existing one when the same account replays a client id", PersonWireSchema),
      { status: 409, description: "ID_TAKEN: the client-chosen id belongs to another record" },
    ],
  },
  {
    method: "patch",
    path: "/v1/people/:id",
    tag: "People",
    summary: "Update a person",
    auth: "bearer",
    request: PersonUpdateBodySchema,
    responses: [ok("The updated person", PersonWireSchema), notFound()],
  },
  {
    method: "delete",
    path: "/v1/people/:id",
    tag: "People",
    summary: "Delete a person",
    auth: "bearer",
    responses: [noContent("Deleted"), notFound()],
  },
];

const projectRoutes: RouteDef[] = [
  {
    method: "get",
    path: "/v1/projects",
    tag: "Projects",
    summary: "List projects",
    description:
      "Keyset-paginated. Each project may carry up to 1 MB of rich-text content, so " +
      "pagination is what bounds the response size on a content-heavy account.",
    auth: "bearer",
    responses: [ok("A page of projects", ProjectListResponseSchema)],
  },
  {
    method: "post",
    path: "/v1/projects",
    tag: "Projects",
    summary: "Create a project",
    auth: "bearer",
    request: ProjectCreateBodySchema,
    responses: [
      created("The created project, or the existing one when the same account replays a client id", ProjectWireSchema),
      { status: 409, description: "ID_TAKEN: the client-chosen id belongs to another record" },
    ],
  },
  {
    method: "patch",
    path: "/v1/projects/:id",
    tag: "Projects",
    summary: "Update a project",
    auth: "bearer",
    request: ProjectUpdateBodySchema,
    responses: [ok("The updated project", ProjectWireSchema), notFound()],
  },
  {
    method: "delete",
    path: "/v1/projects/:id",
    tag: "Projects",
    summary: "Delete a project",
    auth: "bearer",
    responses: [noContent("Deleted"), notFound()],
  },
  {
    method: "post",
    path: "/v1/projects/migrate",
    tag: "Projects",
    summary: "Bulk-import projects from a local-only account",
    auth: "bearer",
    request: ProjectMigrateBodySchema,
    responses: [ok("Import summary", ProjectMigrateResponseSchema)],
  },
];

const habitRoutes: RouteDef[] = [
  {
    method: "get",
    path: "/v1/habits",
    tag: "Habits",
    summary: "List habits",
    auth: "bearer",
    responses: [ok("A page of habits", HabitListResponseSchema)],
  },
  {
    method: "post",
    path: "/v1/habits",
    tag: "Habits",
    summary: "Create a habit",
    auth: "bearer",
    request: HabitCreateBodySchema,
    responses: [
      created("The created habit, or the existing one when the same account replays a client id", HabitWireSchema),
      { status: 409, description: "ID_TAKEN: the client-chosen id belongs to another record" },
    ],
  },
  {
    method: "patch",
    path: "/v1/habits/:id",
    tag: "Habits",
    summary: "Update a habit",
    auth: "bearer",
    request: HabitUpdateBodySchema,
    responses: [ok("The updated habit", HabitWireSchema), notFound()],
  },
  {
    method: "delete",
    path: "/v1/habits/:id",
    tag: "Habits",
    summary: "Delete a habit",
    auth: "bearer",
    responses: [noContent("Deleted"), notFound()],
  },
  {
    method: "get",
    path: "/v1/habits/logs",
    tag: "Habits",
    summary: "List habit completion logs",
    auth: "bearer",
    responses: [ok("Completion log rows", z.array(HabitLogWireSchema))],
  },
  {
    method: "post",
    path: "/v1/habits/:id/log",
    tag: "Habits",
    summary: "Mark a habit done on a given day",
    auth: "bearer",
    request: HabitLogBodySchema,
    responses: [created("The log entry", HabitLogWireSchema), notFound()],
  },
  {
    method: "delete",
    path: "/v1/habits/:id/log/:date",
    tag: "Habits",
    summary: "Un-mark a habit for a given day",
    auth: "bearer",
    responses: [noContent("Log entry removed"), notFound()],
  },
  {
    method: "post",
    path: "/v1/habits/migrate",
    tag: "Habits",
    summary: "Bulk-import habits and logs from a local-only account",
    auth: "bearer",
    request: HabitMigrateBodySchema,
    responses: [ok("Import summary", HabitMigrateResponseSchema)],
  },
];

const countdownRoutes: RouteDef[] = [
  {
    method: "get",
    path: "/v1/countdowns",
    tag: "Countdowns",
    summary: "List countdown events",
    auth: "bearer",
    responses: [ok("A page of countdowns", CountdownListResponseSchema)],
  },
  {
    method: "post",
    path: "/v1/countdowns",
    tag: "Countdowns",
    summary: "Create a countdown event",
    auth: "bearer",
    request: CountdownCreateBodySchema,
    responses: [
      created("The created countdown, or the existing one when the same account replays a client id", CountdownWireSchema),
      { status: 409, description: "ID_TAKEN: the client-chosen id belongs to another record" },
    ],
  },
  {
    method: "patch",
    path: "/v1/countdowns/:id",
    tag: "Countdowns",
    summary: "Update a countdown event",
    auth: "bearer",
    request: CountdownUpdateBodySchema,
    responses: [ok("The updated countdown", CountdownWireSchema), notFound()],
  },
  {
    method: "delete",
    path: "/v1/countdowns/:id",
    tag: "Countdowns",
    summary: "Delete a countdown event",
    auth: "bearer",
    responses: [noContent("Deleted"), notFound()],
  },
  {
    method: "post",
    path: "/v1/countdowns/migrate",
    tag: "Countdowns",
    summary: "Bulk-import countdowns from a local-only account",
    auth: "bearer",
    request: CountdownMigrateBodySchema,
    responses: [ok("Import summary", CountdownMigrateResponseSchema)],
  },
];

const focusRoutes: RouteDef[] = [
  {
    method: "post",
    path: "/v1/focus/sessions",
    tag: "Focus",
    summary: "Record a completed focus session",
    description: "Appends an entry to completion history. Duration is capped at 1440 minutes (24h).",
    auth: "bearer",
    request: FocusSessionBodySchema,
    responses: [ok("Session recorded", FocusSessionResponseSchema)],
  },
  {
    method: "get",
    path: "/v1/completed",
    tag: "Focus",
    summary: "List completion history",
    description:
      "Two shapes, selected by the query string: `?date=YYYY-MM-DD` returns a bare array " +
      "for that day (inherently bounded); with no `date` it returns the keyset-paginated " +
      "`{ items, nextCursor }` envelope over the full history. `project_id` narrows either " +
      "shape to one project.",
    auth: "bearer",
    query: CompletedListQuerySchema,
    responses: [
      ok("A page of history, or a single day's array", CompletedListResponseSchema),
      { status: 400, description: "`date` is not in YYYY-MM-DD format" },
    ],
  },
  {
    method: "post",
    path: "/v1/completed/:id/reopen",
    tag: "Focus",
    summary: "Re-open a completed entry",
    auth: "bearer",
    responses: [ok("Re-opened", ReopenResponseSchema), notFound()],
  },
];

const settingsRoutes: RouteDef[] = [
  {
    method: "get",
    path: "/v1/settings",
    tag: "Settings",
    summary: "Get the caller's settings",
    description:
      "AI provider credentials are never returned — each provider reports `hasKey: boolean` only.",
    auth: "bearer",
    responses: [ok("Settings", SettingsWireSchema), notFound("Settings row missing")],
  },
  {
    method: "patch",
    path: "/v1/settings",
    tag: "Settings",
    summary: "Update settings",
    description: "`ai_configs_update` is the write-only lane for provider credentials.",
    auth: "bearer",
    request: SettingsPatchBodySchema,
    responses: [ok("The updated settings", SettingsWireSchema)],
  },
];

const aiRoutes: RouteDef[] = [
  {
    method: "get",
    path: "/v1/ai/quota",
    tag: "AI",
    summary: "Get the caller's shared AI quota",
    description:
      "Which source the caller's AI requests run on (shared model, own key, or none) and, for the " +
      "shared model, this month's token usage, limit and reset time. Both the per-user limit and " +
      "the site-wide monthly cap are hard caps: a request that would pass either is refused before " +
      "the model is called.",
    auth: "bearer",
    responses: [ok("Quota", AiQuotaSchema)],
  },
  {
    method: "get",
    path: "/v1/admin/ops/overview",
    tag: "Admin",
    summary: "Operations overview (admin)",
    description:
      "Accounts, AI calls in the last 24 hours (by outcome, source and feature, tokens, p95 latency), " +
      "the site's AI quota today and this month, the heaviest AI users and security event counts. " +
      "Counts only, no prompt text or email addresses.",
    auth: "admin",
    responses: [
      ok("Overview", AdminOpsOverviewSchema),
      { status: 403, description: "Caller is not on the admin allow-list" },
    ],
  },
  {
    method: "get",
    path: "/v1/admin/audit",
    tag: "Admin",
    summary: "Audit log (admin)",
    description:
      "Security-relevant events (sign-in, sign-up, password and identity changes, account deletion, " +
      "AI key changes, admin quota actions), newest first, kept for LUMO_AUDIT_RETENTION_DAYS (default 180). " +
      "Filter by event name or prefix, account, or IP; page with `before` = the previous `nextCursor`.",
    auth: "admin",
    query: AdminAuditQuerySchema,
    responses: [
      ok("Events", AdminAuditResponseSchema),
      { status: 400, description: "Malformed query or cursor" },
      { status: 403, description: "Caller is not on the admin allow-list" },
    ],
  },
  {
    method: "get",
    path: "/v1/admin/ai-usage",
    tag: "AI",
    summary: "Everyone's shared AI usage this month (admin)",
    description:
      "Site-wide shared-model usage against the monthly cap, the default limits, and the accounts " +
      "that used the shared model, have their own limit, or got extra tokens in the period.",
    auth: "admin",
    query: AdminAiUsageQuerySchema,
    responses: [
      ok("Usage", AdminAiUsageResponseSchema),
      { status: 403, description: "Caller is not on the admin allow-list" },
    ],
  },
  {
    method: "put",
    path: "/v1/admin/ai-quota/:userId",
    tag: "AI",
    summary: "Set an account's monthly AI limit (admin)",
    description: "Replaces the account's default monthly limit; `monthly_tokens: null` makes it unlimited.",
    auth: "admin",
    request: AdminAiQuotaPutBodySchema,
    responses: [
      ok("The account's usage", AdminAiUserUsageResponseSchema),
      { status: 403, description: "Caller is not on the admin allow-list" },
      notFound("No such account"),
    ],
  },
  {
    method: "delete",
    path: "/v1/admin/ai-quota/:userId",
    tag: "AI",
    summary: "Put an account back on the default AI limit (admin)",
    auth: "admin",
    responses: [
      ok("The account's usage", AdminAiUserUsageResponseSchema),
      { status: 403, description: "Caller is not on the admin allow-list" },
      notFound("No such account"),
    ],
  },
  {
    method: "post",
    path: "/v1/admin/ai-quota/:userId/grants",
    tag: "AI",
    summary: "Give an account extra AI tokens this month (admin)",
    auth: "admin",
    request: AdminAiQuotaGrantBodySchema,
    responses: [
      created("The account's usage", AdminAiUserUsageResponseSchema),
      { status: 403, description: "Caller is not on the admin allow-list" },
      notFound("No such account"),
    ],
  },
  {
    method: "post",
    path: "/v1/ai/classify",
    tag: "AI",
    summary: "Suggest Eisenhower quadrants for unclassified tasks",
    description: "Input-free: operates on the caller's own unclassified tasks.",
    auth: "bearer",
    request: ClassifyRequestSchema,
    responses: [
      ok("Quadrant suggestions", ClassifyResponseSchema),
      { status: 429, description: "Rate limited" },
    ],
  },
  {
    method: "post",
    path: "/v1/ai/recommend",
    tag: "AI",
    summary: "Recommend the single next task",
    description: "Falls back to a deterministic SQL sort when no model is reachable.",
    auth: "bearer",
    request: RecommendRequestSchema,
    responses: [ok("The recommended task, or null", RecommendResponseSchema)],
  },
  {
    method: "post",
    path: "/v1/ai/parse",
    tag: "AI",
    summary: "Parse natural language into a structured task",
    description:
      "Degrades gracefully: on any model failure it echoes the raw text with " +
      "`confidence: 0` rather than erroring, so quick-add always yields something editable.",
    auth: "bearer",
    request: ParseRequestSchema,
    responses: [ok("Parsed task fields", ParseResponseSchema)],
  },
  {
    method: "post",
    path: "/v1/ai/breakdown",
    tag: "AI",
    summary: "Break a task into subtasks",
    auth: "bearer",
    request: BreakdownRequestSchema,
    responses: [ok("Suggested subtasks", BreakdownResponseSchema), notFound("Task not found")],
  },
  {
    method: "post",
    path: "/v1/ai/chat",
    tag: "AI",
    summary: "Chat with the assistant",
    description:
      "Tool-using conversation. Tools reach data through the REST API, never the database " +
      "directly, and high-risk operations are never exposed as tools.",
    auth: "bearer",
    request: ChatRequestSchema,
    responses: [
      ok("Assistant reply", ChatResponseSchema),
      { status: 502, description: "Upstream AI provider unavailable" },
    ],
  },
];

const syncRoutes: RouteDef[] = [
  {
    method: "get",
    path: "/v1/sync/status",
    tag: "Sync",
    summary: "Get sync state for the caller",
    auth: "bearer",
    responses: [ok("Sync status", SyncStatusResponseSchema)],
  },
  {
    method: "post",
    path: "/v1/sync/enable",
    tag: "Sync",
    summary: "Enable cloud sync",
    auth: "bearer",
    responses: [ok("Sync enabled", SyncStatusResponseSchema)],
  },
  {
    method: "post",
    path: "/v1/sync/disable",
    tag: "Sync",
    summary: "Disable cloud sync",
    auth: "bearer",
    responses: [ok("Sync disabled", SyncStatusResponseSchema)],
  },
  {
    method: "post",
    path: "/v1/sync/now",
    tag: "Sync",
    summary: "Run one full sync cycle",
    auth: "bearer",
    responses: [ok("Cycle result", SyncCycleResponseSchema)],
  },
  {
    method: "post",
    path: "/v1/sync/pull",
    tag: "Sync",
    summary: "Pull changes since a cursor",
    description: "Server-authoritative incremental delta (ADR-0003), ordered by hybrid logical clock.",
    auth: "bearer",
    request: SyncPullRequestSchema,
    responses: [ok("Changed rows plus the next cursor", SyncPullResponseSchema)],
  },
  {
    method: "post",
    path: "/v1/sync/push",
    tag: "Sync",
    summary: "Push local changes",
    description: "Last-writer-wins on the HLC; the server rejects rows it does not own.",
    auth: "bearer",
    request: SyncPushRequestSchema,
    responses: [ok("Per-row accept/reject result", SyncPushResponseSchema)],
  },
];

const storageRoutes: RouteDef[] = [
  {
    method: "get",
    path: "/v1/storage/info",
    tag: "Storage",
    summary: "Where the database file lives and how large it is",
    auth: "bearer",
    responses: [ok("Database file info", StorageInfoWireSchema)],
  },
];

const feedbackRoutes: RouteDef[] = [
  {
    method: "get",
    path: "/v1/feedback",
    tag: "Feedback",
    summary: "List the caller's own submitted feedback",
    auth: "bearer",
    responses: [ok("Feedback items", FeedbackListResponseSchema)],
  },
  {
    method: "post",
    path: "/v1/feedback",
    tag: "Feedback",
    summary: "Submit feedback",
    auth: "bearer",
    request: CreateFeedbackBodySchema,
    responses: [
      created("Submitted", CreateFeedbackResponseSchema),
      { status: 429, description: "Per-user submission cap reached (anti-spam)" },
    ],
  },
  {
    method: "get",
    path: "/v1/admin/feedback",
    tag: "Feedback",
    summary: "List all feedback (admin)",
    auth: "admin",
    responses: [
      ok("All feedback with reporter identity", AdminFeedbackListResponseSchema),
      { status: 403, description: "Caller is not on the admin allow-list" },
    ],
  },
  {
    method: "patch",
    path: "/v1/admin/feedback/:id",
    tag: "Feedback",
    summary: "Triage a feedback item (admin)",
    auth: "admin",
    request: UpdateFeedbackObjectSchema,
    responses: [
      ok("The updated item", AdminFeedbackUpdateResponseSchema),
      { status: 403, description: "Caller is not on the admin allow-list" },
      notFound(),
    ],
  },
];

/**
 * The MCP endpoint itself: Model Context Protocol over Streamable HTTP,
 * stateless, plain JSON answers. Authenticated with an OAuth access token from
 * the routes above (never a /v1 session token). See mcp.ts.
 */
const mcpRoutes: RouteDef[] = [
  {
    method: "post",
    path: "/mcp",
    tag: "AI apps (MCP)",
    summary: "Send one MCP JSON-RPC message",
    description:
      "Methods: initialize, ping, tools/list, tools/call (and the notifications/* a client sends, " +
      "answered 202). A token granted read only sees and can call only the read tools. " +
      "Without a valid token the answer is 401 with `WWW-Authenticate: Bearer resource_metadata=…` " +
      "pointing at /.well-known/oauth-protected-resource/mcp. Rate limited per connection.",
    auth: "bearer",
    request: McpJsonRpcMessageSchema,
    responses: [
      ok("JSON-RPC response (also used for JSON-RPC errors)", McpJsonRpcResponseSchema),
      { status: 202, description: "Notification accepted" },
      { status: 400, description: "Unsupported MCP-Protocol-Version header", schema: McpJsonRpcResponseSchema },
      { status: 401, description: "No valid access token for /mcp", schema: McpAuthErrorSchema },
      { status: 429, description: "Too many calls on this connection" },
    ],
  },
  {
    method: "get",
    path: "/mcp",
    tag: "AI apps (MCP)",
    summary: "Server-sent event stream (not offered)",
    description: "The server sends no messages of its own, so there is no stream: always 405.",
    auth: "public",
    responses: [{ status: 405, description: "No event stream; use POST" }],
  },
  {
    method: "delete",
    path: "/mcp",
    tag: "AI apps (MCP)",
    summary: "End a session (not used)",
    description: "The endpoint is stateless and issues no session id: always 405.",
    auth: "public",
    responses: [{ status: 405, description: "No sessions; nothing to end" }],
  },
];

/**
 * Every endpoint the service exposes. Order here is the order tags appear in the
 * rendered documentation.
 */
/**
 * OAuth 2.1 authorization server for AI apps (MCP). The endpoints outside /v1
 * speak the OAuth RFCs (form bodies, `{ error, error_description }` errors);
 * the /v1/oauth/* ones back the web app's consent page and "connected apps"
 * list. See oauth.ts.
 */
const oauthErr = (status: number, description: string): ResponseDef => ({
  status,
  description,
  schema: OAuthErrorSchema,
});

const aiAppOAuthRoutes: RouteDef[] = [
  {
    method: "get",
    path: "/.well-known/oauth-protected-resource",
    tag: "AI apps (OAuth)",
    summary: "Protected resource metadata for the MCP endpoint (RFC 9728)",
    auth: "public",
    responses: [ok("Where to get a token for /mcp", OAuthProtectedResourceMetadataSchema)],
  },
  {
    method: "get",
    path: "/.well-known/oauth-protected-resource/mcp",
    tag: "AI apps (OAuth)",
    summary: "Protected resource metadata, path-suffixed form (RFC 9728 §3.1)",
    description: "Same document as /.well-known/oauth-protected-resource; clients try this one first.",
    auth: "public",
    responses: [ok("Where to get a token for /mcp", OAuthProtectedResourceMetadataSchema)],
  },
  {
    method: "get",
    path: "/.well-known/oauth-authorization-server",
    tag: "AI apps (OAuth)",
    summary: "Authorization server metadata (RFC 8414)",
    auth: "public",
    responses: [ok("Endpoints and capabilities", OAuthAuthorizationServerMetadataSchema)],
  },
  {
    method: "post",
    path: "/oauth/register",
    tag: "AI apps (OAuth)",
    summary: "Register an AI app (Dynamic Client Registration, RFC 7591)",
    description:
      "Open registration, as MCP clients expect. Redirect URIs must be https, or http on a " +
      "loopback host for local tools. Rate limited per IP; a client never used for 30 days " +
      "is removed.",
    auth: "public",
    request: OAuthClientRegistrationBodySchema,
    responses: [
      created("Client registered", OAuthClientRegistrationResponseSchema),
      oauthErr(400, "invalid_redirect_uri or invalid_client_metadata"),
      { status: 429, description: "Too many registrations from this IP" },
    ],
  },
  {
    method: "get",
    path: "/oauth/authorize",
    tag: "AI apps (OAuth)",
    summary: "Start an authorization (PKCE S256 required)",
    description:
      "Checks the client and redirect URI, stores the request for 10 minutes and sends the " +
      "browser to the web app's consent page. Errors about the client or redirect URI are " +
      "shown as a page; any other error goes back to the redirect URI as `error=`.",
    auth: "public",
    query: OAuthAuthorizeQuerySchema,
    responses: [
      { status: 302, description: "To the consent page, or back to the client with an error" },
      { status: 400, description: "Unknown client or redirect URI (HTML page)", contentType: "text/html" },
    ],
  },
  {
    method: "post",
    path: "/oauth/token",
    tag: "AI apps (OAuth)",
    summary: "Exchange a code, or refresh, for tokens",
    description:
      "grant_type `authorization_code` (with code_verifier) or `refresh_token`. Refresh " +
      "tokens rotate: each one works once, and presenting a used one ends the whole grant.",
    auth: "public",
    request: OAuthTokenBodySchema,
    requestContentType: "application/x-www-form-urlencoded",
    responses: [
      ok("Tokens issued", OAuthTokenResponseSchema),
      oauthErr(400, "invalid_request, invalid_grant, unsupported_grant_type or invalid_target"),
      oauthErr(401, "invalid_client"),
      { status: 429, description: "Too many token requests" },
    ],
  },
  {
    method: "post",
    path: "/oauth/revoke",
    tag: "AI apps (OAuth)",
    summary: "Revoke a token (RFC 7009)",
    description: "Revoking either token of a grant ends the grant. Unknown tokens are answered 200 too.",
    auth: "public",
    request: OAuthRevokeBodySchema,
    requestContentType: "application/x-www-form-urlencoded",
    responses: [ok("Revoked (or nothing to revoke)"), oauthErr(400, "invalid_request")],
  },
  {
    method: "get",
    path: "/v1/oauth/requests/:id",
    tag: "AI apps (OAuth)",
    summary: "Read a pending authorization for the consent page",
    auth: "bearer",
    responses: [
      ok("The app and the access it asks for", OAuthAuthorizationRequestWireSchema),
      notFound("Unknown, expired or already answered request"),
    ],
  },
  {
    method: "post",
    path: "/v1/oauth/requests/:id/decision",
    tag: "AI apps (OAuth)",
    summary: "Approve or deny a pending authorization",
    description:
      "Approving creates the grant for the signed-in account and returns the app's redirect " +
      "URI with a one-time code (valid 1 minute); denying returns it with error=access_denied.",
    auth: "bearer",
    request: OAuthDecisionBodySchema,
    responses: [
      ok("Where to send the browser", OAuthDecisionResponseSchema),
      { status: 400, description: "ACCESS_EXCEEDS_REQUEST: more access than the app asked for" },
      notFound("Unknown, expired or already answered request"),
    ],
  },
  {
    method: "get",
    path: "/v1/oauth/grants",
    tag: "AI apps (OAuth)",
    summary: "List the AI apps connected to this account",
    auth: "bearer",
    responses: [ok("Connected apps, newest first", OAuthGrantListResponseSchema)],
  },
  {
    method: "delete",
    path: "/v1/oauth/grants/:id",
    tag: "AI apps (OAuth)",
    summary: "Disconnect an AI app",
    description: "Its tokens stop working at once.",
    auth: "bearer",
    responses: [noContent("Disconnected"), notFound()],
  },
];

export const API_ROUTES: readonly RouteDef[] = Object.freeze([
  ...infraRoutes,
  ...authRoutes,
  ...oauthRoutes,
  ...accountRoutes,
  ...userRoutes,
  ...taskRoutes,
  ...peopleRoutes,
  ...projectRoutes,
  ...habitRoutes,
  ...countdownRoutes,
  ...focusRoutes,
  ...settingsRoutes,
  ...aiRoutes,
  ...syncRoutes,
  ...storageRoutes,
  ...feedbackRoutes,
  ...aiAppOAuthRoutes,
  ...mcpRoutes,
]);

/** `GET /v1/tasks/:id` — the canonical key used to diff registry against router. */
export function routeKey(method: string, path: string): string {
  return `${method.toUpperCase()} ${path}`;
}

/** The set of `METHOD /path` keys the registry declares. */
export function registryRouteKeys(): Set<string> {
  return new Set(API_ROUTES.map((r) => routeKey(r.method, r.path)));
}
