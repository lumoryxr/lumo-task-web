/**
 * One-time verification codes (6 digits) sent by email — later by SMS.
 *
 * Used to bind an email address now, and later for the step-up check before a
 * sensitive operation. A code is never stored in plain text: the row keeps an
 * HMAC-SHA256 of `row id + code`, keyed by a value derived from the server's
 * JWT secret, so a leaked table can't be brute-forced offline.
 *
 * Rules (all enforced here, in the database, so a server restart doesn't reset
 * them):
 *   • valid for 10 minutes, single use;
 *   • 5 wrong tries burn the code;
 *   • a new code for the same user + purpose voids the older ones;
 *   • 60 s between sends to the same target, 5 sends per account per hour,
 *     10 sends per target per day.
 */
import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { nanoid } from "nanoid";
import { query, queryOne, execute } from "../db/client.js";
import { assertStrongSecret } from "./secret-policy.js";

export type CodePurpose = "bind_email" | "step_up";
export type CodeChannel = "email";

export const CODE_TTL_MS = 10 * 60_000;
export const CODE_MAX_ATTEMPTS = 5;
export const RESEND_COOLDOWN_MS = 60_000;
export const MAX_SENDS_PER_USER_PER_HOUR = 5;
export const MAX_SENDS_PER_TARGET_PER_DAY = 10;

function hmacKey(): Buffer {
  const secret = assertStrongSecret("LUMO_JWT_SECRET", process.env.LUMO_JWT_SECRET);
  // Domain-separated so the code hash can never collide with a JWT signature.
  return createHmac("sha256", secret).update("lumo/verification-code/v1").digest();
}

function hashCode(id: string, code: string): string {
  return createHmac("sha256", hmacKey()).update(`${id}:${code}`).digest("hex");
}

/** Six digits, leading zeros kept. */
function newCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

export type IssueResult =
  | { ok: true; id: string; code: string; expiresIn: number; resendAfter: number }
  | { ok: false; reason: "cooldown" | "user_limit" | "target_limit"; retryAfter: number };

interface IssueInput {
  userId: string;
  purpose: CodePurpose;
  channel: CodeChannel;
  /** Where the code goes — an email address (already normalized). */
  target: string;
}

function secondsUntil(fromIso: string, windowMs: number, now: number): number {
  return Math.max(1, Math.ceil((new Date(fromIso).getTime() + windowMs - now) / 1000));
}

/** Mint a code, enforcing the send limits. The caller delivers `code`. */
export async function issueCode(input: IssueInput, now = Date.now()): Promise<IssueResult> {
  const nowIso = new Date(now).toISOString();

  const last = await queryOne<{ created_at: string }>(
    `SELECT created_at FROM verification_codes
      WHERE target = :target AND channel = :channel
      ORDER BY created_at DESC LIMIT 1`,
    { target: input.target, channel: input.channel },
  );
  if (last && now - new Date(last.created_at).getTime() < RESEND_COOLDOWN_MS) {
    return { ok: false, reason: "cooldown", retryAfter: secondsUntil(last.created_at, RESEND_COOLDOWN_MS, now) };
  }

  const hourAgo = new Date(now - 60 * 60_000).toISOString();
  const userSends = await query<{ created_at: string }>(
    `SELECT created_at FROM verification_codes
      WHERE user_id = :uid AND created_at > :since
      ORDER BY created_at ASC`,
    { uid: input.userId, since: hourAgo },
  );
  if (userSends.length >= MAX_SENDS_PER_USER_PER_HOUR) {
    return { ok: false, reason: "user_limit", retryAfter: secondsUntil(userSends[0].created_at, 60 * 60_000, now) };
  }

  const dayAgo = new Date(now - 24 * 60 * 60_000).toISOString();
  const targetSends = await query<{ created_at: string }>(
    `SELECT created_at FROM verification_codes
      WHERE target = :target AND channel = :channel AND created_at > :since
      ORDER BY created_at ASC`,
    { target: input.target, channel: input.channel, since: dayAgo },
  );
  if (targetSends.length >= MAX_SENDS_PER_TARGET_PER_DAY) {
    return {
      ok: false,
      reason: "target_limit",
      retryAfter: secondsUntil(targetSends[0].created_at, 24 * 60 * 60_000, now),
    };
  }

  // A fresh code voids every older live code for this user + purpose.
  await execute(
    `UPDATE verification_codes SET consumed_at = :now
      WHERE user_id = :uid AND purpose = :purpose AND consumed_at IS NULL`,
    { now: nowIso, uid: input.userId, purpose: input.purpose },
  );

  const id = "vc_" + nanoid(16);
  const code = newCode();
  await execute(
    `INSERT INTO verification_codes (id, user_id, purpose, channel, target, code_hash, attempts, expires_at, created_at)
     VALUES (:id, :uid, :purpose, :channel, :target, :hash, 0, :exp, :now)`,
    {
      id,
      uid: input.userId,
      purpose: input.purpose,
      channel: input.channel,
      target: input.target,
      hash: hashCode(id, code),
      exp: new Date(now + CODE_TTL_MS).toISOString(),
      now: nowIso,
    },
  );
  return {
    ok: true,
    id,
    code,
    expiresIn: Math.round(CODE_TTL_MS / 1000),
    resendAfter: Math.round(RESEND_COOLDOWN_MS / 1000),
  };
}

export type VerifyCodeResult =
  | { ok: true }
  | { ok: false; reason: "not_found" | "expired" | "too_many_attempts" }
  | { ok: false; reason: "invalid"; attemptsLeft: number };

interface VerifyInput {
  userId: string;
  purpose: CodePurpose;
  target: string;
  code: string;
}

/**
 * Check a code for this user + purpose + target and consume it on success.
 * Only the newest live code counts (older ones were voided when it was sent).
 */
export async function verifyCode(input: VerifyInput, now = Date.now()): Promise<VerifyCodeResult> {
  const row = await queryOne<{ id: string; code_hash: string; attempts: number; expires_at: string }>(
    `SELECT id, code_hash, attempts, expires_at FROM verification_codes
      WHERE user_id = :uid AND purpose = :purpose AND target = :target AND consumed_at IS NULL
      ORDER BY created_at DESC LIMIT 1`,
    { uid: input.userId, purpose: input.purpose, target: input.target },
  );
  if (!row) return { ok: false, reason: "not_found" };
  if (new Date(row.expires_at).getTime() <= now) return { ok: false, reason: "expired" };
  if (row.attempts >= CODE_MAX_ATTEMPTS) return { ok: false, reason: "too_many_attempts" };

  const expected = Buffer.from(row.code_hash, "hex");
  const given = Buffer.from(hashCode(row.id, input.code.trim()), "hex");
  const match = expected.length === given.length && timingSafeEqual(expected, given);

  if (!match) {
    await execute("UPDATE verification_codes SET attempts = attempts + 1 WHERE id = :id", { id: row.id });
    const attemptsLeft = CODE_MAX_ATTEMPTS - (row.attempts + 1);
    if (attemptsLeft <= 0) {
      await execute(
        "UPDATE verification_codes SET consumed_at = :now WHERE id = :id AND consumed_at IS NULL",
        { now: new Date(now).toISOString(), id: row.id },
      );
      return { ok: false, reason: "too_many_attempts" };
    }
    return { ok: false, reason: "invalid", attemptsLeft };
  }

  // Single use: the guarded UPDATE makes a concurrent double-submit succeed once.
  const res = await execute(
    "UPDATE verification_codes SET consumed_at = :now WHERE id = :id AND consumed_at IS NULL",
    { now: new Date(now).toISOString(), id: row.id },
  );
  if (res.changes === 0) return { ok: false, reason: "not_found" };
  return { ok: true };
}

/**
 * Forget a code that was never delivered (the email failed to send), so it
 * neither counts against the send limits nor starts the resend cooldown.
 */
export async function discardCode(id: string): Promise<void> {
  await execute("DELETE FROM verification_codes WHERE id = :id", { id });
}
