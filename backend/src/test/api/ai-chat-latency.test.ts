/**
 * API · AI chat latency guards
 *
 * Production (Dec 2026): /v1/ai/chat took 4–26 s per turn on a slow model
 * because "list tasks" / "today's tasks" / "what's my priority?" each needed
 * 2–3 sequential LLM rounds, and the client gave up after 15 s. These tests
 * pin the three fixes:
 *   1. matchReadIntent / pickPriorityTask — the quick-chip questions are
 *      recognised and answered without the LLM.
 *   2. runChatLoop — one wall-clock budget for every model round, a step cap,
 *      and a "timeout" outcome instead of an error.
 *   3. The route answers the quick chips from the fast path even when an AI
 *      key is configured (the configured provider is never contacted).
 */
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import { app } from "../../app.js";
import { req, setupDb, newUserWithToken } from "../helpers/index.js";
import { matchReadIntent, normalizeChatText, pickPriorityTask } from "../../lib/chatIntent.js";
import { runChatLoop } from "../../lib/chatLoop.js";
import { LLMTimeoutError, type LLMResult, type ToolCall } from "../../lib/ai-client.js";

// ── 1. Intent matching ────────────────────────────────────────────────────────

describe("matchReadIntent", () => {
  test("every quick chip in the chat panel matches (en + zh)", () => {
    assert.equal(matchReadIntent("list tasks"), "list_all");
    assert.equal(matchReadIntent("today's tasks"), "list_today");
    assert.equal(matchReadIntent("What's my priority?"), "priority");
    assert.equal(matchReadIntent("today's stats"), "stats");
    assert.equal(matchReadIntent("我的任务"), "list_all");
    assert.equal(matchReadIntent("今天的任务"), "list_today");
    assert.equal(matchReadIntent("今日优先级"), "priority");
    assert.equal(matchReadIntent("今日进度"), "stats");
  });

  test("tolerates case, curly quotes, whitespace and trailing punctuation", () => {
    assert.equal(matchReadIntent("  What’s my priority  "), "priority");
    assert.equal(matchReadIntent("LIST TASKS!"), "list_all");
    assert.equal(matchReadIntent("今天的任务？"), "list_today");
    assert.equal(matchReadIntent("我该做什么呢"), "priority");
    assert.equal(normalizeChatText("Hey, show my tasks please?"), "show my tasks");
  });

  test("common phrasings map to the right intent", () => {
    assert.equal(matchReadIntent("show my tasks"), "list_all");
    assert.equal(matchReadIntent("what tasks do i have"), "list_all");
    assert.equal(matchReadIntent("tasks for today"), "list_today");
    assert.equal(matchReadIntent("今天有什么任务"), "list_today");
    assert.equal(matchReadIntent("what should I do next?"), "priority");
    assert.equal(matchReadIntent("next task"), "priority");
    assert.equal(matchReadIntent("my progress"), "stats");
    assert.equal(matchReadIntent("今天完成了什么"), "stats");
  });

  test("anything else still goes to the LLM", () => {
    assert.equal(matchReadIntent("create task buy milk"), null);
    assert.equal(matchReadIntent("list tasks about marketing and delete the old ones"), null);
    assert.equal(matchReadIntent("what is the priority of the marketing task"), null);
    assert.equal(matchReadIntent("Hi! How are you feeling today?"), null);
    assert.equal(matchReadIntent("今天"), null);
    assert.equal(matchReadIntent(""), null);
  });
});

describe("pickPriorityTask", () => {
  const today = "2026-12-12";
  test("Q1 in today's plan wins over other Q1 and overdue tasks", () => {
    const tasks = [
      { id: "q2-today", quadrant: "Q2", today: true, due: null },
      { id: "q3-overdue", quadrant: "Q3", today: false, due: "2026-12-01" },
      { id: "q1", quadrant: "Q1", today: false, due: "2026-12-20" },
      { id: "q1-today", quadrant: "Q1", today: true, due: null },
    ];
    assert.equal(pickPriorityTask(tasks, today)?.id, "q1-today");
  });

  test("without Q1, an overdue task comes before today's plan; completed tasks are skipped", () => {
    const tasks = [
      { id: "done", quadrant: "Q1", today: true, due: null, completed: true },
      { id: "q2-today", quadrant: "Q2", today: true, due: null },
      { id: "q3-overdue", quadrant: "Q3", today: false, due: "2026-12-01" },
    ];
    assert.equal(pickPriorityTask(tasks, today)?.id, "q3-overdue");
  });

  test("earlier due date breaks ties; empty list → null", () => {
    const tasks = [
      { id: "late", quadrant: "Q1", today: true, due: "2026-12-30" },
      { id: "soon", quadrant: "Q1", today: true, due: "2026-12-13" },
    ];
    assert.equal(pickPriorityTask(tasks, today)?.id, "soon");
    assert.equal(pickPriorityTask([], today), null);
  });
});

// ── 2. The budgeted tool loop ─────────────────────────────────────────────────

const toolCall = (name: string): LLMResult => ({
  finish: "tool_calls",
  calls: [{ id: `c-${name}`, name, args: {} }],
  assistantTurn: { role: "assistant", tool_calls: [name] },
});

function fakeClock(start = 0) {
  let t = start;
  return { now: () => t, advance: (ms: number) => { t += ms; } };
}

describe("runChatLoop", () => {
  test("tool round then text → text outcome with the tools used", async () => {
    const replies: LLMResult[] = [toolCall("list_tasks"), { finish: "text", text: "You have 2 tasks." }];
    const ran: ToolCall[] = [];
    const out = await runChatLoop([], {
      callLLM: async () => replies.shift()!,
      runTool: async (c) => { ran.push(c); return "[]"; },
      appendResults: (m, turn, calls, results) => [...m, turn, ...results],
    }, { budgetMs: 10_000, maxSteps: 4 });
    assert.deepEqual(out, { kind: "text", text: "You have 2 tasks.", step: 1, toolsUsed: ["list_tasks"] });
    assert.equal(ran.length, 1);
  });

  test("each model call only gets the time that is left of the budget", async () => {
    const clock = fakeClock();
    const timeouts: number[] = [];
    const replies: LLMResult[] = [toolCall("list_tasks"), toolCall("get_focus_stats"), { finish: "text", text: "ok" }];
    await runChatLoop([], {
      callLLM: async (_m, { timeoutMs }) => { timeouts.push(timeoutMs); clock.advance(7_000); return replies.shift()!; },
      runTool: async () => "{}",
      appendResults: (m) => m,
      now: clock.now,
    }, { budgetMs: 20_000, maxSteps: 4 });
    assert.deepEqual(timeouts, [20_000, 13_000, 6_000]);
  });

  test("a model call that times out → timeout outcome (not an exception), keeping tools already run", async () => {
    const replies: (LLMResult | Error)[] = [toolCall("create_task"), new LLMTimeoutError(5_000)];
    const out = await runChatLoop([], {
      callLLM: async () => { const r = replies.shift()!; if (r instanceof Error) throw r; return r; },
      runTool: async () => "{}",
      appendResults: (m) => m,
    }, { budgetMs: 10_000, maxSteps: 4 });
    assert.deepEqual(out, { kind: "timeout", toolsUsed: ["create_task"] });
  });

  test("stops before starting a model round that has too little time left", async () => {
    const clock = fakeClock();
    let calls = 0;
    const out = await runChatLoop([], {
      callLLM: async () => { calls++; clock.advance(9_000); return toolCall("list_tasks"); },
      runTool: async () => "{}",
      appendResults: (m) => m,
      now: clock.now,
    }, { budgetMs: 10_000, maxSteps: 4, minCallMs: 2_000 });
    assert.equal(calls, 1, "only 1 s was left after the first round — no second call");
    assert.equal(out.kind, "timeout");
  });

  test("caps the number of model rounds", async () => {
    let calls = 0;
    const out = await runChatLoop([], {
      callLLM: async () => { calls++; return toolCall("list_tasks"); },
      runTool: async () => "[]",
      appendResults: (m) => m,
    }, { budgetMs: 60_000, maxSteps: 4 });
    assert.equal(calls, 4);
    assert.equal(out.kind, "max_steps");
  });

  test("a failing tool is reported to the model, not thrown; other LLM errors propagate", async () => {
    const results: string[][] = [];
    const replies: LLMResult[] = [toolCall("delete_task"), { finish: "text", text: "done" }];
    await runChatLoop([], {
      callLLM: async () => replies.shift()!,
      runTool: async () => { throw new Error("boom"); },
      appendResults: (m, _t, _c, r) => { results.push(r); return m; },
    }, { budgetMs: 10_000, maxSteps: 4 });
    assert.match(results[0][0], /boom/);

    await assert.rejects(
      runChatLoop([], {
        callLLM: async () => { throw new Error("LLM API error 401"); },
        runTool: async () => "{}",
        appendResults: (m) => m,
      }, { budgetMs: 10_000, maxSteps: 4 }),
      /401/,
    );
  });
});

// ── 3. Route: quick chips never wait on the LLM ───────────────────────────────
//
// Tools run over the loopback (executeTool → 127.0.0.1:LUMO_PORT), so this
// block serves the app on a real port, like the integration suite.

describe("POST /v1/ai/chat — quick chips use the fast path", () => {
  let server: ReturnType<typeof serve> | null = null;
  let token = "";

  before(async () => {
    await setupDb();
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("server did not start")), 10_000);
      server = serve({ fetch: app.fetch, port: 0 }, () => {
        clearTimeout(t);
        const addr = (server as any).address() as AddressInfo;
        delete process.env.PORT;
        process.env.LUMO_PORT = String(addr.port);
        resolve();
      });
    });

    ({ token } = await newUserWithToken("aichatfast"));
    // A configured AI key: if the fast path fell through, the route would call
    // this provider with a fake key and answer 502 instead of the task list.
    const s = await req("PATCH", "/v1/settings", {
      token,
      body: { ai_provider: "openai", ai_configs_update: { provider: "openai", key: "sk-test-not-a-real-key" } },
    });
    assert.equal(s.status, 200);

    const today = new Date().toISOString().slice(0, 10);
    await req("POST", "/v1/tasks", { token, body: { title: { en: "Ship the fix" }, quadrant: "Q1", today: true, due: today } });
    await req("POST", "/v1/tasks", { token, body: { title: { en: "Read a book" }, quadrant: "Q4" } });
  });

  after(() => {
    try { (server as any)?.close?.(); } catch {}
  });

  const chat = (content: string, locale = "en") =>
    req("POST", "/v1/ai/chat", { token, body: { messages: [{ role: "user", content }], context: { locale } } });

  test("'list tasks' lists every open task", async () => {
    const { status, body } = await chat("list tasks");
    assert.equal(status, 200);
    assert.equal(body.fallback, false);
    assert.match(body.reply, /Ship the fix/);
    assert.match(body.reply, /Read a book/);
  });

  test("'today's tasks' lists only today's plan", async () => {
    const { status, body } = await chat("today's tasks");
    assert.equal(status, 200);
    assert.match(body.reply, /Ship the fix/);
    assert.doesNotMatch(body.reply, /Read a book/);
  });

  test("'What's my priority?' names the Q1 task in today's plan", async () => {
    const { status, body } = await chat("What's my priority?");
    assert.equal(status, 200);
    assert.match(body.reply, /Ship the fix/);
    assert.match(body.reply, /Q1/);
  });

  test("'today's stats' and '今日进度' answer with counts", async () => {
    const en = await chat("today's stats");
    assert.equal(en.status, 200);
    assert.match(en.body.reply, /Today: 0 done/);
    assert.match(en.body.reply, /Active tasks: 2/);
    const zh = await chat("今日进度", "zh");
    assert.equal(zh.status, 200);
    assert.match(zh.body.reply, /当前待办 2 个/);
  });
});
