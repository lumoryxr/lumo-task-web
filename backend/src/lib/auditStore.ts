/**
 * Durable copy of the audit log (审计日志落库).
 *
 * `audit()` used to write only to stdout, so an event lived exactly as long as
 * the platform kept logs, and nobody could look one up from the app. Every
 * audit event is now also written to the `audit_events` table, kept for
 * LUMO_AUDIT_RETENTION_DAYS (default 180) and readable by admins through
 * `GET /v1/admin/audit`.
 *
 * Rules:
 *   • Fire-and-forget: a failed write logs a warning and never breaks the
 *     request that raised the event.
 *   • Identifiers only. `userId` (who did it), `targetUserId` (whom it was done
 *     to, for admin actions) and `ip` get their own columns; everything else
 *     goes into `details` after key-based redaction. Email addresses are stored
 *     as a keyed hash, never in clear (they can still be matched by an admin
 *     who knows the address, through the same hash).
 *   • A few very frequent, low-value events stay in the stdout log only, so the
 *     table holds what someone would actually look up.
 *   • LUMO_AUDIT_DB=0 turns the table writes off (stdout logging stays).
 */
import { createHmac } from "node:crypto";
import { nanoid } from "nanoid";
import { execute } from "../db/client.js";
import { currentCorrelation, log, redactForLog } from "./logger.js";
import { assertStrongSecret } from "./secret-policy.js";

export const DEFAULT_AUDIT_RETENTION_DAYS = 180;
const MAX_DETAILS_CHARS = 1000;

/** Events kept out of the table: one per token refresh is noise, not evidence. */
const STDOUT_ONLY = new Set<string>(["auth.refresh.ok"]);

const pending = new Set<Promise<void>>();

export function auditRetentionDays(): number {
  const raw = process.env.LUMO_AUDIT_RETENTION_DAYS;
  if (raw === undefined || raw.trim() === "") return DEFAULT_AUDIT_RETENTION_DAYS;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : DEFAULT_AUDIT_RETENTION_DAYS;
}

function enabled(): boolean {
  return process.env.LUMO_AUDIT_DB !== "0";
}

/** Keyed hash of an email address, the same for the same address (case-insensitive). */
export function auditEmailHash(email: string): string {
  const secret = assertStrongSecret("LUMO_ENCRYPTION_KEY", process.env.LUMO_ENCRYPTION_KEY);
  const key = createHmac("sha256", secret).update("lumo/audit-email/v1").digest();
  return createHmac("sha256", key).update(email.trim().toLowerCase()).digest("hex").slice(0, 24);
}

/**
 * Keyed hash of a username someone typed at sign-in. What is typed there is
 * not always a username (people paste passwords into the wrong box), so it is
 * never kept in clear; the same name still gives the same hash, so an admin
 * who knows a name can find its failed attempts.
 */
export function auditUsernameHash(username: string): string {
  const secret = assertStrongSecret("LUMO_ENCRYPTION_KEY", process.env.LUMO_ENCRYPTION_KEY);
  const key = createHmac("sha256", secret).update("lumo/audit-username/v1").digest();
  return createHmac("sha256", key).update(username.trim().toLowerCase()).digest("hex").slice(0, 24);
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v.slice(0, 128) : null;
}

/** Split audit fields into the row's columns and its details JSON. */
export function toAuditRow(event: string, fields: Record<string, unknown>) {
  const { userId, targetUserId, ip, email, typedUsername, ...rest } = fields;
  const details: Record<string, unknown> = { ...(redactForLog(rest) as Record<string, unknown>) };
  if (typeof email === "string" && email) details.emailHash = auditEmailHash(email);
  if (typeof typedUsername === "string" && typedUsername) details.usernameHash = auditUsernameHash(typedUsername);
  let detailsJson = JSON.stringify(details);
  if (detailsJson.length > MAX_DETAILS_CHARS) detailsJson = JSON.stringify({ truncated: true });
  return {
    id: "ae_" + nanoid(14),
    ts: new Date().toISOString(),
    event: event.slice(0, 64),
    user_id: str(userId),
    target_user_id: str(targetUserId),
    ip: str(ip),
    request_id: str(currentCorrelation()?.requestId),
    details_json: detailsJson,
  };
}

/** Write one event to `audit_events` in the background. Never throws. */
export function persistAudit(event: string, fields: Record<string, unknown>): void {
  if (!enabled() || STDOUT_ONLY.has(event)) return;
  let row: ReturnType<typeof toAuditRow>;
  try {
    row = toAuditRow(event, fields);
  } catch (err) {
    log("warn", { msg: "audit.persist_failed", event, error: err instanceof Error ? err.message : String(err) });
    return;
  }
  const p = execute(
    `INSERT INTO audit_events (id, ts, event, user_id, target_user_id, ip, request_id, details_json)
     VALUES (:id, :ts, :event, :user_id, :target_user_id, :ip, :request_id, :details_json)`,
    row,
  )
    .then(() => undefined)
    .catch((err: unknown) => {
      log("warn", { msg: "audit.persist_failed", event, error: err instanceof Error ? err.message : String(err) });
    })
    .finally(() => {
      pending.delete(p);
    });
  pending.add(p);
}

/** Wait for every background audit write started so far (tests, shutdown). */
export async function flushAuditWrites(): Promise<void> {
  while (pending.size > 0) await Promise.all([...pending]);
}

/** Delete events older than the retention period. Returns rows removed. */
export async function pruneAuditEvents(days = auditRetentionDays()): Promise<number> {
  const cutoff = new Date(Date.now() - days * 86_400_000).toISOString();
  const res = await execute("DELETE FROM audit_events WHERE ts < :cutoff", { cutoff });
  return res.changes;
}

