import { Hono } from "hono";
import type { AdminOpsOverview, AdminOpsTestAlertResponse } from "@lumo/contracts";
import { query, queryOne } from "../db/client.js";
import { authMiddleware } from "../middleware/auth.js";
import { requireAdmin } from "../lib/admin.js";
import { sendTestAlert } from "../lib/alerts.js";
import { httpError } from "../lib/errors.js";
import { currentDay, currentPeriod, globalDailyLimit, quotaSettings } from "../lib/aiQuota.js";
import type { Variables } from "../env.js";

/**
 * Admin operations overview (mounted at /v1/admin): `GET /ops/overview`.
 * Reads the users table, `ai_requests`, the quota counters and `audit_events`.
 * Only accounts on the LUMO_ADMIN_EMAILS allow-list get in.
 */
const app = new Hono<{ Variables: Variables }>();

const HOUR = 3_600_000;
const n = (v: unknown): number => {
  const x = Number(v ?? 0);
  return Number.isFinite(x) && x > 0 ? Math.floor(x) : 0;
};

export async function buildOpsOverview(now: number = Date.now()): Promise<AdminOpsOverview> {
  const since24h = new Date(now - 24 * HOUR).toISOString();
  const since7d = new Date(now - 7 * 24 * HOUR).toISOString();
  const period = currentPeriod(new Date(now));
  const day = currentDay(now);

  const [users, ai, bySourceRows, byFeatureRows, reached, topRows, monthRow, dayRow, securityRows] = await Promise.all([
    queryOne<Record<string, number>>(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN datetime(created_at) >= datetime(:d1) THEN 1 ELSE 0 END) AS new24h,
              SUM(CASE WHEN datetime(created_at) >= datetime(:d7) THEN 1 ELSE 0 END) AS new7d,
              (SELECT COUNT(DISTINCT user_id) FROM user_identities) AS bound,
              (SELECT COUNT(DISTINCT user_id) FROM ai_requests WHERE ts >= :d1 AND outcome <> 'quota') AS aiActive
         FROM users`,
      { d1: since24h, d7: since7d },
    ),
    queryOne<Record<string, number>>(
      `SELECT COUNT(*) AS requests,
              SUM(outcome = 'ok') AS ok,
              SUM(outcome = 'error') AS errors,
              SUM(outcome = 'timeout') AS timeouts,
              SUM(outcome = 'quota') AS quota,
              SUM(input_tokens) AS inTok,
              SUM(output_tokens) AS outTok,
              SUM(charged_tokens) AS charged
         FROM ai_requests WHERE ts >= :d1`,
      { d1: since24h },
    ),
    query<{ source: string; c: number }>(
      "SELECT source, COUNT(*) AS c FROM ai_requests WHERE ts >= :d1 GROUP BY source",
      { d1: since24h },
    ),
    query<{ feature: string; c: number; e: number }>(
      `SELECT feature, COUNT(*) AS c, SUM(outcome IN ('error', 'timeout')) AS e
         FROM ai_requests WHERE ts >= :d1 GROUP BY feature ORDER BY c DESC, feature`,
      { d1: since24h },
    ),
    queryOne<{ c: number }>(
      "SELECT COUNT(*) AS c FROM ai_requests WHERE ts >= :d1 AND latency_ms IS NOT NULL AND outcome <> 'quota'",
      { d1: since24h },
    ),
    query<{ user_id: string; username: string | null; c: number; tok: number; e: number; q: number }>(
      `SELECT r.user_id, u.username AS username, COUNT(*) AS c,
              SUM(r.input_tokens + r.output_tokens) AS tok,
              SUM(r.outcome IN ('error', 'timeout')) AS e,
              SUM(r.outcome = 'quota') AS q
         FROM ai_requests r LEFT JOIN users u ON u.id = r.user_id
        WHERE r.ts >= :d1
        GROUP BY r.user_id
        ORDER BY tok DESC, c DESC
        LIMIT 10`,
      { d1: since24h },
    ),
    queryOne<{ tokens: number }>("SELECT tokens FROM ai_usage_global WHERE period = :p", { p: period }),
    queryOne<{ tokens: number }>("SELECT tokens FROM ai_usage_global_daily WHERE day = :d", { d: day }),
    query<{ event: string; c: number }>(
      `SELECT event, COUNT(*) AS c FROM audit_events
        WHERE ts >= :d1 AND event IN ('auth.signin.fail', 'auth.signin.locked', 'auth.register',
          'auth.github.register', 'auth.register.ip_limited', 'auth.github.register_ip_limited', 'account.deleted')
        GROUP BY event`,
      { d1: since24h },
    ),
  ]);

  // p95 latency without loading every row: one ordered lookup at the 95th rank.
  let p95: number | null = null;
  const reachedCount = n(reached?.c);
  if (reachedCount > 0) {
    const row = await queryOne<{ latency_ms: number }>(
      `SELECT latency_ms FROM ai_requests
        WHERE ts >= :d1 AND latency_ms IS NOT NULL AND outcome <> 'quota'
        ORDER BY latency_ms LIMIT 1 OFFSET :off`,
      { d1: since24h, off: Math.min(reachedCount - 1, Math.ceil(0.95 * reachedCount) - 1) },
    );
    p95 = row ? n(row.latency_ms) : null;
  }

  const sec = new Map(securityRows.map((r) => [r.event, n(r.c)]));
  const errors = n(ai?.errors);
  const timeouts = n(ai?.timeouts);
  const okCount = n(ai?.ok);
  const reachedModel = okCount + errors + timeouts;
  const bySource = { system: 0, own: 0 };
  for (const r of bySourceRows) if (r.source === "system" || r.source === "own") bySource[r.source] = n(r.c);

  return {
    generatedAt: new Date(now).toISOString(),
    users: {
      total: n(users?.total),
      new24h: n(users?.new24h),
      new7d: n(users?.new7d),
      bound: n(users?.bound),
      aiActive24h: n(users?.aiActive),
    },
    ai24h: {
      requests: n(ai?.requests),
      ok: okCount,
      errors,
      timeouts,
      quotaRefused: n(ai?.quota),
      errorRate: reachedModel > 0 ? Math.round(((errors + timeouts) / reachedModel) * 10_000) / 10_000 : 0,
      inputTokens: n(ai?.inTok),
      outputTokens: n(ai?.outTok),
      chargedTokens: n(ai?.charged),
      p95LatencyMs: p95,
      bySource,
      byFeature: byFeatureRows.map((r) => ({ feature: r.feature, requests: n(r.c), errors: n(r.e) })),
    },
    quota: {
      period,
      monthUsed: n(monthRow?.tokens),
      monthLimit: quotaSettings().global,
      day,
      dayUsed: n(dayRow?.tokens),
      dayLimit: globalDailyLimit(),
    },
    topAiUsers24h: topRows.map((r) => ({
      userId: r.user_id,
      username: r.username,
      requests: n(r.c),
      tokens: n(r.tok),
      errors: n(r.e),
      quotaRefused: n(r.q),
    })),
    security24h: {
      signinFailed: sec.get("auth.signin.fail") ?? 0,
      signinLocked: sec.get("auth.signin.locked") ?? 0,
      registrations: (sec.get("auth.register") ?? 0) + (sec.get("auth.github.register") ?? 0),
      signupIpLimited: (sec.get("auth.register.ip_limited") ?? 0) + (sec.get("auth.github.register_ip_limited") ?? 0),
      accountsDeleted: sec.get("account.deleted") ?? 0,
    },
  };
}

app.get("/ops/overview", authMiddleware, requireAdmin, async (c) => c.json(await buildOpsOverview()));

// POST /ops/test-alert — email one test alert to the alert recipients, so an
// admin can see that alerts arrive. At most once a minute.
app.post("/ops/test-alert", authMiddleware, requireAdmin, async (c) => {
  const result = await sendTestAlert(c.get("userId"));
  if (!result.ok) {
    c.header("Retry-After", String(result.retryAfterSec));
    return httpError(c, 429, "TEST_ALERT_LIMITED", `A test alert was just sent. Try again in ${result.retryAfterSec} seconds.`);
  }
  const body: AdminOpsTestAlertResponse = { recipients: result.recipients, sent: result.sent };
  return c.json(body);
});

export default app;
