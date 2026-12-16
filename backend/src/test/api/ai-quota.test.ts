/**
 * Lumo public AI quota (lib/aiQuota + the AI routes that use it).
 *
 * The quota is a HARD cap: a system-model call reserves its worst case first,
 * in one write transaction that checks the account's monthly limit and the
 * site-wide cap together, so parallel requests can never push past either.
 * These tests pin that, how limits are chosen, how usage is settled, and what
 * the routes answer when the quota is used up.
 */
import { test, describe, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { req, setupDb, newUserWithToken, uniqueEmail } from "../helpers/index.js";
import { bindEmail, bindGithub, unbind } from "../../lib/identities.js";
import { claimKey, settlePendingClaims } from "../../lib/quotaClaims.js";
import { query, queryOne, execute } from "../../db/client.js";
import {
  __setModelCallerForTests,
  callModel,
  currentDay,
  currentPeriod,
  estimateReservation,
  getQuotaStatus,
  globalDailyLimit,
  periodResetsAt,
  QuotaExceededError,
  reserveTokens,
  resolveAiSession,
  resolveUserLimit,
  settleReservation,
  systemAiConfig,
  userDailyLimit,
} from "../../lib/aiQuota.js";
import { LLMTimeoutError, type LLMResult } from "../../lib/ai-client.js";

let calls = 0;
let nextResult: () => Promise<LLMResult> = async () => ({ finish: "text", text: "ok", usage: { input: 100, output: 50 } });

before(async () => {
  await setupDb();
  process.env.LUMO_AI_KEY = "sk-system-test";
  process.env.LUMO_AI_BASE_URL = "https://llm.example.com/v1";
  process.env.LUMO_AI_MODEL = "test-model";
  __setModelCallerForTests(async () => { calls++; return nextResult(); });
});

after(() => {
  __setModelCallerForTests(null);
});

beforeEach(() => {
  calls = 0;
  nextResult = async () => ({ finish: "text", text: "ok", usage: { input: 100, output: 50 } });
  delete process.env.LUMO_AI_GLOBAL_MONTHLY_TOKENS;
  delete process.env.LUMO_AI_FREE_MONTHLY_TOKENS;
  delete process.env.LUMO_AI_UNVERIFIED_MONTHLY_TOKENS;
  delete process.env.LUMO_AI_USER_DAILY_PERCENT;
  // Every test shares today's date, so the site's daily cap is lifted unless a
  // test is about it.
  process.env.LUMO_AI_GLOBAL_DAILY_TOKENS = "1000000000000";
});

let periodSeq = 0;
/** A month nobody else uses, so site-wide totals start at zero. */
const freshPeriod = () => `2${String(100 + periodSeq++).padStart(3, "0")}-01`;

async function systemUsed(userId: string, period = currentPeriod()): Promise<number> {
  const r = await queryOne<{ system_tokens: number }>(
    "SELECT system_tokens FROM ai_usage_monthly WHERE user_id = :uid AND period = :p",
    { uid: userId, p: period },
  );
  return Number(r?.system_tokens ?? 0);
}

describe("system model config", () => {
  test("built from env; never exposes the key elsewhere", () => {
    const cfg = systemAiConfig();
    assert.ok(cfg);
    assert.equal(cfg!.provider, "custom");
    assert.equal(cfg!.baseUrl, "https://llm.example.com/v1");
    assert.equal(cfg!.model, "test-model");
  });

  test("periods reset on the 1st of the next UTC month", () => {
    assert.equal(periodResetsAt("2026-12"), "2027-01-01T00:00:00.000Z");
    assert.equal(periodResetsAt("2026-03"), "2026-04-01T00:00:00.000Z");
  });
});

describe("resolveUserLimit", () => {
  test("verified accounts get the free limit; unverified get none (bind first)", async () => {
    const { userId } = await newUserWithToken("qverified");
    assert.deepEqual(await resolveUserLimit(userId), { limit: 500_000, verified: true });

    await execute("DELETE FROM user_identities WHERE user_id = :uid", { uid: userId });
    assert.deepEqual(await resolveUserLimit(userId), { limit: 0, verified: false });
  });

  test("limits follow the env vars", async () => {
    const { userId } = await newUserWithToken("qenv");
    process.env.LUMO_AI_FREE_MONTHLY_TOKENS = "1234";
    assert.equal((await resolveUserLimit(userId)).limit, 1234);
  });

  test("an override replaces the base, grants add for one month, pro is unlimited", async () => {
    const { userId } = await newUserWithToken("qoverride");
    const p = currentPeriod();
    await execute(
      "INSERT INTO ai_quota_overrides (user_id, monthly_tokens, updated_at) VALUES (:uid, 2000, :now)",
      { uid: userId, now: new Date().toISOString() },
    );
    assert.equal((await resolveUserLimit(userId)).limit, 2000);

    await execute(
      "INSERT INTO ai_quota_grants (id, user_id, period, tokens, created_at) VALUES ('g1_' || :uid, :uid, :p, 300, :now)",
      { uid: userId, p, now: new Date().toISOString() },
    );
    assert.equal((await resolveUserLimit(userId)).limit, 2300);
    assert.equal((await resolveUserLimit(userId, "1999-01")).limit, 2000, "a grant counts only in its month");

    await execute("UPDATE ai_quota_overrides SET monthly_tokens = NULL WHERE user_id = :uid", { uid: userId });
    assert.equal((await resolveUserLimit(userId)).limit, null);

    await execute("DELETE FROM ai_quota_overrides WHERE user_id = :uid", { uid: userId });
    await execute("UPDATE users SET plan = 'pro' WHERE id = :uid", { uid: userId });
    assert.equal((await resolveUserLimit(userId)).limit, null);
  });
});

describe("free tier follows the identity (额度跟着身份走)", () => {
  const FREE = { limit: 500_000, verified: true };
  const SMALL = { limit: 0, verified: false };

  test("an email moved to another account does not unlock the free tier again", async () => {
    const a = await newUserWithToken("qclaimA");
    const b = await newUserWithToken("qclaimB");
    // b's own email would make it verified; take it away so only the moved one counts.
    await unbind(b.userId, "email");

    assert.deepEqual(await resolveUserLimit(a.userId), FREE);
    await unbind(a.userId, "email");
    assert.equal((await bindEmail(b.userId, a.email)).ok, true);
    assert.deepEqual(await resolveUserLimit(b.userId), SMALL, "second account gets the small tier");

    // The first account binds it back and keeps its free tier.
    await unbind(b.userId, "email");
    assert.equal((await bindEmail(a.userId, a.email)).ok, true);
    assert.deepEqual(await resolveUserLimit(a.userId), FREE);
  });

  test("deleting the account and registering again does not unlock it again", async () => {
    const a = await newUserWithToken("qclaimDel");
    assert.deepEqual(await resolveUserLimit(a.userId), FREE);
    const del = await req("DELETE", "/v1/user", { token: a.token, body: { password: "password123" } });
    assert.equal(del.status, 200);

    const left = await query<{ claimed_by: string }>(
      "SELECT claimed_by FROM ai_quota_identity_claims WHERE identity_key = :k",
      { k: claimKey("email", a.email.toLowerCase()) },
    );
    assert.deepEqual(left.map((r) => r.claimed_by), ["deleted"], "the claim stays, unlinked from the old account");

    const c = await newUserWithToken("qclaimNew");
    await unbind(c.userId, "email");
    assert.equal((await bindEmail(c.userId, a.email.toUpperCase())).ok, true, "case does not matter");
    assert.deepEqual(await resolveUserLimit(c.userId), SMALL);
  });

  test("GitHub follows the same rule; any one claimed identity is enough", async () => {
    const a = await newUserWithToken("qclaimGhA");
    const b = await newUserWithToken("qclaimGhB");
    await bindGithub(a.userId, "gh-990001", "octo-a");
    await unbind(a.userId, "github");
    await bindGithub(b.userId, "gh-990001", "octo-a");
    assert.deepEqual(await resolveUserLimit(b.userId), FREE, "b still has its own first-claimed email");
    await unbind(b.userId, "email");
    assert.deepEqual(await resolveUserLimit(b.userId), SMALL, "the moved GitHub alone does not count");
  });

  test("a brand-new email still unlocks the free tier", async () => {
    const a = await newUserWithToken("qclaimFresh");
    await unbind(a.userId, "email");
    assert.deepEqual(await resolveUserLimit(a.userId), SMALL);
    await bindEmail(a.userId, uniqueEmail("qclaimFresh2"));
    assert.deepEqual(await resolveUserLimit(a.userId), FREE);
  });

  test("rows written before claims existed are decided on first use, and claims keep no readable address", async () => {
    const a = await newUserWithToken("qclaimOld");
    const b = await newUserWithToken("qclaimYoung");
    await unbind(a.userId, "email");
    await unbind(b.userId, "email");
    // A legacy row (quota_eligible NULL = undecided), as left by older code.
    await execute(
      `INSERT INTO user_identities (id, user_id, provider, provider_uid, verified_at, created_at)
       VALUES ('idn_old_' || :u, :u, 'legacy', 'shared-990777', '2020-01-01', '2020-01-01')`,
      { u: a.userId },
    );
    await settlePendingClaims(); // what the migration runs at start-up
    assert.deepEqual(await resolveUserLimit(a.userId), FREE);

    // The same identity later shows up, undecided, on another account.
    await execute("DELETE FROM user_identities WHERE user_id = :u AND provider = 'legacy'", { u: a.userId });
    await execute(
      `INSERT INTO user_identities (id, user_id, provider, provider_uid, verified_at, created_at)
       VALUES ('idn_new_' || :v, :v, 'legacy', 'shared-990777', '2021-01-01', '2021-01-01')`,
      { v: b.userId },
    );
    assert.deepEqual(await resolveUserLimit(b.userId), SMALL, "decided lazily, against the earlier claim");

    const rows = await query<{ identity_key: string }>(
      "SELECT identity_key FROM ai_quota_identity_claims WHERE identity_key = :k",
      { k: claimKey("email", a.email.toLowerCase()) },
    );
    assert.equal(rows.length, 1);
    assert.doesNotMatch(rows[0].identity_key, /@/);
  });
});

describe("reserve / settle — hard caps", () => {
  test("settling records what the call used, never more than was reserved", async () => {
    const { userId } = await newUserWithToken("qsettle");
    const p = freshPeriod();
    const a = await reserveTokens(userId, 1000, 10_000, p);
    await settleReservation(a, 400);
    assert.equal(await systemUsed(userId, p), 400);
    const b = await reserveTokens(userId, 1000, 10_000, p);
    await settleReservation(b, 5000);
    assert.equal(await systemUsed(userId, p), 1400, "capped at the reservation");
    const held = await query("SELECT id FROM ai_reservations WHERE user_id = :uid", { uid: userId });
    assert.equal(held.length, 0, "reservations are released");
  });

  test("parallel requests cannot push an account past its limit", async () => {
    const { userId } = await newUserWithToken("qparallel");
    const p = freshPeriod();
    const results = await Promise.allSettled(
      Array.from({ length: 12 }, () => reserveTokens(userId, 4000, 10_000, p)),
    );
    const ok = results.filter((r) => r.status === "fulfilled");
    const refused = results.filter((r) => r.status === "rejected");
    assert.equal(ok.length, 2, "only two 4000-token holds fit in 10000");
    for (const r of refused) {
      assert.ok((r as PromiseRejectedResult).reason instanceof QuotaExceededError);
      assert.equal(((r as PromiseRejectedResult).reason as QuotaExceededError).scope, "user");
    }
    // Even if both calls use their whole reservation, the account stays within its limit.
    for (const r of ok) await settleReservation((r as PromiseFulfilledResult<any>).value, 4000);
    assert.equal(await systemUsed(userId, p), 8000);
    await assert.rejects(reserveTokens(userId, 4000, 10_000, p), QuotaExceededError);
  });

  test("the site-wide cap holds across accounts", async () => {
    process.env.LUMO_AI_GLOBAL_MONTHLY_TOKENS = "9000";
    const p = freshPeriod();
    const users = await Promise.all([1, 2, 3, 4].map((i) => newUserWithToken(`qglobal${i}`)));
    const results = await Promise.allSettled(
      users.map((u) => reserveTokens(u.userId, 4000, 1_000_000, p)),
    );
    const ok = results.filter((r) => r.status === "fulfilled");
    assert.equal(ok.length, 2);
    const refused = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    assert.equal((refused.reason as QuotaExceededError).scope, "global");
  });

  test("abandoned reservations stop counting after 10 minutes", async () => {
    const { userId } = await newUserWithToken("qexpire");
    const p = freshPeriod();
    await execute(
      "INSERT INTO ai_reservations (id, user_id, period, tokens, created_ms) VALUES (:id, :uid, :p, 9000, :ms)",
      { id: `stale_${userId}`, uid: userId, p, ms: Date.now() - 11 * 60_000 },
    );
    const r = await reserveTokens(userId, 9000, 10_000, p);
    assert.equal(r.tokens, 9000);
  });

  test("the estimate covers the input plus the maximum output", () => {
    const est = estimateReservation([{ role: "user", content: "x".repeat(3000) }]);
    assert.ok(est >= 1000 + 1024, `estimate ${est} too small`);
  });
});

describe("daily caps (每日上限)", () => {
  async function globalTodayInUse(): Promise<number> {
    const r = await queryOne<{ t: number | null; h: number | null }>(
      `SELECT (SELECT tokens FROM ai_usage_global_daily WHERE day = :d) AS t,
              (SELECT SUM(tokens) FROM ai_reservations WHERE day = :d) AS h`,
      { d: currentDay() },
    );
    return Number(r?.t ?? 0) + Number(r?.h ?? 0);
  }

  test("an account's daily share is 20% of its monthly limit, never below 20,000", () => {
    assert.equal(userDailyLimit(500_000), 100_000);
    assert.equal(userDailyLimit(50_000), 20_000);
    assert.equal(userDailyLimit(10_000), 10_000, "a small monthly limit is usable in one day");
    assert.equal(userDailyLimit(0), 0);
    assert.equal(userDailyLimit(null), null, "unlimited accounts have no daily cap");
    process.env.LUMO_AI_USER_DAILY_PERCENT = "50";
    assert.equal(userDailyLimit(500_000), 250_000);
  });

  test("the site's daily cap is 1/15 of its monthly cap unless set", () => {
    delete process.env.LUMO_AI_GLOBAL_DAILY_TOKENS;
    assert.equal(globalDailyLimit(), Math.ceil(20_000_000 / 15));
    process.env.LUMO_AI_GLOBAL_DAILY_TOKENS = "777";
    assert.equal(globalDailyLimit(), 777);
  });

  test("an account can't spend more than its daily share in one day", async () => {
    const { userId } = await newUserWithToken("qday");
    const p = freshPeriod();
    const a = await reserveTokens(userId, 60_000, 500_000, p);
    await assert.rejects(reserveTokens(userId, 60_000, 500_000, p), (err: unknown) => {
      assert.ok(err instanceof QuotaExceededError);
      assert.equal(err.scope, "user_day");
      return true;
    });
    await settleReservation(a, 30_000);
    const d = await queryOne<{ tokens: number }>(
      "SELECT tokens FROM ai_usage_daily WHERE user_id = :uid AND day = :d",
      { uid: userId, d: currentDay() },
    );
    assert.equal(Number(d?.tokens), 30_000, "settling records today's usage");
    await reserveTokens(userId, 60_000, 500_000, p);
    await assert.rejects(reserveTokens(userId, 20_000, 500_000, p), QuotaExceededError);
  });

  test("parallel requests cannot push an account past its daily share", async () => {
    const { userId } = await newUserWithToken("qdaypar");
    const results = await Promise.allSettled(
      Array.from({ length: 8 }, () => reserveTokens(userId, 30_000, 500_000, freshPeriod())),
    );
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 3, "three 30k holds fit in 100k a day");
  });

  test("the site's daily cap holds across accounts", async () => {
    process.env.LUMO_AI_GLOBAL_DAILY_TOKENS = String((await globalTodayInUse()) + 9000);
    const users = await Promise.all([1, 2, 3].map((i) => newUserWithToken(`qgday${i}`)));
    const results = await Promise.allSettled(users.map((u) => reserveTokens(u.userId, 4000, null, freshPeriod())));
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 2);
    const refused = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    assert.equal((refused.reason as QuotaExceededError).scope, "global_day");
  });

  test("quota status reports today's use and says when today's share is gone", async () => {
    const { userId, token } = await newUserWithToken("qdaystatus");
    const res = await reserveTokens(userId, 99_000, 500_000);
    await settleReservation(res, 99_000);
    const q = await req("GET", "/v1/ai/quota", { token });
    assert.equal(q.status, 200);
    assert.equal(q.body.day_used, 99_000);
    assert.equal(q.body.day_limit, 100_000);
    assert.equal(q.body.exhausted, "user_day");

    const chat = await req("POST", "/v1/ai/chat", {
      token,
      body: { messages: [{ role: "user", content: "tell me a joke" }], context: { locale: "zh" } },
    });
    assert.equal(chat.body.quotaExhausted, "user_day");
    assert.match(chat.body.reply, /今天的免费 AI 额度/);
    assert.equal(calls, 0);
  });
});

describe("callModel", () => {
  test("system model: usage is charged from the provider's report", async () => {
    const { userId } = await newUserWithToken("qcall");
    const session = await resolveAiSession(userId);
    assert.equal(session?.source, "system");
    await callModel(session!, [{ role: "user", content: "hi" }]);
    assert.equal(calls, 1);
    assert.equal(await systemUsed(userId), 150);
  });

  test("an account with nothing bound is asked to bind first, before any model call", async () => {
    const { userId } = await newUserWithToken("qnobind");
    await execute("DELETE FROM user_identities WHERE user_id = :uid", { uid: userId });
    const session = await resolveAiSession(userId);
    assert.equal(session?.source, "system");
    await assert.rejects(callModel(session!, [{ role: "user", content: "hi" }]), (err: unknown) => {
      assert.ok(err instanceof QuotaExceededError);
      assert.equal(err.scope, "user");
      assert.equal(err.needsBinding, true);
      return true;
    });
    assert.equal(calls, 0);
    const held = await query("SELECT id FROM ai_reservations WHERE user_id = :uid", { uid: userId });
    assert.equal(held.length, 0, "nothing is reserved");
  });

  test("a non-zero unverified tier set by env still lets an unbound account in", async () => {
    const { userId } = await newUserWithToken("qnobindgrant");
    await execute("DELETE FROM user_identities WHERE user_id = :uid", { uid: userId });
    process.env.LUMO_AI_UNVERIFIED_MONTHLY_TOKENS = "5000";
    const session = await resolveAiSession(userId);
    await callModel(session!, [{ role: "user", content: "hi" }]);
    assert.equal(calls, 1);
  });

  test("a used-up quota never reaches the model", async () => {
    const { userId } = await newUserWithToken("qnocall");
    await execute(
      "INSERT INTO ai_quota_overrides (user_id, monthly_tokens, updated_at) VALUES (:uid, 100, :now)",
      { uid: userId, now: new Date().toISOString() },
    );
    const session = await resolveAiSession(userId);
    await assert.rejects(callModel(session!, [{ role: "user", content: "hi" }]), QuotaExceededError);
    assert.equal(calls, 0);
  });

  test("a timeout keeps the whole reservation; other failures release it", async () => {
    const { userId } = await newUserWithToken("qfail");
    const session = await resolveAiSession(userId);
    const msgs = [{ role: "user", content: "hi" }];
    nextResult = async () => { throw new Error("LLM API error 500"); };
    await assert.rejects(callModel(session!, msgs));
    assert.equal(await systemUsed(userId), 0);

    nextResult = async () => { throw new LLMTimeoutError(1000); };
    await assert.rejects(callModel(session!, msgs), LLMTimeoutError);
    assert.equal(await systemUsed(userId), estimateReservation(msgs));
  });

  test("own key: used without touching the public quota", async () => {
    const { token, userId } = await newUserWithToken("qown");
    const s = await req("PATCH", "/v1/settings", {
      token,
      body: { ai_provider: "openai", ai_configs_update: { provider: "openai", key: "sk-own" } },
    });
    assert.equal(s.status, 200);
    const session = await resolveAiSession(userId);
    assert.equal(session?.source, "own");
    await callModel(session!, [{ role: "user", content: "hi" }]);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(await systemUsed(userId), 0);
    const q = await getQuotaStatus(userId);
    assert.equal(q.source, "own");
    assert.equal(q.own_used, 150);
  });

  test("choosing Lumo uses the system model even with a key saved", async () => {
    const { token, userId } = await newUserWithToken("qlumo");
    await req("PATCH", "/v1/settings", {
      token,
      body: { ai_configs_update: { provider: "openai", key: "sk-own" } },
    });
    const s = await req("PATCH", "/v1/settings", { token, body: { ai_provider: "lumo" } });
    assert.equal(s.status, 200);
    assert.equal((await resolveAiSession(userId))?.source, "system");
  });
});

describe("routes", () => {
  test("GET /v1/ai/quota reports source, limit and usage", async () => {
    const { token, userId } = await newUserWithToken("qroute");
    await callModel((await resolveAiSession(userId))!, [{ role: "user", content: "hi" }]);
    const { status, body } = await req("GET", "/v1/ai/quota", { token });
    assert.equal(status, 200);
    assert.equal(body.source, "system");
    assert.equal(body.system_available, true);
    assert.equal(body.used, 150);
    assert.equal(body.limit, 500_000);
    assert.equal(body.remaining, 500_000 - 150);
    assert.equal(body.verified, true);
    assert.equal(body.exhausted, null);
    assert.equal(JSON.stringify(body).includes("sk-system-test"), false);
  });

  test("a new account starts on Lumo AI", async () => {
    const { token } = await newUserWithToken("qdefault");
    const { status, body } = await req("GET", "/v1/settings", { token });
    assert.equal(status, 200);
    assert.equal(body.ai_provider, "lumo");
    assert.equal(body.ai_quota.source, "system");
  });

  test("GET /v1/settings carries ai_quota and never the system key", async () => {
    const { token } = await newUserWithToken("qsettings");
    const { status, body } = await req("GET", "/v1/settings", { token });
    assert.equal(status, 200);
    assert.equal(body.ai_cloud_enabled, true);
    assert.equal(body.ai_quota.limit, 500_000);
    assert.equal(JSON.stringify(body).includes("sk-system-test"), false);
  });

  async function exhaustedUser(prefix: string) {
    const u = await newUserWithToken(prefix);
    await execute(
      "INSERT INTO ai_quota_overrides (user_id, monthly_tokens, updated_at) VALUES (:uid, 0, :now)",
      { uid: u.userId, now: new Date().toISOString() },
    );
    return u;
  }

  test("used up: parse answers without the model and says why", async () => {
    const { token } = await exhaustedUser("qparse");
    const { status, body } = await req("POST", "/v1/ai/parse", { token, body: { text: "write report" } });
    assert.equal(status, 200);
    assert.equal(body.quotaExhausted, "user");
    assert.equal(body.title, "write report");
    assert.equal(calls, 0);
  });

  test("used up: breakdown and classify flag it", async () => {
    const { token } = await exhaustedUser("qbreak");
    const { body: task } = await req("POST", "/v1/tasks", { token, body: { title: { en: "Big job" }, quadrant: "unclassified" } });
    const b = await req("POST", "/v1/ai/breakdown", { token, body: { taskId: task.id } });
    assert.equal(b.status, 200);
    assert.deepEqual(b.body.subtasks, []);
    assert.equal(b.body.cloudLimitReached, true);
    assert.equal(b.body.quotaExhausted, "user");

    const cl = await req("POST", "/v1/ai/classify", { token, body: {} });
    assert.equal(cl.status, 200);
    assert.equal(cl.body.quotaExhausted, "user");
    assert.equal(cl.body.suggestions.length, 1, "the heuristic still classifies");
    assert.equal(calls, 0);
  });

  test("used up: chat replies with a clear message instead of an error", async () => {
    const { token } = await exhaustedUser("qchat");
    const { status, body } = await req("POST", "/v1/ai/chat", {
      token,
      body: { messages: [{ role: "user", content: "tell me a joke" }], context: { locale: "zh" } },
    });
    assert.equal(status, 200);
    assert.equal(body.quotaExhausted, "user");
    assert.equal(body.fallback, true);
    assert.match(body.reply, /额度/);
    assert.equal(calls, 0);
  });

  test("nothing bound: chat asks to bind an email or GitHub", async () => {
    const { token, userId } = await newUserWithToken("qchatbind");
    await execute("DELETE FROM user_identities WHERE user_id = :uid", { uid: userId });
    const { status, body } = await req("POST", "/v1/ai/chat", {
      token,
      body: { messages: [{ role: "user", content: "tell me a joke" }], context: { locale: "zh" } },
    });
    assert.equal(status, 200);
    assert.equal(body.quotaExhausted, "user");
    assert.match(body.reply, /绑定一个邮箱或 GitHub/);
    assert.equal(calls, 0);

    const q = await req("GET", "/v1/ai/quota", { token });
    assert.equal(q.status, 200);
    assert.equal(q.body.limit, 0);
    assert.equal(q.body.verified, false);
  });

  test("site-wide cap used up: chat says so", async () => {
    process.env.LUMO_AI_GLOBAL_MONTHLY_TOKENS = "1";
    const { token } = await newUserWithToken("qchatglobal");
    const { status, body } = await req("POST", "/v1/ai/chat", {
      token,
      body: { messages: [{ role: "user", content: "tell me a joke" }], context: { locale: "en" } },
    });
    assert.equal(status, 200);
    assert.equal(body.quotaExhausted, "global");
    assert.match(body.reply, /shared AI quota/);
  });

  test("chat on the system model is metered", async () => {
    const { token, userId } = await newUserWithToken("qchatok");
    nextResult = async () => ({ finish: "text", text: "Here's one.", usage: { input: 900, output: 30 } });
    const { status, body } = await req("POST", "/v1/ai/chat", {
      token,
      body: { messages: [{ role: "user", content: "tell me a joke" }], context: { locale: "en" } },
    });
    assert.equal(status, 200);
    assert.equal(body.reply, "Here's one.");
    assert.equal(body.quotaExhausted, undefined);
    assert.equal(await systemUsed(userId), 930);
  });
});

describe("settings key handling", () => {
  test("an empty key deletes the stored key", async () => {
    const { token } = await newUserWithToken("qclear");
    await req("PATCH", "/v1/settings", { token, body: { ai_configs_update: { provider: "deepseek", key: "sk-1" } } });
    let s = await req("GET", "/v1/settings", { token });
    assert.equal(s.body.ai_provider_configs.deepseek.hasKey, true);
    s = await req("PATCH", "/v1/settings", { token, body: { ai_configs_update: { provider: "deepseek", key: "" } } });
    assert.equal(s.body.ai_provider_configs.deepseek.hasKey, false);
  });

  test("moving the base URL without a new key removes the key", async () => {
    const { token } = await newUserWithToken("qmove");
    await req("PATCH", "/v1/settings", {
      token,
      body: { ai_configs_update: { provider: "custom", key: "sk-1", baseUrl: "https://1.1.1.1/v1" } },
    });
    let s = await req("PATCH", "/v1/settings", {
      token,
      body: { ai_configs_update: { provider: "custom", baseUrl: "https://1.1.1.1/v1/", model: "m2" } },
    });
    assert.equal(s.body.ai_provider_configs.custom.hasKey, true, "same address keeps the key");
    s = await req("PATCH", "/v1/settings", {
      token,
      body: { ai_configs_update: { provider: "custom", baseUrl: "https://8.8.8.8/v1" } },
    });
    assert.equal(s.body.ai_provider_configs.custom.hasKey, false);
  });
});
