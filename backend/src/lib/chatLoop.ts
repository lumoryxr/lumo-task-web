/**
 * The /ai/chat tool-calling loop, with a wall-clock budget.
 *
 * Each model round used to get its own 60 s timeout, with up to 6 rounds and no
 * overall cap, so one chat could legally run for minutes while the client gave
 * up after 15 s. Here the whole loop shares one budget: every model call gets
 * only the time that is left, the loop stops when too little remains to make
 * a useful call, and the number of rounds is capped. The caller turns a
 * "timeout" outcome into a friendly reply instead of an error.
 *
 * Dependencies are injected so the loop is unit-tested without a network.
 */
import { LLMTimeoutError, type LLMResult, type ToolCall } from "./ai-client.js";

export interface ChatLoopDeps {
  /** One model round. Must reject with LLMTimeoutError when `timeoutMs` passes. */
  callLLM: (messages: unknown[], opts: { timeoutMs: number }) => Promise<LLMResult>;
  /** Run one tool call; returns the tool's JSON result string. */
  runTool: (call: ToolCall) => Promise<string>;
  /** Append the assistant turn and tool results in the provider's format. */
  appendResults: (messages: unknown[], assistantTurn: unknown, calls: ToolCall[], results: string[]) => unknown[];
  now?: () => number;
}

export interface ChatLoopOptions {
  /** Total wall-clock budget for all model rounds and tools. */
  budgetMs: number;
  /** Maximum number of model rounds. */
  maxSteps: number;
  /** Don't start a model round with less than this left (it would only time out). */
  minCallMs?: number;
}

export type ChatLoopOutcome =
  | { kind: "text"; text: string; step: number; toolsUsed: string[] }
  | { kind: "timeout"; toolsUsed: string[] }
  | { kind: "max_steps"; toolsUsed: string[] };

export const DEFAULT_MIN_CALL_MS = 2_000;

export async function runChatLoop(
  initialMessages: unknown[],
  deps: ChatLoopDeps,
  opts: ChatLoopOptions,
): Promise<ChatLoopOutcome> {
  const now = deps.now ?? Date.now;
  const deadline = now() + opts.budgetMs;
  const minCallMs = opts.minCallMs ?? DEFAULT_MIN_CALL_MS;
  const toolsUsed: string[] = [];
  let messages = initialMessages;

  for (let step = 0; step < opts.maxSteps; step++) {
    const remaining = deadline - now();
    if (remaining < minCallMs) return { kind: "timeout", toolsUsed };

    let result: LLMResult;
    try {
      result = await deps.callLLM(messages, { timeoutMs: remaining });
    } catch (err) {
      if (err instanceof LLMTimeoutError) return { kind: "timeout", toolsUsed };
      throw err;
    }

    if (result.finish === "text") return { kind: "text", text: result.text, step, toolsUsed };

    const results: string[] = [];
    for (const call of result.calls) {
      toolsUsed.push(call.name);
      try {
        results.push(await deps.runTool(call));
      } catch (err: any) {
        results.push(JSON.stringify({ error: err?.message ?? "Tool execution failed" }));
      }
    }
    messages = deps.appendResults(messages, result.assistantTurn, result.calls, results);
  }

  return { kind: "max_steps", toolsUsed };
}
