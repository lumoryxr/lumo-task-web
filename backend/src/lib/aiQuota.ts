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
import type { AiQuota, AiQuotaScope, AiSource } from "@lumo/contracts";

// ── Configuration ────────────────────────────────────────────────────────────

const DEFAULT_VERIFIED_TOKENS = 500_000;
const DEFAULT_UNVERIFIED_TOKENS = 50_000;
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
  constructor(scope: AiQuotaScope) {
    super(scope === "user" ? "Monthly AI quota used up" : "Site-wide AI quota used up");
    this.name = "QuotaExceededError";
    this.scope = scope;
  }
}

// ── Limits ───────────────────────────────────────────────────────────────────

async function isVerified(userId: string): Promise<boolean> {
  const row = await queryOne<{ n: number }>(
    "SELECT COUNT(*) AS n FROM user_identities WHERE user_id = :uid",
    { uid: userId },
  );
  return Number(row?.n ?? 0) > 0;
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
  if (user?.plan === "pro") return { limit: null, verified };
  let base: number | null;
  if (override) {
    base = override.monthly_tokens == null ? null : Number(override.monthly_tokens);
  } else {
    const s = quotaSettings();
    base = verified ? s.verified : s.unverified;
  }
  if (base == null) return { limit: null, verified };
  return { limit: Math.max(0, base + Number(grants?.total ?? 0)), verified };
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
  | { source: "system"; userId: string; config: LLMConfig; limit: number | null; period: string }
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
  const { limit } = await resolveUserLimit(userId, period);
  return { source: "system", userId, config, limit, period };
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
  };
}

/** For tests and the admin view: every account's usage in a period. */
export async function listUsage(period: string = currentPeriod()) {
  return query<{ user_id: string; system_tokens: number; own_tokens: number; requests: number }>(
    "SELECT user_id, system_tokens, own_tokens, requests FROM ai_usage_monthly WHERE period = :p ORDER BY system_tokens DESC",
    { p: period },
  );
}
