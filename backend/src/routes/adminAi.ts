import { Hono } from "hono";
import { z } from "zod";
import { queryOne } from "../db/client.js";
import { authMiddleware } from "../middleware/auth.js";
import { requireAdmin } from "../lib/admin.js";
import { validate } from "../lib/validate.js";
import { httpError } from "../lib/errors.js";
import {
  addQuotaGrant,
  adminUsageReport,
  adminUserUsage,
  clearQuotaOverride,
  currentPeriod,
  setQuotaOverride,
} from "../lib/aiQuota.js";
import {
  AdminAiQuotaGrantBodySchema,
  AdminAiQuotaPutBodySchema,
  AdminAiUsageQuerySchema,
} from "@lumo/contracts";
import type { Variables } from "../env.js";
import { audit } from "../lib/audit.js";
import { getClientIp } from "../lib/clientIp.js";

/**
 * Admin view of the public AI quota (mounted at /v1/admin). Only accounts on
 * the LUMO_ADMIN_EMAILS allow-list get in. Every change records which admin
 * made it (ai_quota_overrides.updated_by, ai_quota_grants.created_by) and is
 * logged.
 */
const app = new Hono<{ Variables: Variables }>();

const UserParam = z.object({ userId: z.string().min(1).max(64) });

async function userExists(userId: string): Promise<boolean> {
  return !!(await queryOne<{ id: string }>("SELECT id FROM users WHERE id = :id", { id: userId }));
}

// GET /admin/ai-usage — site-wide usage and the accounts worth looking at.
app.get("/ai-usage", authMiddleware, requireAdmin, validate("query", AdminAiUsageQuerySchema), async (c) => {
  const { period, q } = c.req.valid("query");
  return c.json(await adminUsageReport(period ?? currentPeriod(), q));
});

// PUT /admin/ai-quota/:userId — the account's own monthly limit (null = unlimited).
app.put(
  "/ai-quota/:userId",
  authMiddleware,
  requireAdmin,
  validate("param", UserParam),
  validate("json", AdminAiQuotaPutBodySchema),
  async (c) => {
    const { userId } = c.req.valid("param");
    const body = c.req.valid("json");
    if (!(await userExists(userId))) return httpError(c, 404, "NOT_FOUND", "User not found");
    await setQuotaOverride(userId, body.monthly_tokens, body.note || null, c.get("userId"));
    audit("admin.ai_quota.set", {
      userId: c.get("userId"),
      targetUserId: userId,
      monthlyLimit: body.monthly_tokens,
      ip: getClientIp(c),
    });
    return c.json({ user: await adminUserUsage(userId) });
  },
);

// DELETE /admin/ai-quota/:userId — back to the default limit.
app.delete("/ai-quota/:userId", authMiddleware, requireAdmin, validate("param", UserParam), async (c) => {
  const { userId } = c.req.valid("param");
  if (!(await userExists(userId))) return httpError(c, 404, "NOT_FOUND", "User not found");
  await clearQuotaOverride(userId, c.get("userId"));
  audit("admin.ai_quota.reset", { userId: c.get("userId"), targetUserId: userId, ip: getClientIp(c) });
  return c.json({ user: await adminUserUsage(userId) });
});

// POST /admin/ai-quota/:userId/grants — extra tokens for this month only.
app.post(
  "/ai-quota/:userId/grants",
  authMiddleware,
  requireAdmin,
  validate("param", UserParam),
  validate("json", AdminAiQuotaGrantBodySchema),
  async (c) => {
    const { userId } = c.req.valid("param");
    const body = c.req.valid("json");
    if (!(await userExists(userId))) return httpError(c, 404, "NOT_FOUND", "User not found");
    await addQuotaGrant(userId, body.tokens, body.note || null, c.get("userId"));
    audit("admin.ai_quota.grant", {
      userId: c.get("userId"),
      targetUserId: userId,
      grantAmount: body.tokens,
      ip: getClientIp(c),
    });
    return c.json({ user: await adminUserUsage(userId) }, 201);
  },
);

export default app;
