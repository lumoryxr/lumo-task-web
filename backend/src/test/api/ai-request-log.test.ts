/**
 * AI request log and business metrics (AI 调用记录与业务指标): every model
 * call, including quota refusals, is recorded in `ai_requests` and counted in
 * the Prometheus series, without any prompt text; admins get an overview.
 */
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { req, setupDb, newUserWithToken, expectConforms } from "../helpers/index.js";
import { app } from "../../app.js";
import { execute, query, queryOne } from "../../db/client.js";
import { AdminOpsOverviewSchema } from "@lumo/contracts";
import { __setModelCallerForTests, callModel, currentPeriod, type AiSession } from "../../lib/aiQuota.js";
import { LLMTimeoutError } from "../../lib/ai-client.js";
import { flushAiRequestWrites, httpStatusFromError, pruneAiRequests } from "../../lib/aiRequestLog.js";
import { flushAuditWrites } from "../../lib/auditStore.js";

let user = { token: "", userId: "", username: "" };
let admin = { token: "", userId: "", email: "" };
const origAdmins = process.env.LUMO_ADMIN_EMAILS;
const METRICS_TOKEN = "test-metrics-token-ai-requests";

type Row = Record<string, any>;
async function rows(userId: string): Promise<Row[]> {
  await flushAiRequestWrites();
  return query<Row>("SELECT * FROM ai_requests WHERE user_id = :u ORDER BY ts, id", { u: userId });
}

function systemSession(userId: string, limit: number | null = 1_000_000, verified = true): AiSession {
  return {
    source: "system",
    userId,
    config: { provider: "custom", apiKey: "sk-system-test", baseUrl: "https://llm.example.com/v1", model: "test-model" },
    limit,
    verified,
    period: currentPeriod(),
  };
}

function ownSession(userId: string): AiSession {
  return {
    source: "own",
    userId,
    provider: "openai",
    config: { provider: "openai", apiKey: "sk-own-test", model: "gpt-test" },
  };
}

before(async () => {
  await setupDb();
  process.env.LUMO_METRICS_TOKEN = METRICS_TOKEN;
  const u = await newUserWithToken("airlog");
  user = { token: u.token, userId: u.userId, username: u.username };
  const a = await newUserWithToken("airlogadm");
  admin = { token: a.token, userId: a.userId, email: a.email };
  process.env.LUMO_ADMIN_EMAILS = admin.email;
});

after(() => {
  __setModelCallerForTests(null);
  delete process.env.LUMO_METRICS_TOKEN;
  if (origAdmins === undefined) delete process.env.LUMO_ADMIN_EMAILS;
  else process.env.LUMO_ADMIN_EMAILS = origAdmins;
});

describe("recording calls", () => {
  test("a call on the site's model records tokens, charge, latency and feature, never the prompt", async () => {
    __setModelCallerForTests(async () => ({ finish: "text", text: "secret answer", usage: { input: 120, output: 30 } }));
    await callModel(systemSession(user.userId), [{ role: "user", content: "my private prompt" }], [], { feature: "classify" });
    const [r] = await rows(user.userId);
    assert.equal(r.source, "system");
    assert.equal(r.feature, "classify");
    assert.equal(r.outcome, "ok");
    assert.equal(r.provider, "custom");
    assert.equal(r.model, "test-model");
    assert.equal(r.input_tokens, 120);
    assert.equal(r.output_tokens, 30);
    assert.equal(r.charged_tokens, 150);
    assert.ok(r.latency_ms >= 0);
    const blob = JSON.stringify(r);
    assert.ok(!blob.includes("private prompt") && !blob.includes("secret answer") && !blob.includes("sk-"));
  });

  test("an own-key call is recorded as own, with no charge", async () => {
    __setModelCallerForTests(async () => ({ finish: "text", text: "x", usage: { input: 10, output: 5 } }));
    await callModel(ownSession(user.userId), [{ role: "user", content: "hi" }], [], { feature: "chat" });
    const r = (await rows(user.userId)).at(-1)!;
    assert.equal(r.source, "own");
    assert.equal(r.feature, "chat");
    assert.equal(r.charged_tokens, 0);
    assert.equal(r.input_tokens + r.output_tokens, 15);
  });

  test("a provider error records the HTTP status; a timeout is its own outcome", async () => {
    __setModelCallerForTests(async () => {
      throw new Error("LLM API error 429 (https://llm.example.com/v1/chat/completions): rate limited");
    });
    await assert.rejects(callModel(systemSession(user.userId), [{ role: "user", content: "hi" }], [], { feature: "parse" }));
    let r = (await rows(user.userId)).at(-1)!;
    assert.equal(r.outcome, "error");
    assert.equal(r.http_status, 429);
    assert.equal(r.charged_tokens, 0);

    __setModelCallerForTests(async () => {
      throw new LLMTimeoutError(5);
    });
    await assert.rejects(callModel(systemSession(user.userId), [{ role: "user", content: "hi" }], [], { feature: "chat" }));
    r = (await rows(user.userId)).at(-1)!;
    assert.equal(r.outcome, "timeout");
    assert.ok(r.charged_tokens > 0, "a timed-out call keeps its reservation");
  });

  test("a quota refusal is recorded without calling the model", async () => {
    let called = false;
    __setModelCallerForTests(async () => {
      called = true;
      return { finish: "text", text: "x" };
    });
    await assert.rejects(callModel(systemSession(user.userId, 0, false), [{ role: "user", content: "hi" }]));
    await assert.rejects(callModel(systemSession(user.userId, 1, true), [{ role: "user", content: "hi" }], [], { feature: "breakdown" }));
    assert.equal(called, false);
    const quota = (await rows(user.userId)).filter((r) => r.outcome === "quota");
    assert.equal(quota.length, 2);
    assert.deepEqual(quota.map((r) => r.quota_scope).sort(), ["binding", "user"]);
    assert.equal(quota.find((r) => r.quota_scope === "binding")!.feature, "other");
  });

  test("httpStatusFromError reads only the ai-client shape", () => {
    assert.equal(httpStatusFromError(new Error("LLM API error 503 (x): y")), 503);
    assert.equal(httpStatusFromError(new Error("something 404 happened")), null);
    assert.equal(httpStatusFromError(undefined), null);
  });
});

describe("Prometheus series", () => {
  test("/metrics exposes AI requests, tokens and latency", async () => {
    const res = await app.request("/metrics", { headers: { authorization: `Bearer ${METRICS_TOKEN}` } });
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.match(text, /lumo_ai_requests_total\{[^}]*source="system"[^}]*feature="classify"[^}]*outcome="ok"[^}]*\} \d+/);
    assert.match(text, /lumo_ai_requests_total\{[^}]*outcome="quota"[^}]*\} \d+/);
    assert.match(text, /lumo_ai_tokens_total\{[^}]*source="system"[^}]*direction="input"[^}]*\} \d+/);
    assert.match(text, /lumo_ai_request_duration_seconds_bucket/);
  });
});

describe("GET /v1/admin/ops/overview", () => {
  test("a regular account gets 403, no token gets 401", async () => {
    assert.equal((await req("GET", "/v1/admin/ops/overview", { token: user.token })).status, 403);
    assert.equal((await req("GET", "/v1/admin/ops/overview")).status, 401);
  });

  test("counts the last 24 hours and matches the contract", async () => {
    await req("POST", "/v1/auth/signin", { body: { username: user.username, password: "wrong-password" } });
    await flushAuditWrites();
    await flushAiRequestWrites();
    const { status, body } = await req("GET", "/v1/admin/ops/overview", { token: admin.token });
    assert.equal(status, 200);
    const o = expectConforms(AdminOpsOverviewSchema, body);
    const mine = await rows(user.userId);
    assert.ok(o.ai24h.requests >= mine.length);
    assert.ok(o.ai24h.quotaRefused >= 2);
    assert.ok(o.ai24h.errors >= 1 && o.ai24h.timeouts >= 1);
    assert.ok(o.ai24h.errorRate > 0 && o.ai24h.errorRate < 1);
    assert.ok(o.ai24h.p95LatencyMs !== null);
    assert.ok(o.ai24h.bySource.system >= 1 && o.ai24h.bySource.own >= 1);
    assert.ok(o.ai24h.byFeature.some((f) => f.feature === "classify"));
    const top = o.topAiUsers24h.find((t) => t.userId === user.userId);
    assert.equal(top?.username, user.username);
    assert.ok(top!.quotaRefused >= 2);
    assert.ok(o.users.total >= 2 && o.users.new24h >= 2);
    assert.ok(o.security24h.signinFailed >= 1);
    assert.ok(o.security24h.registrations >= 2);
    assert.equal(o.quota.period, currentPeriod());
    assert.ok(o.quota.monthUsed >= 150);
    assert.ok(JSON.stringify(body).indexOf("@") === -1, "no email addresses");
  });
});

describe("retention and deletion", () => {
  test("old rows are pruned", async () => {
    const old = new Date(Date.now() - 100 * 86_400_000).toISOString();
    await execute(
      `INSERT INTO ai_requests (id, ts, user_id, source, provider, feature, outcome)
       VALUES ('air_oldrowfortest', :ts, :u, 'system', 'custom', 'chat', 'ok')`,
      { ts: old, u: user.userId },
    );
    assert.ok((await pruneAiRequests(90)) >= 1);
    assert.equal(await queryOne("SELECT id FROM ai_requests WHERE id = 'air_oldrowfortest'"), undefined);
  });

  test("deleting the account deletes its AI request rows", async () => {
    const gone = await newUserWithToken("airgone");
    __setModelCallerForTests(async () => ({ finish: "text", text: "x", usage: { input: 1, output: 1 } }));
    await callModel(ownSession(gone.userId), [{ role: "user", content: "hi" }]);
    assert.equal((await rows(gone.userId)).length, 1);
    assert.equal((await req("DELETE", "/v1/user", { token: gone.token, body: { password: "password123" } })).status, 200);
    assert.equal((await rows(gone.userId)).length, 0);
  });
});
