/**
 * Free-quota claims (额度跟着身份走).
 *
 * A verified email or GitHub account unlocks the larger monthly free tier of
 * the public AI quota. Before this module, "verified" only meant "the account
 * has an identity right now". An identity can be unbound and bound again
 * elsewhere, and deleting an account frees its email, so one email could be
 * cycled through new accounts to collect the free tier again and again.
 *
 * Now each identity unlocks the free tier for ONE account only: the first
 * account it was bound to. That account keeps the claim even if it unbinds the
 * identity and binds it back later. Any other account that binds the same
 * identity gets the unverified tier. Claims are never deleted. When the account
 * that made one is deleted, the claim stays but its account id is replaced by
 * DELETED_ACCOUNT, so nothing links it back to the old account.
 *
 * A claim stores a keyed hash of the identity (HMAC with a key derived from
 * LUMO_ENCRYPTION_KEY), never the email address or GitHub id itself, so a
 * deleted account leaves no readable address behind.
 *
 * `user_identities.quota_eligible` caches the answer per identity row:
 *   1 = this row's identity claims the free tier for this account
 *   0 = another account claimed it first
 *   NULL = not decided yet (rows written before this existed, or by a path
 *          that skipped the claim); decided lazily, oldest row first.
 */
import { createHmac } from "node:crypto";
import { query, queryOne, execute } from "../db/client.js";
import { assertStrongSecret } from "./secret-policy.js";

/** Stands in for the claiming account once that account is deleted. */
export const DELETED_ACCOUNT = "deleted";

function claimHmacKey(): Buffer {
  const secret = assertStrongSecret("LUMO_ENCRYPTION_KEY", process.env.LUMO_ENCRYPTION_KEY);
  // Domain-separated from every other use of the secret.
  return createHmac("sha256", secret).update("lumo/quota-claim/v1").digest();
}

/** Keyed hash of a normalized identity (provider + provider_uid). */
export function claimKey(provider: string, providerUid: string): string {
  return createHmac("sha256", claimHmacKey()).update(`${provider}:${providerUid}`).digest("hex");
}

/**
 * Claim the free tier for `userId` through this identity, unless another
 * account claimed it first. Records the answer on the identity row and returns
 * whether this account holds the claim. `providerUid` must already be in its
 * stored (normalized) form.
 */
export async function claimFreeQuota(
  userId: string,
  provider: string,
  providerUid: string,
  now: Date = new Date(),
): Promise<boolean> {
  const key = claimKey(provider, providerUid);
  await execute(
    `INSERT OR IGNORE INTO ai_quota_identity_claims (identity_key, provider, claimed_by, claimed_at)
     VALUES (:k, :p, :uid, :now)`,
    { k: key, p: provider, uid: userId, now: now.toISOString() },
  );
  const owner = await queryOne<{ claimed_by: string }>(
    "SELECT claimed_by FROM ai_quota_identity_claims WHERE identity_key = :k",
    { k: key },
  );
  const eligible = owner?.claimed_by === userId;
  await execute(
    `UPDATE user_identities SET quota_eligible = :e
      WHERE user_id = :uid AND provider = :p AND provider_uid = :puid`,
    { e: eligible ? 1 : 0, uid: userId, p: provider, puid: providerUid },
  );
  return eligible;
}

/**
 * Decide every identity row that has no answer yet, oldest first, so when two
 * accounts once held the same identity the earlier one keeps the claim.
 * Pass a user id to settle only that account's rows.
 */
export async function settlePendingClaims(userId?: string): Promise<void> {
  const rows = await query<{ user_id: string; provider: string; provider_uid: string }>(
    `SELECT user_id, provider, provider_uid FROM user_identities
      WHERE quota_eligible IS NULL ${userId ? "AND user_id = :uid" : ""}
      ORDER BY created_at ASC, id ASC`,
    userId ? { uid: userId } : {},
  );
  for (const r of rows) await claimFreeQuota(r.user_id, r.provider, r.provider_uid);
}

/** Whether the account holds the free tier through any identity it has now. */
export async function holdsFreeQuota(userId: string): Promise<boolean> {
  await settlePendingClaims(userId);
  const row = await queryOne<{ n: number }>(
    "SELECT COUNT(*) AS n FROM user_identities WHERE user_id = :uid AND quota_eligible = 1",
    { uid: userId },
  );
  return Number(row?.n ?? 0) > 0;
}
