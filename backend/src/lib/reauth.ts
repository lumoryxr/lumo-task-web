/**
 * Re-authentication for irreversible actions (deleting the account).
 *
 * A signed-in session alone is not enough: a stolen token, or a laptop left
 * open, must not be able to erase the account. The caller proves ownership
 * with one factor the account has:
 *   • `password` — accounts that have one;
 *   • `code` — a 6-digit code mailed to the bound email (purpose "step_up");
 *   • `github_code` — the account's own GitHub signed in again
 *     (POST /v1/account/reauth/github-start → callback → handoff code).
 */
import { queryOne, execute } from "../db/client.js";
import { verifyPassword, dummyVerify } from "./password.js";
import { verifyCode } from "./verificationCode.js";
import { getIdentity } from "./identities.js";

/** A GitHub confirmation must be used within this long of the callback. */
export const GITHUB_REAUTH_TTL_MS = 10 * 60_000;

export type ReauthMethod = "password" | "email_code" | "github";

export type ReauthResult =
  | { ok: true; method: ReauthMethod }
  | { ok: false; status: 400 | 403; code: "VALIDATION_ERROR" | "REAUTH_FAILED"; message: string };

export interface ReauthProof {
  password?: string;
  code?: string;
  github_code?: string;
}

const failed = (message: string): ReauthResult => ({ ok: false, status: 403, code: "REAUTH_FAILED", message });
const unusable = (message: string): ReauthResult => ({ ok: false, status: 400, code: "VALIDATION_ERROR", message });

export async function verifyReauth(userId: string, proof: ReauthProof): Promise<ReauthResult> {
  if (proof.password !== undefined) {
    const user = await queryOne<{ password_hash: string | null; password_set: number }>(
      "SELECT password_hash, password_set FROM users WHERE id = :id",
      { id: userId },
    );
    if (!user?.password_set || !user.password_hash) {
      await dummyVerify(proof.password);
      return unusable("This account has no password. Confirm with your email or GitHub instead.");
    }
    return (await verifyPassword(proof.password, user.password_hash))
      ? { ok: true, method: "password" }
      : failed("That password isn't right.");
  }

  if (proof.code !== undefined) {
    const email = await getIdentity(userId, "email");
    if (!email) return unusable("This account has no verified email.");
    const r = await verifyCode({ userId, purpose: "step_up", target: email.provider_uid, code: proof.code });
    if (r.ok) return { ok: true, method: "email_code" };
    return failed(
      r.reason === "invalid"
        ? "That code isn't right."
        : "That code has expired or was already used. Send a new one.",
    );
  }

  if (proof.github_code !== undefined) {
    const github = await getIdentity(userId, "github");
    if (!github) return unusable("This account has no GitHub bound.");
    const row = await queryOne<{ user_id: string; github_id: string; created_at: string; used_at: string | null; purpose: string }>(
      "SELECT user_id, github_id, created_at, used_at, purpose FROM github_link_handoffs WHERE code = :code",
      { code: proof.github_code },
    );
    if (!row || row.purpose !== "reauth" || row.used_at || row.user_id !== userId) {
      return failed("This GitHub confirmation is invalid or has expired. Try again.");
    }
    if (Date.now() - new Date(row.created_at).getTime() > GITHUB_REAUTH_TTL_MS) {
      return failed("This GitHub confirmation has expired. Try again.");
    }
    const consumed = await execute(
      "UPDATE github_link_handoffs SET used_at = :now WHERE code = :code AND used_at IS NULL",
      { now: new Date().toISOString(), code: proof.github_code },
    );
    if (consumed.changes !== 1) return failed("This GitHub confirmation was already used. Try again.");
    // Signing in to some other GitHub account proves nothing about this one.
    if (row.github_id !== github.provider_uid) {
      return failed("That isn't the GitHub account bound to this Lumo account.");
    }
    return { ok: true, method: "github" };
  }

  return unusable("Confirm with your password, an email code or GitHub.");
}
