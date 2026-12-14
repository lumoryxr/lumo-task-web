/**
 * Structured audit log for security-relevant events (auth, password reset,
 * account deletion, AI key changes, admin actions, …). Emitted through the
 * shared {@link log} seam so every audit line carries the same base envelope
 * (level, ts, service, env, version) and passes through the same secret
 * redaction as the rest of the app, while staying greppable by its stable
 * `category: "audit"` + `audit: <event>` keys. Each event is also kept in the
 * `audit_events` table (see auditStore.ts) unless it is one of the noisy ones.
 *
 * Field conventions: `userId` = who did it, `targetUserId` = whom an admin
 * action was done to, `ip` = the real client IP. Pass identifiers only and the
 * event — NEVER secrets (passwords, tokens, API keys). Credential-like keys are
 * redacted by the logger as a backstop, but audit records should not contain
 * them in the first place.
 *
 * An `email` field is never written out in clear: both the log line and the
 * table get `emailHash` instead (a keyed hash, the same for the same address),
 * so an admin who knows an address can still find its events.
 */
import { log } from "./logger.js";
import { auditEmailHash, persistAudit } from "./auditStore.js";

function withoutClearEmail(fields: Record<string, unknown>): Record<string, unknown> {
  if (typeof fields.email !== "string" || !fields.email) return fields;
  const { email, ...rest } = fields;
  let emailHash: string;
  try {
    emailHash = auditEmailHash(email);
  } catch {
    emailHash = "unavailable";
  }
  return { ...rest, emailHash };
}

export function audit(event: string, fields: Record<string, unknown> = {}): void {
  const safe = withoutClearEmail(fields);
  log("info", { category: "audit", audit: event, ...safe });
  persistAudit(event, safe);
}
