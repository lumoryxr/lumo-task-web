import { safeFetch } from "./ssrf.js";
import { allowPrivateOutbound } from "./deployMode.js";
import { log } from "./logger.js";
import { safeUrlForLog, scrubSecrets } from "./secretScrub.js";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface LLMConfig {
  provider: "openai" | "deepseek" | "claude" | "custom";
  apiKey: string;
  baseUrl?: string | null;
  model?: string | null;
}

export interface ToolProperty {
  type: string;
  description: string;
  enum?: string[];
  items?: ToolProperty | { type: string; description?: string; properties?: Record<string, ToolProperty>; required?: string[] };
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: {
    type: "object";
    properties: Record<string, ToolProperty>;
    required?: string[];
  };
}

export interface ToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

/** Thrown when a model call runs past its timeout (connect, headers or body). */
export class LLMTimeoutError extends Error {
  readonly timeoutMs: number;
  constructor(timeoutMs: number) {
    super(`LLM call timed out after ${timeoutMs} ms`);
    this.timeoutMs = timeoutMs;
    this.name = "LLMTimeoutError";
  }
}

export interface LLMCallOptions {
  /** Abort the call after this long. Defaults to 60 s. */
  timeoutMs?: number;
}

const DEFAULT_LLM_TIMEOUT_MS = 60_000;

/**
 * Run `fn` with an AbortSignal that fires after `timeoutMs`. The timer covers
 * the whole call — connecting, waiting for headers AND reading the body — so a
 * provider that sends headers and then stalls can't outlive the deadline.
 * An abort surfaces as LLMTimeoutError so callers can tell "too slow" apart
 * from "provider error".
 */
async function withTimeout<T>(timeoutMs: number, fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeoutMs);
  try {
    return await fn(abort.signal);
  } catch (err) {
    if (abort.signal.aborted) throw new LLMTimeoutError(timeoutMs);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/** Tokens the provider reported for one call, when it reported them. */
export interface LLMUsage {
  input: number;
  output: number;
}

/** Most output tokens any single call may produce (sent as `max_tokens`). */
export const MAX_OUTPUT_TOKENS = 1024;

export type LLMResult =
  | { finish: "text"; text: string; usage?: LLMUsage }
  | { finish: "tool_calls"; calls: ToolCall[]; assistantTurn: unknown; usage?: LLMUsage };

function toCount(v: unknown): number | null {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
}

/** OpenAI-compatible `usage` block → LLMUsage (undefined when missing). */
export function parseOpenAIUsage(u: any): LLMUsage | undefined {
  const input = toCount(u?.prompt_tokens);
  const output = toCount(u?.completion_tokens);
  if (input == null && output == null) {
    const total = toCount(u?.total_tokens);
    return total == null ? undefined : { input: total, output: 0 };
  }
  return { input: input ?? 0, output: output ?? 0 };
}

/** Anthropic `usage` block → LLMUsage (undefined when missing). */
export function parseAnthropicUsage(u: any): LLMUsage | undefined {
  const input = toCount(u?.input_tokens);
  const output = toCount(u?.output_tokens);
  if (input == null && output == null) return undefined;
  const cached = (toCount(u?.cache_creation_input_tokens) ?? 0) + (toCount(u?.cache_read_input_tokens) ?? 0);
  return { input: (input ?? 0) + cached, output: output ?? 0 };
}

const PROVIDER_DEFAULTS: Record<string, { url: string; model: string }> = {
  openai:   { url: "https://api.openai.com/v1/chat/completions", model: "gpt-4o-mini" },
  deepseek: { url: "https://api.deepseek.com/chat/completions",  model: "deepseek-chat" },
  custom:   { url: "",                                            model: "gpt-4o-mini" },
};

function resolveUrl(config: LLMConfig): string {
  const defaults = PROVIDER_DEFAULTS[config.provider] ?? PROVIDER_DEFAULTS.openai;
  const rawBase = config.baseUrl?.trim() || null;
  return rawBase
    ? rawBase.includes("/chat/completions")
      ? rawBase
      : rawBase.replace(/\/+$/, "") + "/chat/completions"
    : defaults.url;
}

function resolveModel(config: LLMConfig): string {
  return config.model?.trim() || PROVIDER_DEFAULTS[config.provider]?.model || PROVIDER_DEFAULTS.openai.model;
}

// ── Simple text-only call (kept for backward compat) ─────────────────────────

export async function callLLM(config: LLMConfig, messages: ChatMessage[]): Promise<string> {
  const result = await callLLMWithTools(config, messages, []);
  if (result.finish === "text") return result.text;
  throw new Error("Unexpected tool_calls in text-only call");
}

// ── Tool-capable call ─────────────────────────────────────────────────────────

export async function callLLMWithTools(
  config: LLMConfig,
  messages: unknown[],
  tools: ToolDefinition[],
  opts: LLMCallOptions = {},
): Promise<LLMResult> {
  const timeoutMs = Math.max(1, Math.floor(opts.timeoutMs ?? DEFAULT_LLM_TIMEOUT_MS));
  if (config.provider === "claude") {
    return callAnthropicWithTools(config, messages, tools, timeoutMs);
  }
  return callOpenAICompatWithTools(config, messages, tools, timeoutMs);
}

/** Append tool results to the message list in the correct provider format. */
export function appendToolResults(
  messages: unknown[],
  assistantTurn: unknown,
  calls: ToolCall[],
  results: string[],
  provider: string,
): unknown[] {
  if (provider === "claude") {
    return [
      ...messages,
      assistantTurn,
      {
        role: "user",
        content: calls.map((call, i) => ({
          type: "tool_result",
          tool_use_id: call.id,
          content: results[i],
        })),
      },
    ];
  }
  // OpenAI-compat
  return [
    ...messages,
    assistantTurn,
    ...calls.map((call, i) => ({
      role: "tool",
      tool_call_id: call.id,
      content: results[i],
    })),
  ];
}

// ── OpenAI-compatible ─────────────────────────────────────────────────────────

async function callOpenAICompatWithTools(
  config: LLMConfig,
  messages: unknown[],
  tools: ToolDefinition[],
  timeoutMs: number,
): Promise<LLMResult> {
  const url = resolveUrl(config);
  const model = resolveModel(config);
  const allowPrivate = allowPrivateOutbound();

  const body: Record<string, unknown> = {
    model,
    messages,
    max_tokens: MAX_OUTPUT_TOKENS,
    temperature: 0.7,
  };
  if (tools.length > 0) {
    body.tools = tools.map((t) => ({
      type: "function",
      function: { name: t.name, description: t.description, parameters: t.parameters },
    }));
    body.tool_choice = "auto";
  }

  const logUrl = safeUrlForLog(url);
  log("debug", { msg: "llm.request", url: logUrl, model });
  const startedAt = Date.now();
  const data = await withTimeout(timeoutMs, async (signal) => {
    // SSRF-safe: validates the URL and every redirect hop before connecting, so
    // a user base URL (or a redirect off it) cannot reach internal/metadata
    // hosts and exfiltrate the forwarded Authorization header. Desktop mode
    // permits localhost (self-hosted LLMs).
    const res = await safeFetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${config.apiKey}` },
      body: JSON.stringify(body),
      signal,
    }, allowPrivate);

    if (!res.ok) {
      // The provider's body can echo the key (or part of it) and the URL can
      // carry a key in its query, so neither goes into logs or the Error raw.
      const raw = await res.text().catch(() => res.statusText);
      const detail = scrubSecrets(raw, [config.apiKey]);
      log("warn", { msg: "llm.error", status: res.status, url: logUrl, model, detail });
      throw new Error(`LLM API error ${res.status} (${logUrl}): ${detail}`);
    }
    return await res.json() as any;
  });
  log("debug", { msg: "llm.done", model, ms: Date.now() - startedAt });

  const choice = data?.choices?.[0];
  const message = choice?.message;
  const usage = parseOpenAIUsage(data?.usage);

  if (choice?.finish_reason === "tool_calls" && message?.tool_calls?.length) {
    const calls: ToolCall[] = message.tool_calls.map((tc: any) => ({
      id: tc.id,
      name: tc.function.name,
      args: (() => { try { return JSON.parse(tc.function.arguments ?? "{}"); } catch { return {}; } })(),
    }));
    return { finish: "tool_calls", calls, assistantTurn: message, usage };
  }

  const content = message?.content;
  if (typeof content !== "string") throw new Error("Unexpected LLM response shape");
  return { finish: "text", text: content.trim(), usage };
}

// ── Anthropic ─────────────────────────────────────────────────────────────────

async function callAnthropicWithTools(
  config: LLMConfig,
  messages: unknown[],
  tools: ToolDefinition[],
  timeoutMs: number,
): Promise<LLMResult> {
  const model = config.model?.trim() || "claude-3-5-haiku-20241022";

  const msgArr = messages as any[];
  const systemMsg = msgArr.find((m) => m.role === "system" && typeof m.content === "string");
  const convoMessages = msgArr.filter((m) => m.role !== "system" || typeof m.content !== "string");

  const body: Record<string, unknown> = {
    model,
    max_tokens: MAX_OUTPUT_TOKENS,
    messages: convoMessages,
  };
  if (systemMsg) body.system = systemMsg.content;
  if (tools.length > 0) {
    body.tools = tools.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: t.parameters,
    }));
  }

  const data = await withTimeout(timeoutMs, async (signal) => {
    // Fixed host, but route through safeFetch so a redirect off it still can't
    // reach internal/metadata destinations (the x-api-key would be forwarded).
    const res = await safeFetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": config.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify(body),
      signal,
    }, false);

    if (!res.ok) {
      const text = await res.text().catch(() => res.statusText);
      throw new Error(`Anthropic API error ${res.status}: ${text}`);
    }
    return await res.json() as any;
  });

  const usage = parseAnthropicUsage(data?.usage);
  if (data.stop_reason === "tool_use") {
    const toolUseBlocks = (data.content ?? []).filter((b: any) => b.type === "tool_use");
    const calls: ToolCall[] = toolUseBlocks.map((b: any) => ({
      id: b.id,
      name: b.name,
      args: b.input ?? {},
    }));
    return { finish: "tool_calls", calls, assistantTurn: { role: "assistant", content: data.content }, usage };
  }

  const textBlock = (data.content ?? []).find((b: any) => b.type === "text");
  const text = textBlock?.text;
  if (typeof text !== "string") throw new Error("Unexpected Anthropic response shape");
  return { finish: "text", text: text.trim(), usage };
}
