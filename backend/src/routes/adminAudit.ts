import { Hono } from "hono";
import { AdminAuditQuerySchema, type AdminAuditEvent } from "@lumo/contracts";
import { query } from "../db/client.js";
import { authMiddleware } from "../middleware/auth.js";
import { requireAdmin } from "../lib/admin.js";
import { validate } from "../lib/validate.js";
import { httpError } from "../lib/errors.js";
import { auditRetentionDays } from "../lib/auditStore.js";
import type { Variables } from "../env.js";

/**
 * Admin audit log (mounted at /v1/admin): `GET /audit`. Newest first, keyset
 * paged on (ts, id) so a page never skips or repeats an event while new ones
 * keep arriving. Only accounts on the LUMO_ADMIN_EMAILS allow-list get in.
 */
const app = new Hono<{ Variables: Variables }>();

const DEFAULT_LIMIT = 50;

type AuditJoinRow = {
  id: string;
  ts: string;
  event: string;
  user_id: string | null;
  username: string | null;
  target_user_id: string | null;
  ip: string | null;
  request_id: string | null;
  details_json: string;
};

export function encodeAuditCursor(ts: string, id: string): string {
  return Buffer.from(`${ts}|${id}`, "utf8").toString("base64url");
}

export function decodeAuditCursor(cursor: string): { ts: string; id: string } | null {
  const raw = Buffer.from(cursor, "base64url").toString("utf8");
  const sep = raw.indexOf("|");
  if (sep <= 0) return null;
  const ts = raw.slice(0, sep);
  const id = raw.slice(sep + 1);
  if (!/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(ts) || !/^ae_[\w-]{1,32}$/.test(id)) return null;
  return { ts, id };
}

function parseDetails(json: string): Record<string, unknown> {
  try {
    const v = JSON.parse(json);
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

app.get("/audit", authMiddleware, requireAdmin, validate("query", AdminAuditQuerySchema), async (c) => {
  const q = c.req.valid("query");
  const limit = q.limit ?? DEFAULT_LIMIT;
  const where: string[] = [];
  const params: Record<string, string | number> = { limit: limit + 1 };

  if (q.event) {
    if (q.event.endsWith(".")) {
      // Prefix match. Event names are [a-z0-9_.], so only `_` needs escaping.
      where.push("a.event LIKE :eventPrefix ESCAPE '\\'");
      params.eventPrefix = q.event.replace(/_/g, "\\_") + "%";
    } else {
      where.push("a.event = :event");
      params.event = q.event;
    }
  }
  if (q.userId) {
    where.push("(a.user_id = :uid OR a.target_user_id = :uid)");
    params.uid = q.userId;
  }
  if (q.ip) {
    where.push("a.ip = :ip");
    params.ip = q.ip;
  }
  if (q.before) {
    const cur = decodeAuditCursor(q.before);
    if (!cur) return httpError(c, 400, "VALIDATION_ERROR", "Invalid cursor");
    where.push("(a.ts < :cts OR (a.ts = :cts AND a.id < :cid))");
    params.cts = cur.ts;
    params.cid = cur.id;
  }

  const rows = await query<AuditJoinRow>(
    `SELECT a.id, a.ts, a.event, a.user_id, u.username AS username, a.target_user_id,
            a.ip, a.request_id, a.details_json
       FROM audit_events a
       LEFT JOIN users u ON u.id = a.user_id
      ${where.length ? "WHERE " + where.join(" AND ") : ""}
      ORDER BY a.ts DESC, a.id DESC
      LIMIT :limit`,
    params,
  );

  const page = rows.slice(0, limit);
  const items: AdminAuditEvent[] = page.map((r) => ({
    id: r.id,
    ts: r.ts,
    event: r.event,
    userId: r.user_id,
    username: r.username,
    targetUserId: r.target_user_id,
    ip: r.ip,
    requestId: r.request_id,
    details: parseDetails(r.details_json),
  }));
  const last = page[page.length - 1];
  return c.json({
    items,
    nextCursor: rows.length > limit && last ? encodeAuditCursor(last.ts, last.id) : null,
    retentionDays: auditRetentionDays(),
  });
});

export default app;
