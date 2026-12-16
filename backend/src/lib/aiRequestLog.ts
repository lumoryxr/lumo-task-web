/**
 * One record per AI model call (AI 调用记录), for monitoring and abuse checks.
 *
 * `callModel` reports every call here, including the ones refused by the quota
 * before the model was reached. Each call:
 *   • becomes a row in `ai_requests` (kept LUMO_AI_REQUEST_RETENTION_DAYS,
 *     default 90; deleted with the account), written fire-and-forget;
 *   • bumps the Prometheus series `lumo_ai_requests_total{source,feature,outcome}`,
 *     `lumo_ai_tokens_total{source,direction}` and
 *     `lumo_ai_request_duration_seconds{source,feature}` (see lib/metrics.ts).
 *
 * Nothing from the prompt or the answer is stored: only who, which feature,
 * which provider/model, how many tokens, how long, and how it ended.
 * LUMO_AI_REQUEST_LOG=0 turns the table writes off (metrics stay).
 */
import { nanoid } from "nanoid";
import { Counter, Histogram } from "prom-client";
import { execute } from "../db/client.js";
import { currentCorrelation, log } from "./logger.js";
import { register } from "./metrics.js";

export const AI_FEATURES = ["chat", "classify", "recommend", "parse", "breakdown", "other"] as const;
export type AiFeature = (typeof AI_FEATURES)[number];

/** ok | error (provider/network) | timeout | quota (refused before the model). */
export type AiOutcome = "ok" | "error" | "timeout" | "quota";

export const DEFAULT_AI_REQUEST_RETENTION_DAYS = 90;

export interface AiRequestRecord {
  userId: string;
  source: "system" | "own";
  provider: string;
  model: string | null;
  feature: AiFeature;
  outcome: AiOutcome;
  inputTokens?: number;
  outputTokens?: number;
  /** Tokens counted against the quota (system model only). */
  chargedTokens?: number;
  latencyMs?: number;
  /** HTTP status from the provider, when it answered with an error. */
  httpStatus?: number | null;
  /** For outcome "quota": which limit refused it. */
  quotaScope?: string | null;
}

const aiRequestsTotal = new Counter({
  name: "lumo_ai_requests_total",
  help: "AI model calls, by model source (system/own), feature and outcome (ok/error/timeout/quota).",
  labelNames: ["source", "feature", "outcome"] as const,
  registers: [register],
});

const aiTokensTotal = new Counter({
  name: "lumo_ai_tokens_total",
  help: "Tokens reported by the AI provider, by model source and direction (input/output).",
  labelNames: ["source", "direction"] as const,
  registers: [register],
});

const aiDuration = new Histogram({
  name: "lumo_ai_request_duration_seconds",
  help: "AI model call latency in seconds, by model source and feature (calls that reached the model).",
  labelNames: ["source", "feature"] as const,
  buckets: [0.5, 1, 2, 4, 8, 15, 30, 60, 90],
  registers: [register],
});

const pending = new Set<Promise<void>>();

export function aiRequestRetentionDays(): number {
  const raw = process.env.LUMO_AI_REQUEST_RETENTION_DAYS;
  if (raw === undefined || raw.trim() === "") return DEFAULT_AI_REQUEST_RETENTION_DAYS;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : DEFAULT_AI_REQUEST_RETENTION_DAYS;
}

/** The provider's HTTP status from an ai-client error ("LLM API error 429 (…)"). */
export function httpStatusFromError(err: unknown): number | null {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  const m = /LLM API error (\d{3})\b/.exec(msg);
  return m ? Number(m[1]) : null;
}

function nonNeg(n: number | undefined): number {
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

/** Count the call in the metrics and write its row in the background. Never throws. */
export function recordAiRequest(r: AiRequestRecord): void {
  try {
    aiRequestsTotal.inc({ source: r.source, feature: r.feature, outcome: r.outcome });
    if (r.inputTokens) aiTokensTotal.inc({ source: r.source, direction: "input" }, nonNeg(r.inputTokens));
    if (r.outputTokens) aiTokensTotal.inc({ source: r.source, direction: "output" }, nonNeg(r.outputTokens));
    if (r.outcome !== "quota" && typeof r.latencyMs === "number") {
      aiDuration.observe({ source: r.source, feature: r.feature }, r.latencyMs / 1000);
    }
  } catch (err) {
    log("warn", { msg: "ai_request.metrics_failed", error: err instanceof Error ? err.message : String(err) });
  }
  if (process.env.LUMO_AI_REQUEST_LOG === "0") return;

  const row = {
    id: "air_" + nanoid(14),
    ts: new Date().toISOString(),
    user_id: r.userId,
    source: r.source,
    provider: String(r.provider).slice(0, 32),
    model: r.model ? String(r.model).slice(0, 128) : null,
    feature: r.feature,
    outcome: r.outcome,
    input_tokens: nonNeg(r.inputTokens),
    output_tokens: nonNeg(r.outputTokens),
    charged_tokens: nonNeg(r.chargedTokens),
    latency_ms: typeof r.latencyMs === "number" ? nonNeg(r.latencyMs) : null,
    http_status: r.httpStatus ?? null,
    quota_scope: r.quotaScope ? String(r.quotaScope).slice(0, 16) : null,
    request_id: currentCorrelation()?.requestId ?? null,
  };
  const p = execute(
    `INSERT INTO ai_requests (id, ts, user_id, source, provider, model, feature, outcome,
       input_tokens, output_tokens, charged_tokens, latency_ms, http_status, quota_scope, request_id)
     VALUES (:id, :ts, :user_id, :source, :provider, :model, :feature, :outcome,
       :input_tokens, :output_tokens, :charged_tokens, :latency_ms, :http_status, :quota_scope, :request_id)`,
    row,
  )
    .then(() => undefined)
    .catch((err: unknown) => {
      log("warn", { msg: "ai_request.persist_failed", error: err instanceof Error ? err.message : String(err) });
    })
    .finally(() => {
      pending.delete(p);
    });
  pending.add(p);
}

/** Wait for every background write started so far (tests, shutdown). */
export async function flushAiRequestWrites(): Promise<void> {
  while (pending.size > 0) await Promise.all([...pending]);
}

/** Delete rows older than the retention period. Returns rows removed. */
export async function pruneAiRequests(days = aiRequestRetentionDays()): Promise<number> {
  const cutoff = new Date(Date.now() - days * 86_400_000).toISOString();
  const res = await execute("DELETE FROM ai_requests WHERE ts < :cutoff", { cutoff });
  return res.changes;
}
