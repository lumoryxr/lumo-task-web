/**
 * Client-chosen ids on create (offline-first, ADR-0003 Phase 4).
 *
 * Create endpoints accept an optional `id` so an offline client can replay a
 * create. Ids are primary keys shared by every account, so before inserting
 * we look the id up:
 *   - free → insert as usual;
 *   - the caller's own live record → a replay: answer with that record;
 *   - anything else (another account's record, or the caller's deleted one)
 *     → 409 ID_TAKEN, without revealing what the record is.
 * Without this, a collision hit the primary key and surfaced as a 500.
 */
import type { Context } from "hono";
import { queryOne } from "../db/client.js";
import { httpError } from "./errors.js";

/** Tables whose create endpoint takes a client id. A closed set: never user input. */
export type ClientIdTable = "tasks" | "projects" | "people" | "habits" | "countdown_events";

export type ClientIdClaim<R> = { kind: "free" } | { kind: "replay"; row: R } | { kind: "taken" };

export async function claimClientId<R>(
  table: ClientIdTable,
  id: string | undefined,
  userId: string,
): Promise<ClientIdClaim<R>> {
  if (!id) return { kind: "free" };
  const owner = await queryOne<{ user_id: string }>(`SELECT user_id FROM ${table} WHERE id = :id`, { id });
  if (!owner) return { kind: "free" };
  if (owner.user_id === userId) {
    const row = await queryOne<R>(
      `SELECT * FROM ${table} WHERE id = :id AND user_id = :uid AND deleted_at IS NULL`,
      { id, uid: userId },
    );
    if (row) return { kind: "replay", row };
  }
  return { kind: "taken" };
}

export function idTaken(c: Context) {
  return httpError(
    c,
    409,
    "ID_TAKEN",
    "This id is already used by another record. Create it without an id, or with a new one.",
  );
}

/**
 * True for a SQLite primary-key / unique clash on an `id` column. Used by the
 * global error handler for the rare race where two creates with the same id
 * pass the lookup at once.
 */
export function isIdUniqueViolation(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /UNIQUE constraint failed: \w+\.id\b/.test(msg);
}
