/**
 * Admin view of the public AI quota: /v1/admin/ai-usage and /v1/admin/ai-quota.
 * Only LUMO_ADMIN_EMAILS accounts get in; overrides replace the default limit,
 * grants add tokens for this month only, and both take effect on the hard cap.
 */
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { req, setupDb, newUserWithToken, expectConforms } from "../helpers/index.js";
import { queryOne } from "../../db/client.js";
import { AdminAiUsageResponseSchema, AdminAiUserUsageResponseSchema, AiQuotaSchema } from "@lumo/contracts";
import {
  __setModelCallerForTests,
  callModel,
  currentPeriod,
  resolveAiSession,
  QuotaExceededError,
} from "../../lib/aiQuota.js";

let user = { token: "", userId: "", username: "" };
let admin = { token: "", userId: "", email: "" };
const orig = process.env.LUMO_ADMIN_EMAILS;

before(async () => {
  await setupDb();
  process.env.LUMO_AI_KEY = "sk-system-test";
  process.env.LUMO_AI_BASE_URL = "https://llm.example.com/v1";
  process.env.LUMO_AI_MODEL = "test-model";
  __setModelCallerForTests(async () => ({ finish: "text", text: "ok", usage: { input: 100, output: 50 } }));
  const u = await newUserWithToken("aiqu");
  user = { token: u.token, userId: u.userId, username: u.username };
  const a = await newUserWithToken("aiqadmin");
  admin = { token: a.token, userId: a.userId, email: a.email };
  process.env.LUMO_ADMIN_EMAILS = admin.email;
  await callModel((await resolveAiSession(user.userId))!, [{ role: "user", content: "hi" }]);
});

after(() => {
  __setModelCallerForTests(null);
  if (orig === undefined) delete process.env.LUMO_ADMIN_EMAILS;
  else process.env.LUMO_ADMIN_EMAILS = orig;
});

describe("access", () => {
  test("a regular account gets 403 on every admin route", async () => {
    const t = user.token;
    assert.equal((await req("GET", "/v1/admin/ai-usage", { token: t })).status, 403);
    assert.equal((await req("PUT", `/v1/admin/ai-quota/${user.userId}`, { token: t, body: { monthly_tokens: null } })).status, 403);
    assert.equal((await req("DELETE", `/v1/admin/ai-quota/${user.userId}`, { token: t })).status, 403);
    assert.equal((await req("POST", `/v1/admin/ai-quota/${user.userId}/grants`, { token: t, body: { tokens: 10 } })).status, 403);
  });

  test("no token gets 401", async () => {
    assert.equal((await req("GET", "/v1/admin/ai-usage")).status, 401);
  });

  test("the quota tells an admin they are one, and nobody else", async () => {
    const a = await req("GET", "/v1/ai/quota", { token: admin.token });
    assert.equal(expectConforms(AiQuotaSchema, a.body).is_admin, true);
    const u = await req("GET", "/v1/ai/quota", { token: user.token });
    assert.equal(u.body.is_admin, undefined);
  });
});

describe("usage report", () => {
  test("lists accounts that used the shared model, with site totals", async () => {
    const { status, body } = await req("GET", "/v1/admin/ai-usage", { token: admin.token });
    assert.equal(status, 200);
    const r = expectConforms(AdminAiUsageResponseSchema, body);
    assert.equal(r.period, currentPeriod());
    assert.equal(r.defaults.verified, 500_000);
    assert.ok(r.global.used >= 150);
    const row = r.users.find((x) => x.user_id === user.userId)!;
    assert.ok(row, "the user who used AI is listed");
    assert.equal(row.used, 150);
    assert.equal(row.requests, 1);
    assert.equal(row.limit, 500_000);
    assert.equal(row.override, null);
    assert.equal(JSON.stringify(body).includes("sk-system-test"), false);
  });

  test("q finds an account by username even with no usage", async () => {
    const other = await newUserWithToken("aiqfind");
    const { body } = await req("GET", `/v1/admin/ai-usage?q=${encodeURIComponent(other.username.toUpperCase())}`, {
      token: admin.token,
    });
    const r = expectConforms(AdminAiUsageResponseSchema, body);
    assert.deepEqual(r.users.map((x) => x.user_id), [other.userId]);
    assert.equal(r.users[0].used, 0);
  });

  test("q treats % and _ literally", async () => {
    const { body } = await req("GET", `/v1/admin/ai-usage?q=${encodeURIComponent("%")}`, { token: admin.token });
    assert.equal(body.users.length, 0);
  });

  test("a bad period is a 400", async () => {
    assert.equal((await req("GET", "/v1/admin/ai-usage?period=2026-13", { token: admin.token })).status, 400);
  });

  test("another month reports that month", async () => {
    const { body } = await req("GET", "/v1/admin/ai-usage?period=2001-01", { token: admin.token });
    assert.equal(body.period, "2001-01");
    assert.equal(body.global.used, 0);
    assert.equal(body.users.length, 0);
  });
});

describe("overrides and grants", () => {
  test("an override replaces the limit and is enforced, and records the admin", async () => {
    const t = await newUserWithToken("aiqcap");
    const put = await req("PUT", `/v1/admin/ai-quota/${t.userId}`, {
      token: admin.token,
      body: { monthly_tokens: 0, note: "paused" },
    });
    assert.equal(put.status, 200);
    const row = expectConforms(AdminAiUserUsageResponseSchema, put.body).user;
    assert.equal(row.limit, 0);
    assert.equal(row.override?.monthly_tokens, 0);
    assert.equal(row.override?.note, "paused");
    const rec = await queryOne<{ updated_by: string }>(
      "SELECT updated_by FROM ai_quota_overrides WHERE user_id = :u",
      { u: t.userId },
    );
    assert.equal(rec?.updated_by, admin.userId);
    await assert.rejects(
      callModel((await resolveAiSession(t.userId))!, [{ role: "user", content: "hi" }]),
      QuotaExceededError,
    );
  });

  test("null makes the account unlimited; DELETE puts it back on the default", async () => {
    const t = await newUserWithToken("aiqunl");
    const put = await req("PUT", `/v1/admin/ai-quota/${t.userId}`, { token: admin.token, body: { monthly_tokens: null } });
    assert.equal(put.body.user.limit, null);
    const q = await req("GET", "/v1/ai/quota", { token: t.token });
    assert.equal(q.body.limit, null);
    const del = await req("DELETE", `/v1/admin/ai-quota/${t.userId}`, { token: admin.token });
    assert.equal(del.status, 200);
    assert.equal(del.body.user.limit, 500_000);
    assert.equal(del.body.user.override, null);
  });

  test("a grant adds tokens for this month and records the admin", async () => {
    const t = await newUserWithToken("aiqgrant");
    const r = await req("POST", `/v1/admin/ai-quota/${t.userId}/grants`, {
      token: admin.token,
      body: { tokens: 100_000, note: "launch week" },
    });
    assert.equal(r.status, 201);
    const row = expectConforms(AdminAiUserUsageResponseSchema, r.body).user;
    assert.equal(row.granted, 100_000);
    assert.equal(row.limit, 600_000);
    const rec = await queryOne<{ created_by: string; period: string }>(
      "SELECT created_by, period FROM ai_quota_grants WHERE user_id = :u",
      { u: t.userId },
    );
    assert.equal(rec?.created_by, admin.userId);
    assert.equal(rec?.period, currentPeriod());
    // Shows up in the report even without usage.
    const rep = await req("GET", "/v1/admin/ai-usage", { token: admin.token });
    assert.ok(rep.body.users.some((x: { user_id: string }) => x.user_id === t.userId));
  });

  test("bad bodies are 400 and unknown accounts are 404", async () => {
    const id = user.userId;
    assert.equal((await req("PUT", `/v1/admin/ai-quota/${id}`, { token: admin.token, body: { monthly_tokens: -1 } })).status, 400);
    assert.equal((await req("POST", `/v1/admin/ai-quota/${id}/grants`, { token: admin.token, body: { tokens: 0 } })).status, 400);
    assert.equal((await req("PUT", "/v1/admin/ai-quota/nope", { token: admin.token, body: { monthly_tokens: 5 } })).status, 404);
    assert.equal((await req("DELETE", "/v1/admin/ai-quota/nope", { token: admin.token })).status, 404);
    assert.equal((await req("POST", "/v1/admin/ai-quota/nope/grants", { token: admin.token, body: { tokens: 5 } })).status, 404);
  });
});
