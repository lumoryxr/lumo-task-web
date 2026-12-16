/**
 * Per-network daily cap on new accounts (每个 IP 每天的注册上限).
 *
 * The free AI quota is per account, so the cheapest way to farm it is to make
 * many accounts. The per-minute auth limit slows that down but resets every
 * minute; this caps how many accounts one client IP can create per UTC day,
 * across both password registration and first-time GitHub sign-in.
 *
 *   • Stored in the database (`signup_ip_daily`), so a restart or deploy doesn't
 *     reset it. The IP is kept only as a keyed hash, never the address.
 *   • One atomic upsert per attempt: two parallel sign-ups can't both take the
 *     last slot.
 *   • An internal or unknown IP is never capped. That only happens when the
 *     real-IP setting is wrong, and then every visitor would share one IP and
 *     one cap, so the whole site's sign-ups would stop. `client_ip.private`
 *     already warns about that case.
 *
 * Env: LUMO_SIGNUP_IP_DAILY_LIMIT (default 10; 0 turns the cap off).
 */
import { createHmac } from "node:crypto";
import { isIP } from "node:net";
import { execute } from "../db/client.js";
import { isInternalAddress } from "./clientIp.js";
import { assertStrongSecret } from "./secret-policy.js";

export const DEFAULT_SIGNUP_IP_DAILY_LIMIT = 10;

export function signupIpDailyLimit(): number {
  const raw = process.env.LUMO_SIGNUP_IP_DAILY_LIMIT;
  if (raw === undefined || raw.trim() === "") return DEFAULT_SIGNUP_IP_DAILY_LIMIT;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : DEFAULT_SIGNUP_IP_DAILY_LIMIT;
}

function ipHash(ip: string): string {
  const secret = assertStrongSecret("LUMO_ENCRYPTION_KEY", process.env.LUMO_ENCRYPTION_KEY);
  const key = createHmac("sha256", secret).update("lumo/signup-ip/v1").digest();
  return createHmac("sha256", key).update(ip.toLowerCase()).digest("hex");
}

/** Seconds until the next UTC midnight, at least 1. */
export function secondsUntilUtcMidnight(now: Date = new Date()): number {
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  return Math.max(1, Math.ceil((next - now.getTime()) / 1000));
}

export type SignupSlot =
  | { ok: true; counted: boolean }
  | { ok: false; retryAfterSec: number };

/**
 * Take one of today's new-account slots for this IP. Call it only once the
 * account is about to be created (after the username check), so a refused or
 * invalid attempt doesn't use a slot.
 */
export async function takeSignupSlot(ip: string, now: Date = new Date()): Promise<SignupSlot> {
  const limit = signupIpDailyLimit();
  if (limit === 0 || !isIP(ip) || isInternalAddress(ip)) return { ok: true, counted: false };
  const day = now.toISOString().slice(0, 10);
  const { changes } = await execute(
    `INSERT INTO signup_ip_daily (ip_hash, day, count) VALUES (:h, :day, 1)
     ON CONFLICT (ip_hash, day) DO UPDATE SET count = count + 1 WHERE count < :limit`,
    { h: ipHash(ip), day, limit },
  );
  if (changes === 0) return { ok: false, retryAfterSec: secondsUntilUtcMidnight(now) };
  return { ok: true, counted: true };
}
