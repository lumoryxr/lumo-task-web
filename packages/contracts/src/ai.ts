import { z } from "zod";
import { LocalizedStringSchema } from "./primitives.js";

/**
 * AI endpoint contracts — request/response schemas for the `/v1/ai/*` protocol.
 *
 * Contract-First: these are the single source of truth. Backend routes validate
 * with these schemas; frontend types are inferred from them.
 *
 * SECURITY (CLAUDE.md, non-negotiable): the AI surface is a *read-and-suggest*
 * surface. High-risk operations (delete account, change password) are never
 * exposed as AI tools, and the pet/AI tools reach data through the REST API
 * rather than the database directly. Nothing in these shapes carries a
 * credential — provider keys live only in settings and never cross this wire.
 */

// ── Shared AI quota (GET /v1/ai/quota, settings.ai_quota) ─────────────────────

/**
 * Which model a user's AI requests run on:
 *   • `system` — the deployment's shared model (LUMO_AI_KEY), metered against the
 *     user's monthly token quota and a site-wide monthly cap (both hard caps);
 *   • `own`    — the user's own provider key; never touches the shared quota;
 *   • `none`   — no shared model is configured and the user has no key, so AI
 *     features fall back to the built-in heuristics.
 */
export const AiSourceSchema = z.enum(["system", "own", "none"]);

/**
 * Which cap stopped a shared-model request: the account's monthly quota
 * ("user"), the site-wide monthly cap ("global"), or the daily share of either
 * ("user_day", "global_day"; both reset at 00:00 UTC).
 */
export const AiQuotaScopeSchema = z.enum(["user", "global", "user_day", "global_day"]);

export const AiQuotaSchema = z.object({
  source: AiSourceSchema,
  /** Whether the deployment has a shared model configured at all. */
  system_available: z.boolean(),
  /** Calendar month the numbers below cover, `YYYY-MM` (UTC). */
  period: z.string(),
  /** Shared-model tokens (input + output) used this month. */
  used: z.number().int().nonnegative(),
  /** Monthly shared-model token limit; `null` = unlimited. Includes this month's extra grants. */
  limit: z.number().int().nonnegative().nullable(),
  /** Tokens still available this month (limit − used − in-flight); `null` when unlimited. */
  remaining: z.number().int().nonnegative().nullable(),
  /** When `used` resets: the first instant of next month, ISO 8601 UTC. */
  resets_at: z.string(),
  /** Whether the account gets the verified (larger) free tier: it has a verified email or linked GitHub, and was the first account that email or GitHub was bound to. */
  verified: z.boolean(),
  /** Tokens spent through the user's own key this month (informational, not limited). */
  own_used: z.number().int().nonnegative(),
  /** Shared-model tokens used today (UTC day). */
  day_used: z.number().int().nonnegative().optional(),
  /** Today's share of the monthly limit; `null` = no daily cap (unlimited account). Resets 00:00 UTC. */
  day_limit: z.number().int().nonnegative().nullable().optional(),
  /** Set when shared-model requests are currently refused because a cap is used up. */
  exhausted: AiQuotaScopeSchema.nullable(),
  /** True when the caller may see and change everyone's AI usage (`LUMO_ADMIN_EMAILS`). */
  is_admin: z.boolean().optional(),
});

// ── POST /v1/ai/breakdown ─────────────────────────────────────────────────────

export const BreakdownRequestSchema = z.object({
  taskId: z.string().min(1),
  locale: z.enum(["en", "zh"]).optional(),
});

export const BreakdownResponseSchema = z.object({
  subtasks: z.array(z.string()),
  cloudLimitReached: z.boolean(),
  /** Present when the shared AI quota stopped this request (user or site-wide cap). */
  quotaExhausted: AiQuotaScopeSchema.optional(),
});

// ── POST /v1/ai/classify ──────────────────────────────────────────────────────
// Takes no input: the server classifies the caller's own unclassified tasks, so
// the body is strictly empty — a stray field is a client bug and is rejected.

export const ClassifyRequestSchema = z.object({}).strict();

export const ClassifySuggestionSchema = z.object({
  task_id: z.string(),
  quadrant: z.string(),
  confidence: z.number(),
  reason: z.string().optional(),
});

export const ClassifyResponseSchema = z.object({
  suggestions: z.array(ClassifySuggestionSchema),
  /** Present only when the shared cloud key hit its monthly free-tier ceiling. */
  cloudLimitReached: z.boolean().optional(),
  /** Present when the shared AI quota stopped this request (user or site-wide cap). */
  quotaExhausted: AiQuotaScopeSchema.optional(),
});

// ── POST /v1/ai/recommend ─────────────────────────────────────────────────────
// Also input-free: recommends the single next task from the caller's own Q1.

export const RecommendRequestSchema = z.object({}).strict();

export const RecommendedTaskSchema = z.object({
  id: z.string(),
  title: LocalizedStringSchema,
  quadrant: z.string(),
  /** Model/heuristic confidence in the pick, 0–1. */
  conviction: z.number(),
  reason: LocalizedStringSchema.optional(),
  next_step: LocalizedStringSchema.optional(),
});

export const RecommendResponseSchema = z.object({
  /** `null` when the caller has no eligible (Q1, incomplete) task. */
  task: RecommendedTaskSchema.nullable(),
  /** Present when the shared AI quota stopped the model call (the SQL sort answered). */
  quotaExhausted: AiQuotaScopeSchema.optional(),
});

// ── POST /v1/ai/parse ─────────────────────────────────────────────────────────

export const ParseRequestSchema = z.object({
  text: z.string().min(1).max(500),
  locale: z.enum(["en", "zh"]).optional(),
});

/**
 * Natural-language → structured task. On any LLM failure the route degrades to
 * echoing the raw text with `confidence: 0` rather than erroring, so the
 * quick-add box always produces something the user can edit.
 */
export const ParseResponseSchema = z.object({
  title: z.string(),
  quadrant: z.string(),
  due: z.string().nullable(),
  duration: z.number().nullable(),
  confidence: z.number(),
  /** Present when the shared AI quota stopped the model call (the raw text is echoed). */
  quotaExhausted: AiQuotaScopeSchema.optional(),
});

// ── POST /v1/ai/chat ──────────────────────────────────────────────────────────

export const ChatMessageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().max(5000),
});

/**
 * Client-supplied situational context for the pet assistant. Every field is
 * bounded (array length + string length) so a malformed or hostile client
 * cannot inflate the prompt sent to the provider.
 */
export const ChatContextSchema = z.object({
  page: z.string().max(200).optional(),
  todayTasks: z
    .array(
      z.object({
        id: z.string(),
        title: z.string().max(500),
        quadrant: z.string().max(20),
      }),
    )
    .max(50)
    .optional(),
  q1Count: z.number().int().optional(),
  recentCompleted: z
    .array(
      z.object({
        title: z.string().max(500),
        completedAt: z.string(),
      }),
    )
    .max(20)
    .optional(),
  locale: z.enum(["en", "zh"]).optional(),
  userName: z.string().max(100).optional(),
  species: z.enum(["dog", "cat", "fox", "panda", "robot"]).optional(),
  petName: z.string().max(50).optional(),
});

export const ChatRequestSchema = z.object({
  messages: z.array(ChatMessageSchema).max(20),
  context: ChatContextSchema.optional(),
});

export const ChatResponseSchema = z.object({
  reply: z.string(),
  /** Drives the pet's animation state. */
  mood: z.string(),
  /** True when the reply came from the canned fallback, not a live model. */
  fallback: z.boolean(),
  /** Names of the AI tools invoked while producing this reply. */
  toolsUsed: z.array(z.string()),
  /** Present when the shared AI quota stopped the model call; `reply` then explains it. */
  quotaExhausted: AiQuotaScopeSchema.optional(),
});

// ── Inferred types ────────────────────────────────────────────────────────────

export type AiSource = z.infer<typeof AiSourceSchema>;
export type AiQuotaScope = z.infer<typeof AiQuotaScopeSchema>;
export type AiQuota = z.infer<typeof AiQuotaSchema>;
export type BreakdownRequest = z.infer<typeof BreakdownRequestSchema>;
export type BreakdownResponse = z.infer<typeof BreakdownResponseSchema>;
export type ClassifySuggestion = z.infer<typeof ClassifySuggestionSchema>;
export type ClassifyResponse = z.infer<typeof ClassifyResponseSchema>;
export type RecommendedTask = z.infer<typeof RecommendedTaskSchema>;
export type RecommendResponse = z.infer<typeof RecommendResponseSchema>;
export type ParseRequest = z.infer<typeof ParseRequestSchema>;
export type ParseResponse = z.infer<typeof ParseResponseSchema>;
export type ChatMessage = z.infer<typeof ChatMessageSchema>;
export type ChatContext = z.infer<typeof ChatContextSchema>;
export type ChatRequest = z.infer<typeof ChatRequestSchema>;
export type ChatResponse = z.infer<typeof ChatResponseSchema>;


// ── Admin: AI usage and per-account quota (`/v1/admin/ai-usage`, `/v1/admin/ai-quota`) ──
//
// Only for accounts on the `LUMO_ADMIN_EMAILS` allow-list. An override replaces the
// account's default monthly limit (null = unlimited); a grant adds tokens for the
// current month only. Both record who made them.

const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export const AdminAiUsageQuerySchema = z.object({
  /** Month to report, `YYYY-MM` (UTC). Defaults to the current month. */
  period: z.string().regex(PERIOD_RE).optional(),
  /** Find accounts by username or email (substring, case-insensitive), with or without usage. */
  q: z.string().trim().min(1).max(100).optional(),
});

export const AdminAiQuotaOverrideSchema = z.object({
  /** Monthly limit that replaces the default; `null` = unlimited. */
  monthly_tokens: z.number().int().nonnegative().nullable(),
  note: z.string().nullable(),
  updated_at: z.string(),
});

export const AdminAiUserUsageSchema = z.object({
  user_id: z.string(),
  username: z.string().nullable(),
  email: z.string().nullable(),
  plan: z.string().nullable(),
  verified: z.boolean(),
  /** Shared-model tokens used in the period. */
  used: z.number().int().nonnegative(),
  /** Tokens through the account's own key in the period. */
  own_used: z.number().int().nonnegative(),
  requests: z.number().int().nonnegative(),
  /** The account's limit for the period, grants included; `null` = unlimited. */
  limit: z.number().int().nonnegative().nullable(),
  override: AdminAiQuotaOverrideSchema.nullable(),
  /** Extra tokens granted for the period. */
  granted: z.number().int().nonnegative(),
});

export const AdminAiUsageResponseSchema = z.object({
  period: z.string(),
  resets_at: z.string(),
  /** Whether the deployment has a shared model configured. */
  system_available: z.boolean(),
  defaults: z.object({
    verified: z.number().int().nonnegative(),
    unverified: z.number().int().nonnegative(),
    global: z.number().int().nonnegative(),
  }),
  global: z.object({
    used: z.number().int().nonnegative(),
    requests: z.number().int().nonnegative(),
    limit: z.number().int().nonnegative(),
  }),
  /** Accounts with usage, an override or a grant in the period (or matching `q`), most used first. At most 200. */
  users: z.array(AdminAiUserUsageSchema),
});

/** PUT /v1/admin/ai-quota/:userId — set the account's own monthly limit. */
export const AdminAiQuotaPutBodySchema = z.object({
  /** Tokens per month; `null` = unlimited. */
  monthly_tokens: z.number().int().nonnegative().max(1_000_000_000_000).nullable(),
  note: z.string().trim().max(200).optional(),
});

/** POST /v1/admin/ai-quota/:userId/grants — add tokens for the current month only. */
export const AdminAiQuotaGrantBodySchema = z.object({
  tokens: z.number().int().positive().max(1_000_000_000_000),
  note: z.string().trim().max(200).optional(),
});

export const AdminAiUserUsageResponseSchema = z.object({ user: AdminAiUserUsageSchema });

export type AdminAiUsageQuery = z.infer<typeof AdminAiUsageQuerySchema>;
export type AdminAiUserUsage = z.infer<typeof AdminAiUserUsageSchema>;
export type AdminAiUsageResponse = z.infer<typeof AdminAiUsageResponseSchema>;
export type AdminAiQuotaPutBody = z.infer<typeof AdminAiQuotaPutBodySchema>;
export type AdminAiQuotaGrantBody = z.infer<typeof AdminAiQuotaGrantBodySchema>;
