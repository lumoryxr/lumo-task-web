import { Hono } from "hono";
import { validate } from "../lib/validate.js";
import {
  RegisterBodySchema,
  SigninBodySchema,
  RecoveryResetBodySchema,
  ChangePasswordBodySchema,
  RefreshBodySchema,
  ForgotPasswordBodySchema,
  ResetPasswordBodySchema,
} from "@lumo/contracts";
import { nanoid } from "nanoid";
import { query, queryOne, execute } from "../db/client.js";
import { signToken } from "../lib/jwt.js";
import { issueRefreshToken, rotateRefreshToken, revokeRefreshToken, revokeAllForUser } from "../lib/refreshToken.js";
import { hashPassword, verifyPassword, dummyVerify } from "../lib/password.js";
import { issueResetToken, consumeResetToken } from "../lib/passwordReset.js";
import { issueRecoveryCode, verifyAndConsumeRecoveryCode } from "../lib/recoveryCode.js";
import { sendEmail } from "../lib/email.js";
import { findUserByVerifiedEmail } from "../lib/identities.js";
import { actionEmailHtml } from "../lib/emailTemplates.js";
import { appBaseUrl, spaRouteUrl } from "../lib/appBaseUrl.js";
import { authMiddleware } from "../middleware/auth.js";
import { httpError } from "../lib/errors.js";
import { createRateLimiter } from "../lib/rateLimit.js";
import { clearLoginFailures, loginLockedFor, recordLoginFailure } from "../lib/loginGuard.js";
import { getClientIp } from "../lib/clientIp.js";
import { takeSignupSlot } from "../lib/signupLimit.js";
import { audit } from "../lib/audit.js";
import type { Context } from "hono";
import type { Variables } from "../env.js";
import type { UserRow } from "../db/rows.js";
import { dbMode } from "../db/client.js";

// `syncOK` = is the user's data backed by cloud storage (vs a local-only file)?
// Derived from the DB mode now that the legacy app-level sync status is gone.
const syncOk = () => dbMode() !== "local";

const app = new Hono<{ Variables: Variables }>();

// 10 auth attempts per IP per minute, keyed on the trusted-proxy-resolved IP so
// a spoofed X-Forwarded-For prefix can't be rotated to bypass the limit.
const authRateLimit = createRateLimiter<{ Variables: Variables }>(10, 60_000, getClientIp);

function clientIp(c: Context<{ Variables: Variables }>): string {
  return getClientIp(c);
}

// A username is a single token (no spaces), so derive a 1–2 char avatar label
// from its first alphanumerics rather than word-splitting.
function initialsFromUsername(username: string) {
  const compact = username.replace(/[^A-Za-z0-9]/g, "");
  return (compact.slice(0, 2) || username.slice(0, 2) || "U").toUpperCase();
}

app.post("/register", authRateLimit, validate("json", RegisterBodySchema), async (c) => {
  const { username, password } = c.req.valid("json");
  const usernameLower = username.toLowerCase();

  const existing = await queryOne(
    "SELECT id FROM users WHERE username_lower = :ul",
    { ul: usernameLower },
  );
  if (existing) return httpError(c, 409, "USERNAME_TAKEN", "Username already taken");

  const slot = await takeSignupSlot(getClientIp(c));
  if (!slot.ok) {
    audit("auth.register.ip_limited", { ip: clientIp(c) });
    c.header("Retry-After", String(slot.retryAfterSec));
    return httpError(c, 429, "SIGNUP_LIMITED", "Too many new accounts from this network today. Try again tomorrow.");
  }

  const id = "u_" + nanoid(10);
  const password_hash = await hashPassword(password);
  // Username-only registration: the display name defaults to the username and
  // there is no email yet (bound later on the Account page with a code).
  const name = username;
  const initials = initialsFromUsername(username);
  const now = new Date().toISOString();

  await execute(`
    INSERT INTO users (id, email, username, username_lower, password_hash, name, initials, local, plan, email_verified, created_at)
    VALUES (:id, NULL, :username, :username_lower, :password_hash, :name, :initials, 0, 'free', 0, :now)
  `, { id, username, username_lower: usernameLower, password_hash, name, initials, now });

  await execute("INSERT INTO settings (user_id, ai_provider) VALUES (:user_id, 'lumo')", { user_id: id });

  const token = await signToken(id, 0);
  const refreshToken = await issueRefreshToken(id, 0);
  // Issue the one-time recovery code (the universal offline reset fallback).
  // Its plaintext is returned ONCE here and never logged.
  const recoveryCode = await issueRecoveryCode(id);
  audit("auth.register", { userId: id, username, ip: clientIp(c) });
  audit("auth.recovery_code.issued", { userId: id, ip: clientIp(c) });

  return c.json({
    token,
    refreshToken,
    recoveryCode,
    user: {
      id, username, email: null, name, initials, local: false, emailVerified: false, githubLinked: false, passwordSet: true,
      plan: "free", renewsAt: null,
      stats: { tasks: 0, pomodoros: 0, syncOK: syncOk() },
    },
  }, 201);
});

app.post("/signin", authRateLimit, validate("json", SigninBodySchema), async (c) => {
  const { username, password } = c.req.valid("json");
  const usernameLower = username.toLowerCase();

  // Per-username failure limit: stops guesses spread across many IPs.
  // Checked before the password so a locked account gives no signal either way.
  const lockedFor = loginLockedFor(usernameLower);
  if (lockedFor !== null) {
    audit("auth.signin.locked", { typedUsername: username, ip: clientIp(c) });
    c.header("Retry-After", String(lockedFor));
    return httpError(c, 429, "LOGIN_LOCKED", "Too many failed sign-ins for this account. Try again later.");
  }

  const user = await queryOne<UserRow>(
    "SELECT * FROM users WHERE username_lower = :ul",
    { ul: usernameLower },
  );
  if (!user) {
    // Spend equivalent bcrypt time so latency can't enumerate registered users.
    await dummyVerify(password);
    recordLoginFailure(usernameLower);
    audit("auth.signin.fail", { typedUsername: username, ip: clientIp(c), reason: "no_user" });
    return httpError(c, 401, "INVALID_CREDENTIALS", "Invalid credentials");
  }

  const ok = await verifyPassword(password, user.password_hash);
  if (!ok) {
    recordLoginFailure(usernameLower);
    audit("auth.signin.fail", { targetUserId: user.id, ip: clientIp(c), reason: "bad_password" });
    return httpError(c, 401, "INVALID_CREDENTIALS", "Invalid credentials");
  }
  clearLoginFailures(usernameLower);
  audit("auth.signin.ok", { userId: user.id, ip: clientIp(c) });

  const stats = await queryOne<{ task_count: number; pomo_count: number }>(`
    SELECT
      COUNT(CASE WHEN completed = 0 THEN 1 END) as task_count,
      COALESCE(SUM(pomos_done), 0) as pomo_count
    FROM tasks WHERE user_id = :uid AND deleted_at IS NULL
  `, { uid: user.id });

  const token = await signToken(user.id, user.session_version ?? 0);
  const refreshToken = await issueRefreshToken(user.id, user.session_version ?? 0);

  return c.json({
    token,
    refreshToken,
    user: {
      id: user.id,
      username: user.username ?? "",
      email: user.email ?? null,
      name: user.name,
      initials: user.initials,
      local: Boolean(user.local),
      emailVerified: Boolean(user.email_verified),
      githubLinked: Boolean(user.github_user_id),
      passwordSet: Boolean(user.password_set),
      plan: user.plan ?? "free",
      renewsAt: user.renews_at ?? null,
      stats: { tasks: stats?.task_count ?? 0, pomodoros: stats?.pomo_count ?? 0, syncOK: syncOk() },
    },
  });
});

// Reset a password with a recovery code (the offline fallback, always available).
// Public + rate-limited. Verifies and single-use-consumes the code, then rotates
// the password exactly like /reset-password (bump session_version + revoke all
// refresh tokens). Wrong/used/again → INVALID_RECOVERY_CODE (constant-time,
// non-enumerable — the same error whether the username or the code is at fault).
app.post("/recovery/reset", authRateLimit, validate("json", RecoveryResetBodySchema), async (c) => {
  const { username, code, new_password } = c.req.valid("json");

  const userId = await verifyAndConsumeRecoveryCode(username, code);
  if (!userId) {
    audit("auth.recovery_reset.fail", { ip: clientIp(c) });
    return httpError(c, 400, "INVALID_RECOVERY_CODE", "That recovery code is invalid or has already been used.");
  }

  const new_hash = await hashPassword(new_password);
  await execute(
    "UPDATE users SET password_hash = :hash, password_set = 1, session_version = session_version + 1 WHERE id = :id",
    { hash: new_hash, id: userId },
  );
  await revokeAllForUser(userId);
  audit("auth.recovery_reset.ok", { userId, ip: clientIp(c) });

  return c.json({ ok: true });
});

// Regenerate the signed-in account's recovery code — invalidates the previous
// one and returns the new plaintext exactly once. Never returned by any GET.
app.post("/recovery-code/regenerate", authRateLimit, authMiddleware, async (c) => {
  const userId = c.get("userId") as string;
  const user = await queryOne<{ id: string }>("SELECT id FROM users WHERE id = :id", { id: userId });
  if (!user) return httpError(c, 404, "NOT_FOUND", "Not found");
  const recoveryCode = await issueRecoveryCode(userId);
  audit("auth.recovery_code.regenerated", { userId, ip: clientIp(c) });
  return c.json({ recoveryCode });
});

app.post("/change-password", authRateLimit, authMiddleware, validate("json", ChangePasswordBodySchema), async (c) => {
  const userId = c.get("userId") as string;
  const { current_password, new_password } = c.req.valid("json");

  const user = await queryOne<Pick<UserRow, "password_hash">>(
    "SELECT password_hash FROM users WHERE id = :id", { id: userId }
  );
  if (!user) return httpError(c, 404, "NOT_FOUND", "Not found");

  const ok = await verifyPassword(current_password, user.password_hash);
  if (!ok) {
    audit("auth.password_change.fail", { userId, ip: clientIp(c) });
    return httpError(c, 400, "WRONG_PASSWORD", "Current password is incorrect");
  }

  const new_hash = await hashPassword(new_password);
  // Bump the session version so every previously-issued token is now rejected.
  await execute(
    "UPDATE users SET password_hash = :hash, password_set = 1, session_version = session_version + 1 WHERE id = :id",
    { hash: new_hash, id: userId },
  );
  audit("auth.password_change", { userId, ip: clientIp(c) });

  return c.json({ ok: true });
});

// Exchange a valid refresh token for a fresh access token + a rotated refresh
// token. No access token required (the access token may already be expired —
// that is the whole point). Rate-limited like the other auth endpoints.
app.post("/refresh", authRateLimit, validate("json", RefreshBodySchema), async (c) => {
  const { refreshToken } = c.req.valid("json");
  const rotated = await rotateRefreshToken(refreshToken);
  if (!rotated) {
    audit("auth.refresh.fail", { ip: clientIp(c) });
    return httpError(c, 401, "INVALID_REFRESH_TOKEN", "Invalid or expired refresh token");
  }
  const token = await signToken(rotated.userId, rotated.sessionVersion);
  audit("auth.refresh.ok", { userId: rotated.userId, ip: clientIp(c) });
  return c.json({ token, refreshToken: rotated.token });
});

// Request a password reset link. ALWAYS returns 200 with the same body whether
// or not the email is registered — the response must never reveal which emails
// have accounts (enumeration). If the user exists, a single-use, short-lived
// token is minted and emailed as a reset link; delivery failures are logged but
// do not change the response.
app.post("/forgot-password", authRateLimit, validate("json", ForgotPasswordBodySchema), async (c) => {
  const { email } = c.req.valid("json");
  // Only a VERIFIED, bound address can receive a reset link — an address someone
  // typed but never confirmed proves nothing. Matched case-insensitively.
  const ownerId = await findUserByVerifiedEmail(email);
  const user = ownerId
    ? await queryOne<Pick<UserRow, "id" | "name" | "email">>("SELECT id, name, email FROM users WHERE id = :id", { id: ownerId })
    : null;

  if (user) {
    const rawToken = await issueResetToken(user.id);
    // HashRouter SPA route — the '#' is mandatory (see spaRouteUrl). Without it
    // the reset link loads the app shell but never routes to /reset-password.
    const link = spaRouteUrl(appBaseUrl(c), `/reset-password?token=${encodeURIComponent(rawToken)}`);
    const intro = "We received a request to reset your Lumo password. Use the link below to choose a new one. It expires in 30 minutes and can be used once.";
    const footer = "If you didn't request this, you can safely ignore this email — your password won't change.";
    await sendEmail({
      to: user.email ?? email,
      subject: "Reset your Lumo password",
      text: `Hi ${user.name},\n\n${intro}\n\n${link}\n\n${footer}`,
      html: actionEmailHtml({ name: user.name, intro, link, cta: "Reset password", footer }),
    });
    audit("auth.password_reset.request", { userId: user.id, ip: clientIp(c) });
  } else {
    // Log the miss for monitoring, but respond identically to the hit case.
    audit("auth.password_reset.request_unknown", { email, ip: clientIp(c) });
  }

  return c.json({ ok: true });
});

// Complete a password reset with a token from the emailed link. On success the
// password is replaced, `session_version` is bumped (invalidating every existing
// access token), and all refresh tokens are revoked — so a reset also logs the
// account out everywhere, which is the safe behavior for a recovery flow.
app.post("/reset-password", authRateLimit, validate("json", ResetPasswordBodySchema), async (c) => {
  const { token, new_password } = c.req.valid("json");

  const userId = await consumeResetToken(token);
  if (!userId) {
    audit("auth.password_reset.fail", { ip: clientIp(c) });
    return httpError(c, 400, "INVALID_RESET_TOKEN", "This reset link is invalid or has expired. Request a new one.");
  }

  const new_hash = await hashPassword(new_password);
  await execute(
    "UPDATE users SET password_hash = :hash, password_set = 1, session_version = session_version + 1 WHERE id = :id",
    { hash: new_hash, id: userId },
  );
  await revokeAllForUser(userId);
  audit("auth.password_reset.ok", { userId, ip: clientIp(c) });

  return c.json({ ok: true });
});

// Old email-verification links. Emails are now bound with a 6-digit code on the
// Account page (routes/account.ts); a link mailed before that change verifies
// nothing any more. The browser is sent to the app's notice page, which explains
// how to verify with a code. Public + rate-limited, like every auth route.
app.get("/verify-email", authRateLimit, async (c) => {
  audit("auth.verify_email.retired_link", { ip: clientIp(c) });
  const base = appBaseUrl(c);
  if (base) {
    // HashRouter SPA route — the '#' is mandatory (see spaRouteUrl).
    return c.redirect(spaRouteUrl(base, "/verify-email?status=retired"), 302);
  }
  return c.html(
    `<!doctype html><html lang="en"><head><meta charset="utf-8">` +
      `<meta name="viewport" content="width=device-width, initial-scale=1"><title>Lumo</title></head>` +
      `<body style="font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1.5rem;text-align:center;color:#1a1a1a">` +
      `<p style="line-height:1.6">这个验证链接已经停用。请在 Lumo 的账号页用邮箱验证码绑定邮箱。</p>` +
      `<p style="color:#555;line-height:1.6">This verification link no longer works. Bind your email with a code on the Account page in Lumo.</p>` +
      `</body></html>`,
    410,
  );
});

app.post("/signout", authMiddleware, async (c) => {
  const jti = c.get("jti") as string;
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  await execute(
    "INSERT OR IGNORE INTO revoked_tokens (jti, expires_at) VALUES (:jti, :expires_at)",
    { jti, expires_at: expiresAt }
  );
  // Also revoke the presented refresh token, if the client sent one, so it can't
  // be used to mint new access tokens after sign-out. Body is optional to stay
  // backward-compatible with older clients that sign out with no body.
  const body = await c.req.json().catch(() => null);
  const rt = body && typeof body.refreshToken === "string" ? body.refreshToken : null;
  if (rt) await revokeRefreshToken(rt);
  audit("auth.signout", { userId: c.get("userId"), ip: clientIp(c) });
  return c.json({ ok: true });
});

export default app;
