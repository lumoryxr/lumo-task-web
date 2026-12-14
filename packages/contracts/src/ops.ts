import { z } from "zod";

/**
 * Admin operations overview (运营总览) — `GET /v1/admin/ops/overview`.
 * Business and abuse signals at a glance: accounts, AI calls in the last 24
 * hours, the site's AI quota today and this month, the heaviest AI users and
 * security events. Counts only; no prompt text, no email addresses.
 */
const count = z.number().int().nonnegative();

export const AdminOpsAiFeatureRowSchema = z.object({
  feature: z.string(),
  requests: count,
  errors: count,
});

export const AdminOpsTopUserSchema = z.object({
  userId: z.string(),
  username: z.string().nullable(),
  requests: count,
  /** Input + output tokens the provider reported. */
  tokens: count,
  errors: count,
  quotaRefused: count,
});

export const AdminOpsOverviewSchema = z.object({
  generatedAt: z.string(),
  users: z.object({
    total: count,
    new24h: count,
    new7d: count,
    /** Accounts with a bound email or GitHub. */
    bound: count,
    /** Accounts that made at least one AI call in the last 24 hours. */
    aiActive24h: count,
  }),
  ai24h: z.object({
    requests: count,
    ok: count,
    errors: count,
    timeouts: count,
    /** Refused by a quota before the model was called. */
    quotaRefused: count,
    /** Share of calls that reached the model and failed (errors + timeouts), 0–1. */
    errorRate: z.number().min(0).max(1),
    inputTokens: count,
    outputTokens: count,
    /** Tokens counted against the public quota (site's model only). */
    chargedTokens: count,
    /** 95th percentile latency of calls that reached the model, ms; null with none. */
    p95LatencyMs: count.nullable(),
    bySource: z.object({ system: count, own: count }),
    byFeature: z.array(AdminOpsAiFeatureRowSchema),
  }),
  quota: z.object({
    period: z.string(),
    monthUsed: count,
    monthLimit: count,
    day: z.string(),
    dayUsed: count,
    dayLimit: count,
  }),
  /** Most tokens in the last 24 hours, at most 10. */
  topAiUsers24h: z.array(AdminOpsTopUserSchema),
  security24h: z.object({
    signinFailed: count,
    signinLocked: count,
    registrations: count,
    signupIpLimited: count,
    accountsDeleted: count,
  }),
});

export type AdminOpsOverview = z.infer<typeof AdminOpsOverviewSchema>;

/**
 * `POST /v1/admin/ops/test-alert` — send one test alert email to the alert
 * recipients (LUMO_ALERT_EMAILS, else LUMO_ADMIN_EMAILS), to confirm that
 * alerts reach someone. Counts only; the addresses are not returned.
 */
export const AdminOpsTestAlertResponseSchema = z.object({
  /** How many addresses it was sent to. */
  recipients: count,
  /** How many of those the email provider accepted. */
  sent: count,
});

export type AdminOpsTestAlertResponse = z.infer<typeof AdminOpsTestAlertResponseSchema>;
