/**
 * Lumo public AI quota (公共 AI 额度).
 *
 * Every account may use the site's own model (the "system" model, configured
 * on the server with LUMO_AI_KEY / LUMO_AI_BASE_URL / LUMO_AI_MODEL) up to a
 * monthly token limit. An account that saves its own key uses that instead,
 * with no limit; its usage is only recorded so it can be shown.
 *
 * Limits are HARD caps. Before each system-model call we reserve the call's
 * worst case (input estimate + max output) in ONE write transaction that also
 * checks the account's monthly limit and the site-wide monthly cap, counting
 * usage already settled plus every reservation still in flight. A call that
 * would not fit is never made. After the call the reservation is replaced by
 * what the provider reports, never more than was reserved. So parallel
 * requests cannot push an account, or the site, past its limit.
 *
 * Periods are UTC calendar months ("YYYY-MM").
 */
import { randomUUID } from "node:crypto";
import { db, query, queryOne, execute } from "../db/client.js";
import { decryptSecret } from "./crypto.js";
import { log } from "./logger.js";
import {
  callLLMWithTools,
  LLMTimeoutError,
  MAX_OUTPUT_TOKENS,
  type LLMCallOptions,
  type LLMConfig,
  type LLMResult,
  type ToolDefinition,
} from "./ai-client.js";
import type {
  AdminAiUsageResponse,
  AdminAiUserUsage,
  AiQuota,
  AiQuotaScope,
  AiSource,
} from "@lumo/contracts";
import { isAdminUser } from "./admin.js";
import { holdsFreeQuota, settlePendingClaims } from "./quotaClaims.js";

// ── Configuration ────────────────────────────────────────────────────────────

const DEFAULT_VERIFIED_TOKENS = 500_000;
/**
 * Accounts with no email or GitHub holding the free tier get no system-model
 * tokens by default: a new username + password costs nothing to make, so any
 * allowance here could be farmed by scripting sign-ups.
 */
const DEFAULT_UNVERIFIED_TOKENS = 0;
const DEFAULT_GLOBAL_TOKENS = 20_000_000;
/** Stands in for "no limit" inside SQL comparisons. */
const UNLIMITED = 1_000_000_000_000_000;
/** Reservations older than this are treated as abandoned (a crashed request). */
const RESERVATION_TTL_MS = 10 * 60_000;
/** Fixed allowance on top of the input estimate (role markers, framing). */
const RESERVATION_OVERHEAD = 64;

function envTokens(name: string, fallback: number): number {
  const raw = (process.env[name] ?? "").trim();
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

export function quotaSettings() {
  return {
    verified: envTokens("LUMO_AI_FREE_MONTHLY_TOKENS", DEFAULT_VERIFIED_TOKENS),
    unverified: envTokens("LUMO_AI_UNVERIFIED_MONTHLY_TOKENS", DEFAULT_UNVERIFIED_TOKENS),
    global: envTokens("LUMO_AI_GLOBAL_MONTHLY_TOKENS", DEFAULT_GLOBAL_TOKENS),
  };
}

/**
 * The site's own model, or null when LUMO_AI_KEY is unset. The key never
 * leaves the server: it is not stored in the database, returned by any route,
 * or written to logs.
 */
export function systemAiConfig(): LLMConfig | null {
  const apiKey = (process.env.LUMO_AI_KEY ?? "").trim();
  if (!apiKey) return null;
  const baseUrl = (process.env.LUMO_AI_BASE_URL ?? "").trim() || null;
  const rawProvider = (process.env.LUMO_AI_PROVIDER ?? "").trim().toLowerCase();
  const provider: LLMConfig["provider"] =
    rawProvider === "claude" || rawProvider === "anthropic"
      ? "claude"
      : rawProvider === "openai" || rawProvider === "custom" || rawProvider === "deepseek"
        ? (baseUrl ? "custom" : (rawProvider as LLMConfig["provider"]))
        : baseUrl ? "custom" : "claude";
  const model = (process.env.LUMO_AI_MODEL ?? "").trim()
    || (provider === "claude" ? "claude-haiku-4-5-20251001" : null);
  return { provider, apiKey, baseUrl: provider === "claude" ? null : baseUrl, model };
}

// ── Periods ──────────────────────────────────────────────────────────────────

export function currentPeriod(now: Date = new Date()): string {
  return now.toISOString().slice(0, 7);
}

/** First instant of the month after `period`, as an ISO string (UTC). */
export function periodResetsAt(period: string): string {
  const [y, m] = period.split("-").map(Number);
  return new Date(Date.UTC(y, m, 1)).toISOString();
}

// ── Errors ───────────────────────────────────────────────────────────────────

export class QuotaExceededError extends Error {
  readonly scope: AiQuotaScope;
  /**
   * True when the account has no free tier at all because it has nothing bound
   * yet (limit 0, unverified): binding an email or GitHub is the way in.
   */
  readonly needsBinding: boolean;
  constructor(scope: AiQuotaScope, opts: { needsBinding?: boolean } = {}) {
    super(
      opts.needsBinding
        ? "No free AI quota until an email or GitHub is bound"
        : scope === "user" ? "Monthly AI quota used up" : "Site-wide AI quota used up",
    );
    this.name = "QuotaExceededError";
    this.scope = scope;
    this.needsBinding = opts.needsBinding === true;
  }
}

// ── Limits ───────────────────────────────────────────────────────────────────

/**
 * "Verified" for the quota: the account holds the free tier through an email or
 * GitHub identity it has now, and was the FIRST account that identity was bound
 * to (see lib/quotaClaims). Rebinding an identity to a new account, or deleting
 * an account and registering again, does not unlock the free tier a second time.
 */
async function isVerified(userId: string): Promise<boolean> {
  return holdsFreeQuota(userId);
}

/**
 * The account's monthly system-model limit in tokens, or null for unlimited.
 *   pro plan → unlimited
 *   admin override row → replaces the base (NULL = unlimited)
 *   otherwise verified / unverified default
 *   plus any one-month grants for this period.
 */
export async function resolveUserLimit(
  userId: string,
  period: string = currentPeriod(),
): Promise<{ limit: number | null; verified: boolean }> {
  const [user, override, grants, verified] = await Promise.all([
    queryOne<{ plan: string | null }>("SELECT plan FROM users WHERE id = :uid", { uid: userId }),
    queryOne<{ monthly_tokens: number | null }>(
      "SELECT monthly_tokens FROM ai_quota_overrides WHERE user_id = :uid",
      { uid: userId },
    ),
    queryOne<{ total: number | null }>(
      "SELECT SUM(tokens) AS total FROM ai_quota_grants WHERE user_id = :uid AND period = :p",
      { uid: userId, p: period },
    ),
    isVerified(userId),
  ]);
  return {
    limit: computeLimit({
      plan: user?.plan ?? null,
      override: override ? (override.monthly_tokens == null ? null : Number(override.monthly_tokens)) : undefined,
      granted: Number(grants?.total ?? 0),
      verified,
    }),
    verified,
  };
}

/**
 * The limit rule in one place: pro → unlimited; an override (undefined = none,
 * null = unlimited) replaces the default; grants add on top of a finite base.
 */
function computeLimit(a: {
  plan: string | null;
  override: number | null | undefined;
  granted: number;
  verified: boolean;
}): number | null {
  if (a.plan === "pro") return null;
  let base: number | null;
  if (a.override !== undefined) base = a.override;
  else {
    const s = quotaSettings();
    base = a.verified ? s.verified : s.unverified;
  }
  if (base == null) return null;
  return Math.max(0, base + a.granted);
}

// ── Reservations ─────────────────────────────────────────────────────────────

/** Worst-case tokens for one call: input estimate (≈3 bytes/token) + max output. */
export function estimateReservation(messages: unknown[], tools: ToolDefinition[] = []): number {
  const bytes = Buffer.byteLength(JSON.stringify(messages ?? []), "utf8")
    + (tools.length ? Buffer.byteLength(JSON.stringify(tools), "utf8") : 0);
  return Math.ceil(bytes / 3) + MAX_OUTPUT_TOKENS + RESERVATION_OVERHEAD;
}

export interface Reservation {
  id: string;
  userId: string;
  period: string;
  tokens: number;
}

const RESERVE_SQL = `
  INSERT INTO ai_reservations (id, user_id, period, tokens, created_ms)
  SELECT :id, :uid, :period, :tokens, :now
   WHERE COALESCE((SELECT system_tokens FROM ai_usage_monthly WHERE user_id = :uid AND period = :period), 0)
       + COALESCE((SELECT SUM(tokens) FROM ai_reservations WHERE user_id = :uid AND period = :period AND created_ms > :cutoff), 0)
       + :tokens <= :userLimit
     AND COALESCE((SELECT tokens FROM ai_usage_global WHERE period = :period), 0)
       + COALESCE((SELECT SUM(tokens) FROM ai_reservations WHERE period = :period AND created_ms > :cutoff), 0)
       + :tokens <= :globalLimit`;

/**
 * Hold `tokens` of the account's and the site's monthly quota, or throw
 * QuotaExceededError naming which limit is in the way. The check and the hold
 * are one statement inside a write transaction (BEGIN IMMEDIATE), so two
 * requests can never both pass on the same remaining quota.
 */
export async function reserveTokens(
  userId: string,
  tokens: number,
  userLimit: number | null,
  period: string = currentPeriod(),
): Promise<Reservation> {
  const id = `air_${randomUUID()}`;
  const now = Date.now();
  const globalLimit = quotaSettings().global;
  const args = {
    id,
    uid: userId,
    period,
    tokens,
    now,
    cutoff: now - RESERVATION_TTL_MS,
    userLimit: userLimit ?? UNLIMITED,
    globalLimit,
  };
  let inserted = 0;
  for (let attempt = 0; ; attempt++) {
    try {
      const [r] = await db.batch([{ sql: RESERVE_SQL, args }], "write");
      inserted = r.rowsAffected;
      break;
    } catch (err: any) {
      // A concurrent writer held the lock past the busy timeout; try once more.
      if (attempt === 0 && /SQLITE_BUSY|database is locked/i.test(String(err?.message ?? err))) continue;
      throw err;
    }
  }
  if (inserted === 1) return { id, userId, period, tokens };

  // Work out which limit refused it, for the message the user sees.
  const status = await usageSnapshot(userId, period, now - RESERVATION_TTL_MS);
  if (status.userUsed + status.userHeld + tokens > (userLimit ?? UNLIMITED)) {
    throw new QuotaExceededError("user");
  }
  throw new QuotaExceededError("global");
}

async function usageSnapshot(userId: string, period: string, cutoff: number) {
  const row = await queryOne<{ u: number | null; uh: number | null; g: number | null; gh: number | null }>(
    `SELECT
       (SELECT system_tokens FROM ai_usage_monthly WHERE user_id = :uid AND period = :period) AS u,
       (SELECT SUM(tokens) FROM ai_reservations WHERE user_id = :uid AND period = :period AND created_ms > :cutoff) AS uh,
       (SELECT tokens FROM ai_usage_global WHERE period = :period) AS g,
       (SELECT SUM(tokens) FROM ai_reservations WHERE period = :period AND created_ms > :cutoff) AS gh`,
    { uid: userId, period, cutoff },
  );
  return {
    userUsed: Number(row?.u ?? 0),
    userHeld: Number(row?.uh ?? 0),
    globalUsed: Number(row?.g ?? 0),
    globalHeld: Number(row?.gh ?? 0),
  };
}

/**
 * Release a reservation and record what the call really cost (capped at what
 * was reserved, so usage can never run past a limit), in one transaction.
 */
export async function settleReservation(res: Reservation, charged: number): Promise<void> {
  const amount = Math.max(0, Math.min(Math.floor(charged), res.tokens));
  const counted = amount > 0 ? 1 : 0;
  const now = new Date().toISOString();
  await db.batch([
    { sql: "DELETE FROM ai_reservations WHERE id = :id", args: { id: res.id } },
    {
      sql: `INSERT INTO ai_usage_monthly (user_id, period, system_tokens, own_tokens, requests, updated_at)
            VALUES (:uid, :period, :amount, 0, :counted, :now)
            ON CONFLICT(user_id, period) DO UPDATE SET
              system_tokens = system_tokens + :amount,
              requests = requests + :counted,
              updated_at = :now`,
      args: { uid: res.userId, period: res.period, amount, counted, now },
    },
    {
      sql: `INSERT INTO ai_usage_global (period, tokens, requests) VALUES (:period, :amount, :counted)
            ON CONFLICT(period) DO UPDATE SET tokens = tokens + :amount, requests = requests + :counted`,
      args: { period: res.period, amount, counted },
    },
  ], "write");
}

/** Record tokens used on the account's own key (shown, never limited). */
export async function recordOwnUsage(userId: string, tokens: number): Promise<void> {
  const amount = Math.max(0, Math.floor(tokens));
  const now = new Date().toISOString();
  await execute(
    `INSERT INTO ai_usage_monthly (user_id, period, system_tokens, own_tokens, requests, updated_at)
     VALUES (:uid, :period, 0, :amount, 1, :now)
     ON CONFLICT(user_id, period) DO UPDATE SET
       own_tokens = own_tokens + :amount,
       requests = requests + 1,
       updated_at = :now`,
    { uid: userId, period: currentPeriod(), amount, now },
  );
}

// ── Choosing the model ───────────────────────────────────────────────────────

export const KEY_PROVIDERS = ["openai", "deepseek", "claude", "custom"] as const;
type KeyProvider = (typeof KEY_PROVIDERS)[number];

export type AiSession =
  | { source: "system"; userId: string; config: LLMConfig; limit: number | null; verified: boolean; period: string }
  | { source: "own"; userId: string; config: LLMConfig; provider: KeyProvider };

/**
 * Which model this account's AI requests use:
 *   • "lumo" chosen in settings → the system model
 *   • a key provider chosen and its key saved → that key ("own")
 *   • otherwise → the system model (so accounts that never set a key keep working)
 * Returns null when nothing is available (no own key, no system model).
 * An own-key failure never falls back to the system model.
 */
export async function resolveAiSession(userId: string): Promise<AiSession | null> {
  const settings = await queryOne<{ ai_provider: string | null; ai_configs: string | null }>(
    "SELECT ai_provider, ai_configs FROM settings WHERE user_id = :uid",
    { uid: userId },
  );
  const active = settings?.ai_provider ?? "lumo";
  if (active !== "lumo" && (KEY_PROVIDERS as readonly string[]).includes(active)) {
    let configs: Record<string, any> = {};
    try { configs = JSON.parse(settings?.ai_configs ?? "{}") ?? {}; } catch {}
    const cfg = configs[active] ?? {};
    const apiKey = decryptSecret(cfg.key).trim();
    if (apiKey) {
      return {
        source: "own",
        userId,
        provider: active as KeyProvider,
        config: { provider: active as KeyProvider, apiKey, baseUrl: cfg.baseUrl ?? null, model: cfg.model ?? null },
      };
    }
  }
  const config = systemAiConfig();
  if (!config) return null;
  const period = currentPeriod();
  const { limit, verified } = await resolveUserLimit(userId, period);
  return { source: "system", userId, config, limit, verified, period };
}

// ── Metered model call ───────────────────────────────────────────────────────

type ModelCaller = (
  config: LLMConfig,
  messages: unknown[],
  tools: ToolDefinition[],
  opts?: LLMCallOptions,
) => Promise<LLMResult>;

let modelCaller: ModelCaller = callLLMWithTools;

/** Tests only: replace the network call to the model. Pass null to restore. */
export function __setModelCallerForTests(fn: ModelCaller | null): void {
  modelCaller = fn ?? callLLMWithTools;
}

/**
 * Call the model for this session. On the system model, the call's worst case
 * is reserved first (QuotaExceededError when it does not fit — the model is
 * then never called) and settled with the provider's reported usage after.
 * A timed-out call keeps its whole reservation, since the provider may still
 * have billed it; any other failure releases it.
 */
export async function callModel(
  session: AiSession,
  messages: unknown[],
  tools: ToolDefinition[] = [],
  opts: LLMCallOptions = {},
): Promise<LLMResult> {
  if (session.source === "own") {
    const result = await modelCaller(session.config, messages, tools, opts);
    const used = result.usage ? result.usage.input + result.usage.output : 0;
    recordOwnUsage(session.userId, used).catch((err) =>
      log("warn", { route: "ai.quota", stage: "own-usage", msg: err?.message ?? String(err) }),
    );
    return result;
  }

  if (session.limit === 0 && !session.verified) {
    throw new QuotaExceededError("user", { needsBinding: true });
  }
  const reserved = estimateReservation(messages, tools);
  const res = await reserveTokens(session.userId, reserved, session.limit, session.period);
  let charged = 0;
  try {
    const result = await modelCaller(session.config, messages, tools, opts);
    const actual = result.usage ? result.usage.input + result.usage.output : reserved;
    if (actual > reserved) {
      log("warn", { route: "ai.quota", stage: "settle", msg: "usage above reservation", reserved, actual });
    }
    charged = Math.min(actual, reserved);
    return result;
  } catch (err) {
    charged = err instanceof LLMTimeoutError ? reserved : 0;
    throw err;
  } finally {
    await settleReservation(res, charged).catch((err) =>
      log("error", { route: "ai.quota", stage: "settle", msg: err?.message ?? String(err) }),
    );
  }
}

// ── Status ───────────────────────────────────────────────────────────────────

/** The account's AI source and quota for this month, as shown in Settings. */
export async function getQuotaStatus(userId: string): Promise<AiQuota> {
  const period = currentPeriod();
  const now = Date.now();
  const [settings, { limit, verified }, usage, snap] = await Promise.all([
    queryOne<{ ai_provider: string | null; ai_configs: string | null }>(
      "SELECT ai_provider, ai_configs FROM settings WHERE user_id = :uid",
      { uid: userId },
    ),
    resolveUserLimit(userId, period),
    queryOne<{ system_tokens: number; own_tokens: number }>(
      "SELECT system_tokens, own_tokens FROM ai_usage_monthly WHERE user_id = :uid AND period = :p",
      { uid: userId, p: period },
    ),
    usageSnapshot(userId, period, now - RESERVATION_TTL_MS),
  ]);
  const isAdmin = await isAdminUser(userId);

  const systemAvailable = systemAiConfig() !== null;
  let source: AiSource = systemAvailable ? "system" : "none";
  const active = settings?.ai_provider ?? "lumo";
  if (active !== "lumo" && (KEY_PROVIDERS as readonly string[]).includes(active)) {
    let configs: Record<string, any> = {};
    try { configs = JSON.parse(settings?.ai_configs ?? "{}") ?? {}; } catch {}
    if (decryptSecret(configs[active]?.key).trim()) source = "own";
  }

  const used = Number(usage?.system_tokens ?? 0);
  const remaining = limit == null ? null : Math.max(0, limit - used);
  const globalCap = quotaSettings().global;
  let exhausted: AiQuotaScope | null = null;
  if (source === "system") {
    // "Used up" = not even a minimal call fits any more.
    const minimal = MAX_OUTPUT_TOKENS + RESERVATION_OVERHEAD;
    if (limit != null && used + snap.userHeld + minimal > limit) exhausted = "user";
    else if (snap.globalUsed + snap.globalHeld + minimal > globalCap) exhausted = "global";
  }

  return {
    source,
    system_available: systemAvailable,
    period,
    used,
    limit,
    remaining,
    resets_at: periodResetsAt(period),
    verified,
    own_used: Number(usage?.own_tokens ?? 0),
    exhausted,
    ...(isAdmin ? { is_admin: true } : {}),
  };
}

// ── Admin view ───────────────────────────────────────────────────────────────

interface AdminUsageRow {
  user_id: string;
  username: string | null;
  email: string | null;
  plan: string | null;
  used: number;
  own_used: number;
  requests: number;
  has_override: number;
  override_tokens: number | null;
  override_note: string | null;
  override_updated_at: string | null;
  granted: number;
  verified: number;
}

const ADMIN_USAGE_SELECT = `
  SELECT u.id AS user_id, u.username, u.email, u.plan,
         COALESCE(m.system_tokens, 0) AS used,
         COALESCE(m.own_tokens, 0)    AS own_used,
         COALESCE(m.requests, 0)      AS requests,
         CASE WHEN o.user_id IS NULL THEN 0 ELSE 1 END AS has_override,
         o.monthly_tokens AS override_tokens,
         o.note           AS override_note,
         o.updated_at     AS override_updated_at,
         (SELECT COALESCE(SUM(g.tokens), 0) FROM ai_quota_grants g
           WHERE g.user_id = u.id AND g.period = :p) AS granted,
         EXISTS (SELECT 1 FROM user_identities i WHERE i.user_id = u.id AND i.quota_eligible = 1) AS verified
    FROM users u
    LEFT JOIN ai_usage_monthly m ON m.user_id = u.id AND m.period = :p
    LEFT JOIN ai_quota_overrides o ON o.user_id = u.id`;

function toAdminUsage(r: AdminUsageRow): AdminAiUserUsage {
  const hasOverride = Number(r.has_override) === 1;
  const overrideTokens = r.override_tokens == null ? null : Number(r.override_tokens);
  const verified = Number(r.verified) === 1;
  const granted = Number(r.granted ?? 0);
  return {
    user_id: r.user_id,
    username: r.username ?? null,
    email: r.email ?? null,
    plan: r.plan ?? null,
    verified,
    used: Number(r.used ?? 0),
    own_used: Number(r.own_used ?? 0),
    requests: Number(r.requests ?? 0),
    limit: computeLimit({
      plan: r.plan ?? null,
      override: hasOverride ? overrideTokens : undefined,
      granted,
      verified,
    }),
    override: hasOverride
      ? { monthly_tokens: overrideTokens, note: r.override_note ?? null, updated_at: r.override_updated_at ?? "" }
      : null,
    granted,
  };
}

/** One account's usage and limit for a period, or null if there is no such account. */
export async function adminUserUsage(
  userId: string,
  period: string = currentPeriod(),
): Promise<AdminAiUserUsage | null> {
  await settlePendingClaims(userId);
  const row = await queryOne<AdminUsageRow>(`${ADMIN_USAGE_SELECT} WHERE u.id = :uid`, { p: period, uid: userId });
  return row ? toAdminUsage(row) : null;
}

const ADMIN_LIST_LIMIT = 200;

/**
 * Site-wide usage for a period plus the accounts worth looking at: those that
 * used the shared model, have their own limit or got a grant — or, with `q`,
 * those whose username or email contains it.
 */
export async function adminUsageReport(
  period: string = currentPeriod(),
  q?: string,
): Promise<AdminAiUsageResponse> {
  await settlePendingClaims();
  let where: string;
  const params: Record<string, string> = { p: period };
  if (q) {
    params.q = `%${q.toLowerCase().replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
    where = `WHERE LOWER(COALESCE(u.username, '')) LIKE :q ESCAPE '\\'
                OR LOWER(COALESCE(u.email, '')) LIKE :q ESCAPE '\\'`;
  } else {
    where = `WHERE m.user_id IS NOT NULL OR o.user_id IS NOT NULL
                OR EXISTS (SELECT 1 FROM ai_quota_grants g2 WHERE g2.user_id = u.id AND g2.period = :p)`;
  }
  const [rows, global] = await Promise.all([
    query<AdminUsageRow>(
      `${ADMIN_USAGE_SELECT} ${where} ORDER BY used DESC, u.username LIMIT ${ADMIN_LIST_LIMIT}`,
      params,
    ),
    queryOne<{ tokens: number; requests: number }>(
      "SELECT tokens, requests FROM ai_usage_global WHERE period = :p",
      { p: period },
    ),
  ]);
  const s = quotaSettings();
  return {
    period,
    resets_at: periodResetsAt(period),
    system_available: systemAiConfig() !== null,
    defaults: { verified: s.verified, unverified: s.unverified, global: s.global },
    global: {
      used: Number(global?.tokens ?? 0),
      requests: Number(global?.requests ?? 0),
      limit: s.global,
    },
    users: rows.map(toAdminUsage),
  };
}

/** Replace an account's default monthly limit (`null` = unlimited). */
export async function setQuotaOverride(
  userId: string,
  monthlyTokens: number | null,
  note: string | null,
  adminId: string,
): Promise<void> {
  await execute(
    `INSERT INTO ai_quota_overrides (user_id, monthly_tokens, note, updated_by, updated_at)
     VALUES (:uid, :tokens, :note, :admin, :now)
     ON CONFLICT(user_id) DO UPDATE SET
       monthly_tokens = excluded.monthly_tokens, note = excluded.note,
       updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    { uid: userId, tokens: monthlyTokens, note, admin: adminId, now: new Date().toISOString() },
  );
  log("info", { route: "admin.ai-quota", msg: "override set", userId, monthlyTokens, adminId });
}

/** Put an account back on the default limit. */
export async function clearQuotaOverride(userId: string, adminId: string): Promise<void> {
  await execute("DELETE FROM ai_quota_overrides WHERE user_id = :uid", { uid: userId });
  log("info", { route: "admin.ai-quota", msg: "override cleared", userId, adminId });
}

/** Extra tokens for one account for the current month only. */
export async function addQuotaGrant(
  userId: string,
  tokens: number,
  note: string | null,
  adminId: string,
  period: string = currentPeriod(),
): Promise<void> {
  await execute(
    `INSERT INTO ai_quota_grants (id, user_id, period, tokens, note, created_by, created_at)
     VALUES (:id, :uid, :p, :tokens, :note, :admin, :now)`,
    { id: randomUUID(), uid: userId, p: period, tokens, note, admin: adminId, now: new Date().toISOString() },
  );
  log("info", { route: "admin.ai-quota", msg: "grant added", userId, tokens, period, adminId });
}
