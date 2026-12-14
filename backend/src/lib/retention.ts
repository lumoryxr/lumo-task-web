/**
 * Daily clean-up of the time-limited logs kept in the database: the audit log
 * (`audit_events`, LUMO_AUDIT_RETENTION_DAYS) and the AI request log
 * (`ai_requests`, LUMO_AI_REQUEST_RETENTION_DAYS). Both are also pruned at boot
 * by the migration. The timer never keeps the process alive.
 */
import { log } from "./logger.js";
import { pruneAuditEvents } from "./auditStore.js";
import { pruneAiRequests } from "./aiRequestLog.js";
import { pruneOAuthServer } from "./oauthServer.js";

const PRUNE_EVERY_MS = 24 * 60 * 60 * 1000;

const JOBS: Array<[string, () => Promise<number>]> = [
  ["audit_events", () => pruneAuditEvents()],
  ["ai_requests", () => pruneAiRequests()],
  ["mcp_oauth", () => pruneOAuthServer()],
];

export async function pruneExpiredLogs(): Promise<void> {
  for (const [table, run] of JOBS) {
    try {
      const removed = await run();
      if (removed > 0) log("info", { msg: "retention.pruned", table, removed });
    } catch (err) {
      log("warn", { msg: "retention.prune_failed", table, error: err instanceof Error ? err.message : String(err) });
    }
  }
}

export function startRetentionPruning(): { stop: () => void } {
  const timer = setInterval(() => void pruneExpiredLogs(), PRUNE_EVERY_MS);
  timer.unref();
  return { stop: () => clearInterval(timer) };
}
