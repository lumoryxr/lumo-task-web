/**
 * Hourly checks and email alerts (巡检与告警): each condition raises an alert
 * once (per period or cool-down), it is logged, audited and emailed to the
 * operators, and a quiet site sends nothing.
 */
import { test, describe, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { setupDb, newUserWithToken, req } from "../helpers/index.js";
import { execute, queryOne } from "../../db/client.js";
import { drainOutbox } from "../../lib/email.js";
import { currentDay, currentPeriod, globalDailyLimit, quotaSettings } from "../../lib/aiQuota.js";
import { flushAuditWrites } from "../../lib/auditStore.js";
import {
  __resetAlertStateForTests,
  alertRecipients,
  collectAlerts,
  renderAlertEmail,
  runAlertCheck,
} from "../../lib/alerts.js";

const saved: Record<string, string | undefined> = {};
const ENV = ["LUMO_ALERT_EMAILS", "LUMO_ADMIN_EMAILS", "LUMO_ALERT_SIGNUPS_PER_HOUR", "LUMO_ALERT_USER_HOURLY_TOKENS"];
let userId = "";

async function clearSignals(): Promise<void> {
  await execute("DELETE FROM alert_state");
  await execute("DELETE FROM ai_requests");
  await execute("DELETE FROM audit_events");
  await execute("DELETE FROM ai_usage_global");
  await execute("DELETE FROM ai_usage_global_daily");
}

async function aiRow(outcome: string, tokens = 0, source = "system", uid = userId): Promise<void> {
  await execute(
    `INSERT INTO ai_requests (id, ts, user_id, source, provider, feature, outcome, input_tokens, output_tokens, latency_ms)
     VALUES (:id, :ts, :u, :s, 'custom', 'chat', :o, :t, 0, 100)`,
    { id: "air_" + Math.random().toString(36).slice(2), ts: new Date().toISOString(), u: uid, s: source, o: outcome, t: tokens },
  );
}

before(async () => {
  await setupDb();
  for (const k of ENV) saved[k] = process.env[k];
  userId = (await newUserWithToken("alertu")).userId;
});

beforeEach(async () => {
  await flushAuditWrites();
  await clearSignals();
  __resetAlertStateForTests();
  drainOutbox();
  process.env.LUMO_ALERT_EMAILS = "ops@example.com";
});

after(() => {
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe("conditions", () => {
  test("a quiet site raises nothing and sends nothing", async () => {
    assert.deepEqual(await runAlertCheck(), []);
    assert.equal(drainOutbox().length, 0);
  });

  test("the monthly site quota alerts at its highest threshold passed, once per month", async () => {
    const limit = quotaSettings().global;
    await execute("INSERT INTO ai_usage_global (period, tokens, requests) VALUES (:p, :t, 1)", {
      p: currentPeriod(),
      t: Math.ceil(limit * 0.82),
    });
    const sent = await runAlertCheck();
    assert.deepEqual(sent.map((a) => a.key), [`quota.month.80:${currentPeriod()}`]);
    const mail = drainOutbox();
    assert.equal(mail.length, 1);
    assert.equal(mail[0].to, "ops@example.com");
    assert.match(mail[0].subject, /80%/);
    assert.deepEqual(await runAlertCheck(), [], "not again this month");
    await execute("UPDATE ai_usage_global SET tokens = :t WHERE period = :p", { p: currentPeriod(), t: Math.ceil(limit * 0.96) });
    const higher = await runAlertCheck();
    assert.deepEqual(higher.map((a) => a.key), [`quota.month.95:${currentPeriod()}`]);
    assert.equal(higher[0].severity, "critical");
  });

  test("today's site cap alerts at 80% and when used up", async () => {
    await execute("INSERT INTO ai_usage_global_daily (day, tokens) VALUES (:d, :t)", { d: currentDay(), t: globalDailyLimit() });
    const keys = (await collectAlerts()).map((a) => a.key);
    assert.ok(keys.includes(`quota.day.100:${currentDay()}`));
  });

  test("one account burning tokens is named, with a cool-down", async () => {
    process.env.LUMO_ALERT_USER_HOURLY_TOKENS = "1000";
    await aiRow("ok", 1500);
    const sent = await runAlertCheck();
    const spike = sent.find((a) => a.key === `ai.user_spike:${userId}`);
    assert.ok(spike);
    assert.equal(spike.targetUserId, userId);
    await aiRow("ok", 1500);
    assert.equal((await runAlertCheck()).length, 0, "cool-down holds");
    await flushAuditWrites();
    const rec = await queryOne<{ target_user_id: string }>(
      "SELECT target_user_id FROM audit_events WHERE event = 'ops.alert' ORDER BY ts DESC LIMIT 1",
    );
    assert.equal(rec?.target_user_id, userId, "alert is on the audit record");
  });

  test("a sign-up burst is reported", async () => {
    process.env.LUMO_ALERT_SIGNUPS_PER_HOUR = "3";
    for (let i = 0; i < 3; i++) {
      await execute(
        "INSERT INTO audit_events (id, ts, event, details_json) VALUES (:id, :ts, 'auth.register', '{}')",
        { id: `ae_signup${i}`, ts: new Date().toISOString() },
      );
    }
    const keys = (await collectAlerts()).map((a) => a.key);
    assert.ok(keys.includes("auth.signup_spike"));
  });

  test("a failing AI provider is reported once there are enough calls", async () => {
    for (let i = 0; i < 6; i++) await aiRow("ok", 10);
    for (let i = 0; i < 4; i++) await aiRow("error");
    const a = (await collectAlerts()).find((x) => x.key === "ai.error_rate");
    assert.ok(a);
    assert.match(a.title, /40%/);
    // Own-key failures are the user's provider, not ours.
    await execute("DELETE FROM ai_requests");
    for (let i = 0; i < 10; i++) await aiRow("error", 0, "own");
    assert.ok(!(await collectAlerts()).some((x) => x.key === "ai.error_rate"));
  });
});

describe("delivery", () => {
  test("recipients fall back to the admin list", () => {
    delete process.env.LUMO_ALERT_EMAILS;
    process.env.LUMO_ADMIN_EMAILS = "Admin@Example.com, other@example.com";
    assert.deepEqual(alertRecipients(), ["admin@example.com", "other@example.com"]);
  });

  test("with no recipients the alert is still logged and kept, not lost silently", async () => {
    delete process.env.LUMO_ALERT_EMAILS;
    process.env.LUMO_ADMIN_EMAILS = "";
    await execute("INSERT INTO ai_usage_global_daily (day, tokens) VALUES (:d, :t)", { d: currentDay(), t: globalDailyLimit() });
    const sent = await runAlertCheck();
    assert.equal(sent.length, 1);
    assert.equal(drainOutbox().length, 0);
    await flushAuditWrites();
    assert.ok(await queryOne("SELECT id FROM audit_events WHERE event = 'ops.alert'"));
  });

  test("several alerts go out as one email", () => {
    const { subject, text } = renderAlertEmail(
      [
        { key: "a", cooldownSec: 1, severity: "warning", title: "一", detail: "d1" },
        { key: "b", cooldownSec: 1, severity: "critical", title: "二", detail: "d2" },
      ],
      Date.now(),
    );
    assert.match(subject, /严重/);
    assert.match(subject, /2 件事/);
    assert.match(text, /1\. 一/);
    assert.match(text, /2\. 【严重】二/);
  });
});

describe("test alert (POST /v1/admin/ops/test-alert)", () => {
  test("an admin sends one test email to the alert recipients; counts only come back", async () => {
    const admin = await newUserWithToken("alertadm");
    process.env.LUMO_ADMIN_EMAILS = admin.email;
    process.env.LUMO_ALERT_EMAILS = "ops@example.com, oncall@example.com";

    const res = await req("POST", "/v1/admin/ops/test-alert", { token: admin.token });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { recipients: 2, sent: 2 });

    const mail = drainOutbox();
    assert.deepEqual(mail.map((m) => m.to).sort(), ["oncall@example.com", "ops@example.com"]);
    assert.match(mail[0].subject, /测试/);

    await flushAuditWrites();
    const row = await queryOne<{ n: number }>("SELECT COUNT(*) AS n FROM audit_events WHERE event = 'ops.alert_test'");
    assert.equal(Number(row?.n), 1);

    // A second press within a minute is refused and sends nothing.
    const again = await req("POST", "/v1/admin/ops/test-alert", { token: admin.token });
    assert.equal(again.status, 429);
    assert.ok(Number(again.headers.get("Retry-After")) > 0);
    assert.equal(drainOutbox().length, 0);
  });

  test("a non-admin is refused", async () => {
    const plain = await newUserWithToken("alertplain");
    const res = await req("POST", "/v1/admin/ops/test-alert", { token: plain.token });
    assert.equal(res.status, 403);
    assert.equal(drainOutbox().length, 0);
  });
});
