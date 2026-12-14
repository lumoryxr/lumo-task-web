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
 * so an admin who knows an address can still find its events. A
 * `typedUsername` field (what someone typed at sign-in, which may be a
 * password pasted into the wrong box) becomes `usernameHash` the same way.
 */
import { Counter } from "prom-client";
import { log } from "./logger.js";
import { register } from "./metrics.js";
import { auditEmailHash, auditUsernameHash, persistAudit } from "./auditStore.js";

/**
 * Every audit event also bumps `lumo_audit_events_total{event}` on /metrics
 * (sign-ups, failed and locked sign-ins, IP-limited sign-ups, deletions …).
 * Event names are fixed strings in the code, so the label stays bounded.
 */
const auditEventsTotal = new Counter({
  name: "lumo_audit_events_total",
  help: "Audit events since the process started, by event name (e.g. auth.register, auth.signin.fail).",
  labelNames: ["event"] as const,
  registers: [register],
});

function hashOrUnavailable(hash: (v: string) => string, value: string): string {
  try {
    return hash(value);
  } catch {
    return "unavailable";
  }
}

function withoutClearIdentifiers(fields: Record<string, unknown>): Record<string, unknown> {
  let out = fields;
  if (typeof out.email === "string" && out.email) {
    const { email, ...rest } = out;
    out = { ...rest, emailHash: hashOrUnavailable(auditEmailHash, email as string) };
  }
  if ("typedUsername" in out) {
    const { typedUsername, ...rest } = out;
    out = typeof typedUsername === "string" && typedUsername
      ? { ...rest, usernameHash: hashOrUnavailable(auditUsernameHash, typedUsername) }
      : rest;
  }
  return out;
}

export function audit(event: string, fields: Record<string, unknown> = {}): void {
  const safe = withoutClearIdentifiers(fields);
  try {
    auditEventsTotal.inc({ event });
  } catch {
    // Metrics must never break auditing.
  }
  log("info", { category: "audit", audit: event, ...safe });
  persistAudit(event, safe);
}
