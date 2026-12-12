/**
 * /v1/account — the account's bound logins ("identities").
 *
 *   GET    /identities              → what is bound, plus a pending email
 *   POST   /email/send-code         → email a 6-digit code to the address
 *   POST   /email/verify            → prove the address with the code; binds it
 *   DELETE /identities/:provider    → unbind the email or the GitHub account
 *
 * Binding an email is code-based: no activation links. GitHub is bound through
 * the OAuth flow in routes/oauthGithub.ts.
 */
import { Hono } from "hono";
import {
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
import { codeEmail, emailReplacedNotice } from "../lib/emailTemplates.js";
import { CODE_TTL_MS, discardCode, issueCode, verifyCode } from "../lib/verificationCode.js";
import { bindEmail, findOwner, getIdentity, listIdentities, normalizeEmail, unbind } from "../lib/identities.js";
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

export default app;
