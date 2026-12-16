/**
 * Account identities — the verified ways an account is bound to the outside
 * world (an email address, a GitHub account; later Google, Apple, a phone).
 *
 * `user_identities` is the source of truth. The legacy `users.email`,
 * `users.email_verified` and `users.github_user_id` columns are kept in step
 * here as mirrors, so code that still reads them (sync, export, admin checks,
 * the user profile) stays correct.
 *
 * Only verified identities are stored: an address someone typed but never
 * confirmed doesn't belong to anyone and can't block its real owner.
 */
import { nanoid } from "nanoid";
import { query, queryOne, execute } from "../db/client.js";
import type { IdentityRow } from "../db/rows.js";
import { claimFreeQuota } from "./quotaClaims.js";

export type IdentityProvider = "email" | "github";

/** Canonical form of an email address for comparison and uniqueness. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export async function listIdentities(userId: string): Promise<IdentityRow[]> {
  return query<IdentityRow>(
    "SELECT * FROM user_identities WHERE user_id = :uid ORDER BY created_at ASC",
    { uid: userId },
  );
}

export async function getIdentity(userId: string, provider: IdentityProvider): Promise<IdentityRow | undefined> {
  return queryOne<IdentityRow>(
    "SELECT * FROM user_identities WHERE user_id = :uid AND provider = :p",
    { uid: userId, p: provider },
  );
}

/** The account that owns this identity, or null. */
export async function findOwner(provider: IdentityProvider, providerUid: string): Promise<string | null> {
  const row = await queryOne<{ user_id: string }>(
    "SELECT user_id FROM user_identities WHERE provider = :p AND provider_uid = :uid",
    { p: provider, uid: provider === "email" ? normalizeEmail(providerUid) : providerUid },
  );
  return row?.user_id ?? null;
}

/** The account whose VERIFIED email is this address (case-insensitive), or null. */
export async function findUserByVerifiedEmail(email: string): Promise<string | null> {
  return findOwner("email", email);
}

export type BindResult = { ok: true; replaced: string | null } | { ok: false; reason: "taken" };

/**
 * Bind (or replace) the account's email. Call only after the address has been
 * proven — e.g. a verification code sent to it was entered. Returns the
 * previously bound address when this was a change, so the caller can notify it.
 */
export async function bindEmail(userId: string, email: string, now = new Date()): Promise<BindResult> {
  const uid = normalizeEmail(email);
  const display = email.trim();
  const owner = await findOwner("email", uid);
  if (owner && owner !== userId) return { ok: false, reason: "taken" };

  const current = await getIdentity(userId, "email");
  const nowIso = now.toISOString();
  if (current) {
    await execute(
      `UPDATE user_identities
          SET provider_uid = :uid, display = :display, verified_at = :now
        WHERE id = :id`,
      { uid, display, now: nowIso, id: current.id },
    );
  } else {
    await execute(
      `INSERT INTO user_identities (id, user_id, provider, provider_uid, display, verified_at, created_at)
       VALUES (:id, :user, 'email', :uid, :display, :now, :now)`,
      { id: "idn_" + nanoid(16), user: userId, uid, display, now: nowIso },
    );
  }

  // The first account an address is bound to keeps its free AI quota tier.
  await claimFreeQuota(userId, "email", uid, now);

  // Mirror. An unverified copy of the same address held by ANOTHER account (the
  // legacy "typed but never confirmed" state) loses it: proof of ownership wins.
  await execute(
    "UPDATE users SET email = NULL, email_verified = 0 WHERE lower(email) = :uid AND id != :id",
    { uid, id: userId },
  );
  await execute(
    "UPDATE users SET email = :display, email_verified = 1 WHERE id = :id",
    { display, id: userId },
  );

  const replaced = current && current.provider_uid !== uid ? current.display ?? current.provider_uid : null;
  return { ok: true, replaced };
}

/** Bind a GitHub account. `githubId` is GitHub's stable numeric id. */
export async function bindGithub(
  userId: string,
  githubId: string,
  login: string | null,
  now = new Date(),
): Promise<BindResult> {
  const owner = await findOwner("github", githubId);
  if (owner && owner !== userId) return { ok: false, reason: "taken" };

  const current = await getIdentity(userId, "github");
  const nowIso = now.toISOString();
  if (current) {
    await execute(
      "UPDATE user_identities SET provider_uid = :gid, display = :login, verified_at = :now WHERE id = :id",
      { gid: githubId, login, now: nowIso, id: current.id },
    );
  } else {
    await execute(
      `INSERT INTO user_identities (id, user_id, provider, provider_uid, display, verified_at, created_at)
       VALUES (:id, :user, 'github', :gid, :login, :now, :now)`,
      { id: "idn_" + nanoid(16), user: userId, gid: githubId, login, now: nowIso },
    );
  }
  // The first account a GitHub account is bound to keeps its free AI quota tier.
  await claimFreeQuota(userId, "github", githubId, now);
  await execute("UPDATE users SET github_user_id = :gid WHERE id = :id", { gid: githubId, id: userId });
  return { ok: true, replaced: current && current.provider_uid !== githubId ? current.provider_uid : null };
}

/** Record a use (sign-in / verification) and refresh the display name if given. */
export async function touchIdentity(
  userId: string,
  provider: IdentityProvider,
  display?: string | null,
  now = new Date(),
): Promise<void> {
  await execute(
    `UPDATE user_identities
        SET last_used_at = :now, display = COALESCE(:display, display)
      WHERE user_id = :uid AND provider = :p`,
    { now: now.toISOString(), display: display ?? null, uid: userId, p: provider },
  );
}

/** Remove a binding and clear its mirror column. Returns whether one existed. */
export async function unbind(userId: string, provider: IdentityProvider): Promise<boolean> {
  const res = await execute(
    "DELETE FROM user_identities WHERE user_id = :uid AND provider = :p",
    { uid: userId, p: provider },
  );
  if (provider === "email") {
    await execute("UPDATE users SET email = NULL, email_verified = 0 WHERE id = :id", { id: userId });
  } else {
    await execute("UPDATE users SET github_user_id = NULL WHERE id = :id", { id: userId });
  }
  return res.changes > 0;
}
