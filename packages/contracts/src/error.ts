import { z } from "zod";

/**
 * Central registry of every API error code — the single source of truth.
 *
 * Codes were previously string literals scattered across ~66 route sites with
 * no enum, so typos were invisible and the set was undiscoverable. Every
 * `httpError(...)` call and `app.onError` now references a member of this map,
 * which gives compile-time safety on the backend and a shared vocabulary the
 * frontend can switch on.
 *
 * Each entry pairs the code with the HTTP status it conventionally rides on and
 * a short purpose note. The status is documentation only — the call site still
 * passes the status explicitly so context-specific overrides stay possible.
 */
export const ERROR_CODES = {
  // 400 — bad request / validation
  VALIDATION_ERROR: { status: 400, about: "Request body/params failed schema validation" },
  BAD_REQUEST: { status: 400, about: "Generic malformed request" },
  HTTP_ERROR: { status: 400, about: "Framework-level client error (non-400 4xx HTTPException)" },
  INVALID_JSON: { status: 400, about: "Request body was not valid JSON" },
  INVALID_CURSOR: { status: 400, about: "Pagination cursor could not be decoded" },
  INVALID_DATE: { status: 400, about: "Date query parameter was malformed" },
  INVALID_BASE_URL: { status: 400, about: "Provided URL failed the SSRF allow-list check" },
  INVALID_ROW: { status: 400, about: "A pushed sync row failed schema validation" },
  MISSING_PARAMS: { status: 400, about: "A required query parameter was absent" },
  WRONG_PASSWORD: { status: 400, about: "Supplied current password was incorrect" },
  INVALID_RECOVERY_CODE: { status: 400, about: "Recovery code is unknown, malformed, or already used" },
  INVALID_PROJECT: { status: 400, about: "Referenced project does not exist or is not owned by the caller" },
  INVALID_SECTION: { status: 400, about: "Referenced group does not exist in the task's project" },
  INVALID_STAGE: { status: 400, about: "Referenced stage does not exist in the task's project" },
  PROGRESS_LOG_FULL: { status: 400, about: "The task already holds the maximum number of progress notes" },
  NO_CLOUD_BASE: { status: 400, about: "Cloud API base URL is not configured" },
  INVALID_CODE: { status: 400, about: "Verification code is wrong (the code stays valid until its tries run out)" },
  CODE_EXPIRED: { status: 400, about: "Verification code expired, was used, was replaced by a newer one, or ran out of tries" },
  // 401 — auth
  UNAUTHORIZED: { status: 401, about: "Missing, invalid, or revoked access token" },
  INVALID_CREDENTIALS: { status: 401, about: "Email not found or password mismatch" },
  INVALID_REFRESH_TOKEN: { status: 401, about: "Refresh token is unknown, expired, rotated, or revoked" },
  INVALID_RESET_TOKEN: { status: 400, about: "Password reset token is unknown, expired, or already used" },
  INVALID_VERIFICATION_TOKEN: { status: 400, about: "Email verification token is unknown, expired, or already used" },
  CLOUD_AUTH_FAILED: { status: 401, about: "Cloud sign-in was rejected" },
  // 403 — authenticated but not permitted
  FORBIDDEN: { status: 403, about: "Authenticated caller lacks permission for this resource" },
  // 404 — not found
  NOT_FOUND: { status: 404, about: "Requested resource does not exist" },
  // 413 — payload too large
  PAYLOAD_TOO_LARGE: { status: 413, about: "Request body exceeded the size limit" },
  // 400 — OAuth (GitHub, #15)
  OAUTH_STATE_INVALID: { status: 400, about: "OAuth callback `state` was unknown, expired, or already consumed (CSRF guard)" },
  // 403 — re-authentication for irreversible actions
  REAUTH_FAILED: { status: 403, about: "The password, code or GitHub confirmation given for this action was wrong, expired or for another account" },
  // 422 — address refused
  EMAIL_DISPOSABLE: { status: 422, about: "Throwaway (disposable) email addresses can't be bound; use a long-lived address" },
  // 409 — conflict
  EMAIL_TAKEN: { status: 409, about: "Email is already registered" },
  USERNAME_TAKEN: { status: 409, about: "Username is already registered" },
  NOT_ENABLED: { status: 409, about: "Operation requires a feature that is not enabled" },
  GITHUB_ALREADY_LINKED: { status: 409, about: "That GitHub identity is already bound to a different account" },
  EMAIL_UNCHANGED: { status: 409, about: "That address is already the account's bound email" },
  PASSWORD_ALREADY_SET: { status: 409, about: "The account already has a password; change it with the current one instead" },
  PASSWORD_REQUIRED: { status: 409, about: "The change would leave the account without a way to sign in or recover; set a password first" },
  ID_TAKEN: { status: 409, about: "The client-chosen id is already used by another record; create without an id or with a new one" },
  WRITE_CONFLICT: { status: 409, about: "The record kept changing while saving; retry the request" },
  // 429 — too many requests
  CODE_SEND_LIMITED: { status: 429, about: "Too many verification codes requested; see Retry-After" },
  LOGIN_LOCKED: { status: 429, about: "Too many failed sign-ins for this username; see Retry-After" },
  SIGNUP_LIMITED: { status: 429, about: "Too many new accounts from this network today; see Retry-After" },
  TEST_ALERT_LIMITED: { status: 429, about: "A test alert was sent less than a minute ago; see Retry-After" },
  // 500 — server
  INTERNAL_ERROR: { status: 500, about: "Unspecified server fault" },
  SYNC_FAILED: { status: 500, about: "A sync operation failed server-side" },
  // 502/503 — upstream
  AI_UNAVAILABLE: { status: 502, about: "AI provider unavailable or returned an unexpected result" },
  AI_PARSE_ERROR: { status: 502, about: "AI provider response could not be parsed" },
  CLOUD_UNREACHABLE: { status: 502, about: "Cloud request failed to reach the server" },
  EMAIL_UNAVAILABLE: { status: 503, about: "The email could not be sent (no provider configured, or the provider refused it)" },
  OAUTH_EXCHANGE_FAILED: { status: 502, about: "GitHub OAuth token exchange or user fetch failed upstream" },
  // 501 — not implemented / not configured
  OAUTH_NOT_CONFIGURED: { status: 501, about: "GitHub OAuth is not configured on this server (env credentials unset)" },
} as const;

export type ErrorCode = keyof typeof ERROR_CODES;

/** All known error codes as a runtime array (for guards/tests). */
export const ERROR_CODE_LIST = Object.keys(ERROR_CODES) as ErrorCode[];

/**
 * Per-field validation detail. Present on `VALIDATION_ERROR` responses so the
 * frontend can render an inline message under the offending input instead of a
 * single opaque toast. `path` is the dotted field path (e.g. `"password"`).
 */
export const FieldErrorSchema = z.object({
  path: z.string(),
  message: z.string(),
});
export type FieldError = z.infer<typeof FieldErrorSchema>;

/**
 * API error envelope — the single source of truth for every error response.
 *
 * The backend's `httpError(c, status, code, message)` (src/lib/errors.ts), the
 * `validate(...)` wrapper (src/lib/validate.ts), and the global `app.onError`
 * all emit this shape. A standards test parses real error responses with it so
 * the envelope can never drift, and the frontend infers its `ApiError` type
 * from it instead of hand-writing one.
 *
 * `message` is always a complete, specific, human-readable reason (English) —
 * never a bare status. For validation failures it names the field(s) and why,
 * and `fields` carries the same detail in a structured, per-input form.
 */
export const ApiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    fields: z.array(FieldErrorSchema).optional(),
  }),
});

export type ApiError = z.infer<typeof ApiErrorSchema>;
