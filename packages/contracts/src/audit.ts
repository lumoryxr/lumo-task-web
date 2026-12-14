import { z } from "zod";

/**
 * Admin audit log (审计日志) — `GET /v1/admin/audit`.
 *
 * Newest first, keyset-paged by `before` (the `nextCursor` of the previous
 * page). Filters combine with AND.
 */
export const AdminAuditQuerySchema = z.object({
  /** Exact event name (`auth.signin.fail`) or a prefix ending in `.` (`account.`). */
  event: z.string().trim().min(1).max(64).regex(/^[a-z0-9_.]+$/).optional(),
  /** Events done by this account or, for admin actions, done to it. */
  userId: z.string().trim().min(1).max(64).optional(),
  /** Events from this client IP. */
  ip: z.string().trim().min(1).max(64).optional(),
  /** Opaque cursor from the previous page's `nextCursor`. */
  before: z.string().trim().min(1).max(200).optional(),
  /** Page size, 1–200 (default 50). */
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

export const AdminAuditEventSchema = z.object({
  id: z.string(),
  /** ISO-8601 UTC. */
  ts: z.string(),
  event: z.string(),
  /** Who did it (null for anonymous events such as a failed sign-in). */
  userId: z.string().nullable(),
  /** That account's username, when it still exists. */
  username: z.string().nullable(),
  /** For admin actions: the account it was done to. */
  targetUserId: z.string().nullable(),
  ip: z.string().nullable(),
  requestId: z.string().nullable(),
  /** Extra fields of the event, redacted; email addresses appear only as `emailHash`. */
  details: z.record(z.string(), z.unknown()),
});

export const AdminAuditResponseSchema = z.object({
  items: z.array(AdminAuditEventSchema),
  nextCursor: z.string().nullable(),
  /** Days events are kept. */
  retentionDays: z.number().int().positive(),
});

export type AdminAuditQuery = z.infer<typeof AdminAuditQuerySchema>;
export type AdminAuditEvent = z.infer<typeof AdminAuditEventSchema>;
export type AdminAuditResponse = z.infer<typeof AdminAuditResponseSchema>;
