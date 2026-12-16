/**
 * /v1/account — the account's bound logins ("identities").
 *
 *   GET    /identities              → what is bound, plus a pending email
 *   POST   /email/send-code         → email a 6-digit code to the address
 *   POST   /email/verify            → prove the address with the code; binds it
 *   DELETE /identities/:provider    → unbind the email or the GitHub account
 *   POST   /identities/github/link-start  → GitHub authorize URL for linking
 *   POST   /identities/github/link-finish → bind the GitHub account parked by
 *                                           the OAuth callback (same account only)
 *   POST   /password/set            → first password for a GitHub-made account
 *
 * Binding an email is code-based: no activation links. GitHub comes back
 * through the shared OAuth callback in routes/oauthGithub.ts.
 */
import { Hono } from "hono";
import { nanoid } from "nanoid";
import {
  GithubLinkFinishBodySchema,
  SetPasswordBodySchema,
  IdentityProviderParamSchema,
  SendEmailCodeBodySchema,
  VerifyEmailCodeBodySchema,
  type AccountIdentitiesWire,
} from "@lumo/contracts";
import { queryOne, execute } from "../db/client.js";
import { validate } from "../lib/validate.js";
import { authMiddleware } from "../middleware/auth.js";
import { httpError } from "../lib/errors.js";
import { createRateLimiter } from "../lib/rateLimit.js";
import { getClientIp } from "../lib/clientIp.js";
import { audit } from "../lib/audit.js";
import { sendEmail } from "../lib/email.js";
import { codeEmail, emailReplacedNotice, reauthCodeEmail } from "../lib/emailTemplates.js";
import { CODE_TTL_MS, discardCode, issueCode, verifyCode } from "../lib/verificationCode.js";
import { bindEmail, bindGithub, findOwner, getIdentity, listIdentities, normalizeEmail, unbind } from "../lib/identities.js";
import { githubOauth } from "../lib/githubOauth.js";
import { isDisposableEmail } from "../lib/disposableEmail.js";
import { hashPassword } from "../lib/password.js";
import type { Variables } from "../env.js";
import type { UserRow } from "../db/rows.js";

const app = new Hono<{ Variables: Variables }>();

// Per-account request limits on top of the code module's own send limits:
// guessing is capped per code (5 tries), this caps hammering the endpoints.
const sendLimit = createRateLimiter<{ Variables: Variables }>(10, 60_000, (c) => c.get("userId") as string);
const verifyLimit = createRateLimiter<{ Variables: Variables }>(20, 60_000, (c) => c.get("userId") as string);
const writeLimit = createRateLimiter<{ Variables: Variables }>(10, 60_000, (c) => c.get("userId") as string);

/** The account's bindings in wire form. */
export async function identitiesWire(userId: string): Promise<AccountIdentitiesWire> {
  const [rows, user] = await Promise.all([
    listIdentities(userId),
    queryOne<Pick<UserRow, "email" | "email_verified" | "password_set">>(
      "SELECT email, email_verified, password_set FROM users WHERE id = :id",
      { id: userId },
    ),
  ]);
  return {
    identities: rows.map((r) => ({
      provider: r.provider as "email" | "github",
      display: r.display ?? (r.provider === "email" ? r.provider_uid : null),
      verifiedAt: r.verified_at ?? null,
      createdAt: r.created_at,
    })),
    pendingEmail: user?.email && !user.email_verified ? user.email : null,
    passwordSet: user ? Boolean(user.password_set) : true,
  };
}

app.get("/identities", authMiddleware, async (c) => {
  return c.json(await identitiesWire(c.get("userId") as string));
});

app.post("/email/send-code", authMiddleware, sendLimit, validate("json", SendEmailCodeBodySchema), async (c) => {
  const userId = c.get("userId") as string;
  const { email } = c.req.valid("json");
  const target = normalizeEmail(email);

  const current = await getIdentity(userId, "email");
  if (current?.provider_uid === target) {
    return httpError(c, 409, "EMAIL_UNCHANGED", "That address is already your bound email.");
  }
  if (isDisposableEmail(target)) {
    audit("account.email_code.disposable", { userId, ip: getClientIp(c) });
    return httpError(c, 422, "EMAIL_DISPOSABLE", "Throwaway email addresses can't be used. Use an address you keep.");
  }
  const owner = await findOwner("email", target);
  if (owner && owner !== userId) {
    return httpError(c, 409, "EMAIL_TAKEN", "Another account already uses that email.");
  }

  const issued = await issueCode({ userId, purpose: "bind_email", channel: "email", target });
  if (!issued.ok) {
    audit("account.email_code.limited", { userId, reason: issued.reason, ip: getClientIp(c) });
    c.header("Retry-After", String(issued.retryAfter));
    return httpError(
      c,
      429,
      "CODE_SEND_LIMITED",
      `Too many codes requested. Try again in ${issued.retryAfter} seconds.`,
    );
  }

  const msg = codeEmail(issued.code, Math.round(CODE_TTL_MS / 60_000));
  const sent = await sendEmail({ to: email.trim(), ...msg });
  if (!sent) {
    await discardCode(issued.id);
    audit("account.email_code.undelivered", { userId, ip: getClientIp(c) });
    return httpError(c, 503, "EMAIL_UNAVAILABLE", "The code email could not be sent. Try again later.");
  }
  audit("account.email_code.sent", { userId, ip: getClientIp(c) });
  return c.json({ ok: true as const, expiresIn: issued.expiresIn, resendAfter: issued.resendAfter });
});

app.post("/email/verify", authMiddleware, verifyLimit, validate("json", VerifyEmailCodeBodySchema), async (c) => {
  const userId = c.get("userId") as string;
  const { email, code } = c.req.valid("json");
  const target = normalizeEmail(email);

  const check = await verifyCode({ userId, purpose: "bind_email", target, code });
  if (!check.ok) {
    audit("account.email_code.fail", { userId, reason: check.reason, ip: getClientIp(c) });
    if (check.reason === "invalid") {
      return httpError(c, 400, "INVALID_CODE", "That code isn't right.", [
        { path: "code", message: `That code isn't right. ${check.attemptsLeft} tries left.` },
      ]);
    }
    return httpError(c, 400, "CODE_EXPIRED", "That code has expired or was already used. Request a new one.");
  }

  const bound = await bindEmail(userId, email);
  if (!bound.ok) {
    return httpError(c, 409, "EMAIL_TAKEN", "Another account already uses that email.");
  }
  // Old activation links for this account must not re-verify anything later.
  await execute("DELETE FROM email_verification_tokens WHERE user_id = :id", { id: userId });
  audit("account.email.bound", { userId, changed: Boolean(bound.replaced), ip: getClientIp(c) });

  if (bound.replaced) {
    // Best effort: the change already happened, a failed notice doesn't undo it.
    await sendEmail({ to: bound.replaced, ...emailReplacedNotice(email.trim()) });
  }
  return c.json(await identitiesWire(userId));
});

app.delete("/identities/:provider", authMiddleware, writeLimit, validate("param", IdentityProviderParamSchema), async (c) => {
  const userId = c.get("userId") as string;
  const { provider } = c.req.valid("param");

  const user = await queryOne<Pick<UserRow, "password_set">>("SELECT password_set FROM users WHERE id = :id", { id: userId });
  if (!user) return httpError(c, 404, "NOT_FOUND", "Not found");
  const existing = await getIdentity(userId, provider);
  if (!existing) return httpError(c, 404, "NOT_FOUND", `No ${provider} is bound to this account.`);

  // Without a password, GitHub is the only way in and the email the only way
  // back if GitHub is lost. Removing either could lock the owner out.
  if (!user.password_set) {
    return httpError(c, 409, "PASSWORD_REQUIRED", "Set a password before you unbind this.");
  }

  await unbind(userId, provider);
  audit("account.identity.unbound", { userId, provider, ip: getClientIp(c) });
  return c.json(await identitiesWire(userId));
});

// A parked GitHub identity must be claimed within this long of the callback.
const LINK_HANDOFF_TTL_MS = 10 * 60_000;

app.post("/identities/github/link-start", authMiddleware, writeLimit, async (c) => {
  const userId = c.get("userId") as string;
  if (!githubOauth.isConfigured()) {
    return httpError(c, 501, "OAUTH_NOT_CONFIGURED", "GitHub login is not enabled on this server.");
  }
  if (await getIdentity(userId, "github")) {
    return httpError(c, 409, "GITHUB_ALREADY_LINKED", "This account already has a GitHub account bound.");
  }
  const state = nanoid(32);
  await execute(
    "INSERT INTO oauth_states (state, created_at, purpose, user_id) VALUES (:state, :now, 'link', :uid)",
    { state, now: new Date().toISOString(), uid: userId },
  );
  audit("account.github.link_start", { userId, ip: getClientIp(c) });
  return c.json({ url: githubOauth.buildAuthorizeUrl(state) });
});

app.post(
  "/identities/github/link-finish",
  authMiddleware,
  writeLimit,
  validate("json", GithubLinkFinishBodySchema),
  async (c) => {
    const userId = c.get("userId") as string;
    const { code } = c.req.valid("json");
    const invalid = () =>
      httpError(c, 400, "OAUTH_STATE_INVALID", "This GitHub link request is invalid or has expired. Try again.");

    const row = await queryOne<{
      user_id: string; github_id: string; github_login: string; created_at: string; used_at: string | null; purpose: string;
    }>(
      "SELECT user_id, github_id, github_login, created_at, used_at, purpose FROM github_link_handoffs WHERE code = :code",
      { code },
    );
    // Only the account that started the link may claim it: a link someone else
    // started and that finished in this browser binds nothing.
    if (!row || row.purpose !== "link" || row.used_at || row.user_id !== userId) {
      audit("account.github.link_invalid", { userId, ip: getClientIp(c) });
      return invalid();
    }
    if (Date.now() - new Date(row.created_at).getTime() > LINK_HANDOFF_TTL_MS) return invalid();
    const consumed = await execute(
      "UPDATE github_link_handoffs SET used_at = :now WHERE code = :code AND used_at IS NULL",
      { now: new Date().toISOString(), code },
    );
    if (consumed.changes !== 1) return invalid();

    const bound = await bindGithub(userId, row.github_id, row.github_login);
    if (!bound.ok) {
      audit("account.github.link_conflict", { userId, ip: getClientIp(c) });
      return httpError(c, 409, "GITHUB_ALREADY_LINKED", "That GitHub account is already bound to another Lumo account.");
    }
    audit("account.github.linked", { userId, ip: getClientIp(c) });
    return c.json(await identitiesWire(userId));
  },
);

// ── Re-authentication for irreversible actions ───────────────────────────────

app.post("/reauth/send-code", authMiddleware, sendLimit, async (c) => {
  const userId = c.get("userId") as string;
  const email = await getIdentity(userId, "email");
  if (!email) {
    return httpError(c, 409, "NOT_ENABLED", "This account has no verified email to send a code to.");
  }
  const issued = await issueCode({ userId, purpose: "step_up", channel: "email", target: email.provider_uid });
  if (!issued.ok) {
    audit("account.reauth_code.limited", { userId, reason: issued.reason, ip: getClientIp(c) });
    c.header("Retry-After", String(issued.retryAfter));
    return httpError(c, 429, "CODE_SEND_LIMITED", `Too many codes requested. Try again in ${issued.retryAfter} seconds.`);
  }
  const msg = reauthCodeEmail(issued.code, Math.round(CODE_TTL_MS / 60_000));
  const sent = await sendEmail({ to: email.provider_uid, ...msg });
  if (!sent) {
    await discardCode(issued.id);
    audit("account.reauth_code.undelivered", { userId, ip: getClientIp(c) });
    return httpError(c, 503, "EMAIL_UNAVAILABLE", "The code email could not be sent. Try again later.");
  }
  audit("account.reauth_code.sent", { userId, ip: getClientIp(c) });
  return c.json({ ok: true as const, expiresIn: issued.expiresIn, resendAfter: issued.resendAfter });
});

app.post("/reauth/github-start", authMiddleware, writeLimit, async (c) => {
  const userId = c.get("userId") as string;
  if (!githubOauth.isConfigured()) {
    return httpError(c, 501, "OAUTH_NOT_CONFIGURED", "GitHub login is not enabled on this server.");
  }
  if (!(await getIdentity(userId, "github"))) {
    return httpError(c, 409, "NOT_ENABLED", "This account has no GitHub bound.");
  }
  const state = nanoid(32);
  await execute(
    "INSERT INTO oauth_states (state, created_at, purpose, user_id) VALUES (:state, :now, 'reauth', :uid)",
    { state, now: new Date().toISOString(), uid: userId },
  );
  audit("account.github.reauth_start", { userId, ip: getClientIp(c) });
  return c.json({ url: githubOauth.buildAuthorizeUrl(state) });
});

app.post("/password/set", authMiddleware, writeLimit, validate("json", SetPasswordBodySchema), async (c) => {
  const userId = c.get("userId") as string;
  const { new_password } = c.req.valid("json");
  const hash = await hashPassword(new_password);
  // Only an account with no known password: anyone else must prove the current
  // one through /v1/auth/change-password. The WHERE makes this a single check.
  const res = await execute(
    "UPDATE users SET password_hash = :hash, password_set = 1 WHERE id = :id AND password_set = 0",
    { hash, id: userId },
  );
  if (res.changes !== 1) {
    return httpError(c, 409, "PASSWORD_ALREADY_SET", "This account already has a password. Change it instead.");
  }
  audit("account.password.set", { userId, ip: getClientIp(c) });
  return c.json({ ok: true as const });
});

export default app;
