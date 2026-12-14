/**
 * Hourly checks and email alerts (巡检与告警).
 *
 * Once an hour the server looks at its own numbers and emails the operators
 * when something needs a look:
 *   • the site's public AI quota this month passing 50%, 80% and 95%, and
 *     today's site-wide AI cap passing 80% and 100%;
 *   • one account burning tokens fast, or hitting its quota over and over;
 *   • a burst of sign-ups, of sign-ups refused per IP, or of failed sign-ins;
 *   • the AI provider failing (error/timeout rate);
 *   • the server answering 5xx.
 *
 * Each alert has a key and is sent once per key (quota thresholds once per
 * month or day, the rest at most once per cool-down), tracked in
 * `alert_state`, so a lasting problem doesn't mail every hour. Every alert is
 * also logged at warn (`alert.fired`) and written to the audit log
 * (`ops.alert`), so it is on record even when no email can be sent.
 *
 * Recipients: LUMO_ALERT_EMAILS, else LUMO_ADMIN_EMAILS. Sending uses the same
 * mail setup as the rest of the app (LUMO_EMAIL_PROVIDER=resend …).
 * LUMO_ALERTS=0 turns the job off. Thresholds: see `alertThresholds()`.
 */
import { execute, query, queryOne } from "../db/client.js";
import { log } from "./logger.js";
import { audit } from "./audit.js";
import { sendEmail } from "./email.js";
import { adminEmailAllowlist } from "./admin.js";
import { httpTotalsSnapshot } from "./metrics.js";
import { currentDay, currentPeriod, globalDailyLimit, quotaSettings } from "./aiQuota.js";

const HOUR = 3_600_000;

export interface Alert {
  key: string;
  /** Seconds before the same key may be sent again; null = once ever (key holds the period). */
  cooldownSec: number | null;
  severity: "warning" | "critical";
  title: string;
  detail: string;
  targetUserId?: string;
}

function envInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

export function alertThresholds() {
  return {
    /** Tokens one account may use in an hour before it is reported. */
    userHourlyTokens: envInt("LUMO_ALERT_USER_HOURLY_TOKENS", 100_000),
    /** Quota refusals for one account in an hour before it is reported. */
    userHourlyQuotaRefusals: envInt("LUMO_ALERT_USER_HOURLY_REFUSALS", 30),
    signupsPerHour: envInt("LUMO_ALERT_SIGNUPS_PER_HOUR", 30),
    signupIpLimitedPerHour: envInt("LUMO_ALERT_SIGNUP_IP_LIMITED_PER_HOUR", 5),
    signinFailuresPerHour: envInt("LUMO_ALERT_SIGNIN_FAILURES_PER_HOUR", 100),
    /** AI error + timeout share (percent) of calls that reached the model. */
    aiErrorRatePercent: envInt("LUMO_ALERT_AI_ERROR_RATE_PERCENT", 25),
    aiMinCalls: envInt("LUMO_ALERT_AI_MIN_CALLS", 10),
    /** 5xx answers since the last check, and their share (percent). */
    serverErrors: envInt("LUMO_ALERT_5XX_COUNT", 10),
    serverErrorPercent: envInt("LUMO_ALERT_5XX_PERCENT", 5),
  };
}

export function alertRecipients(): string[] {
  const own = (process.env.LUMO_ALERT_EMAILS ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return own.length > 0 ? own : [...adminEmailAllowlist()];
}

const fmt = (n: number) => n.toLocaleString("en-US");
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : 0);

let lastHttp: { requests: number; serverErrors: number } | null = null;

/** Tests only. */
export function __resetAlertStateForTests(): void {
  lastHttp = null;
  lastTestAlertAt = 0;
}

/** Everything that is wrong right now (before de-duplication). */
export async function collectAlerts(now: number = Date.now()): Promise<Alert[]> {
  const t = alertThresholds();
  const alerts: Alert[] = [];
  const since = new Date(now - HOUR).toISOString();
  const period = currentPeriod(new Date(now));
  const day = currentDay(now);

  // ── Site-wide AI quota ────────────────────────────────────────────────────
  const [monthRow, dayRow] = await Promise.all([
    queryOne<{ tokens: number }>("SELECT tokens FROM ai_usage_global WHERE period = :p", { p: period }),
    queryOne<{ tokens: number }>("SELECT tokens FROM ai_usage_global_daily WHERE day = :d", { d: day }),
  ]);
  const monthUsed = Number(monthRow?.tokens ?? 0);
  const monthLimit = quotaSettings().global;
  if (monthLimit > 0) {
    const share = monthUsed / monthLimit;
    const hit = [95, 80, 50].find((p) => share * 100 >= p);
    if (hit) {
      alerts.push({
        key: `quota.month.${hit}:${period}`,
        cooldownSec: null,
        severity: hit >= 95 ? "critical" : "warning",
        title: `本月全站 AI 额度已用 ${hit}%`,
        detail: `${period} 已用 ${fmt(monthUsed)} / ${fmt(monthLimit)} tokens（${pct(monthUsed, monthLimit)}%）。用完后所有人的公共 AI 都会停到下个月 1 号（UTC）。`,
      });
    }
  }
  const dayUsed = Number(dayRow?.tokens ?? 0);
  const dayLimit = globalDailyLimit();
  if (dayLimit > 0) {
    const share = dayUsed / dayLimit;
    const hit = share >= 1 ? 100 : share >= 0.8 ? 80 : null;
    if (hit) {
      alerts.push({
        key: `quota.day.${hit}:${day}`,
        cooldownSec: null,
        severity: hit === 100 ? "critical" : "warning",
        title: hit === 100 ? "今天的全站 AI 上限已用完" : "今天的全站 AI 上限已用 80%",
        detail: `${day} 已用 ${fmt(dayUsed)} / ${fmt(dayLimit)} tokens（${pct(dayUsed, dayLimit)}%）。用完后今天剩下的时间公共 AI 停用，00:00 UTC 恢复。`,
      });
    }
  }

  // ── One account using a lot ───────────────────────────────────────────────
  const heavy = await query<{ user_id: string; username: string | null; tok: number; q: number; c: number }>(
    `SELECT r.user_id, u.username AS username, COUNT(*) AS c,
            SUM(r.input_tokens + r.output_tokens) AS tok, SUM(r.outcome = 'quota') AS q
       FROM ai_requests r LEFT JOIN users u ON u.id = r.user_id
      WHERE r.ts >= :since
      GROUP BY r.user_id
     HAVING SUM(r.input_tokens + r.output_tokens) >= :tok OR SUM(r.outcome = 'quota') >= :q
      ORDER BY tok DESC
      LIMIT 10`,
    { since, tok: t.userHourlyTokens || Number.MAX_SAFE_INTEGER, q: t.userHourlyQuotaRefusals || Number.MAX_SAFE_INTEGER },
  );
  for (const h of heavy) {
    const who = h.username ? `${h.username}（${h.user_id}）` : h.user_id;
    alerts.push({
      key: `ai.user_spike:${h.user_id}`,
      cooldownSec: 6 * 3600,
      severity: "warning",
      title: `一个账号一小时内 AI 用量异常：${h.username ?? h.user_id}`,
      detail: `${who} 过去一小时 ${fmt(Number(h.c))} 次调用、${fmt(Number(h.tok))} tokens、被额度拒绝 ${fmt(Number(h.q))} 次。可以在 设置 → AI → 所有人的用量 里看这个账号，必要时调低它的额度。`,
      targetUserId: h.user_id,
    });
  }

  // ── Sign-ups and sign-ins ─────────────────────────────────────────────────
  const events = await query<{ event: string; c: number }>(
    `SELECT event, COUNT(*) AS c FROM audit_events
      WHERE ts >= :since AND event IN ('auth.register', 'auth.github.register', 'auth.register.ip_limited',
        'auth.github.register_ip_limited', 'auth.signin.fail', 'auth.signin.locked')
      GROUP BY event`,
    { since },
  );
  const ev = new Map(events.map((e) => [e.event, Number(e.c)]));
  const signups = (ev.get("auth.register") ?? 0) + (ev.get("auth.github.register") ?? 0);
  const ipLimited = (ev.get("auth.register.ip_limited") ?? 0) + (ev.get("auth.github.register_ip_limited") ?? 0);
  const signinFails = ev.get("auth.signin.fail") ?? 0;
  if (t.signupsPerHour > 0 && signups >= t.signupsPerHour) {
    alerts.push({
      key: "auth.signup_spike",
      cooldownSec: 6 * 3600,
      severity: "warning",
      title: `一小时内新注册 ${signups} 个账号`,
      detail: `过去一小时新注册 ${fmt(signups)} 个账号（阈值 ${t.signupsPerHour}）。如果不是推广带来的，可能有人在批量注册。可以在 GET /v1/admin/audit?event=auth. 里按 IP 看。`,
    });
  }
  if (t.signupIpLimitedPerHour > 0 && ipLimited >= t.signupIpLimitedPerHour) {
    alerts.push({
      key: "auth.signup_ip_limited",
      cooldownSec: 6 * 3600,
      severity: "warning",
      title: `一小时内 ${ipLimited} 次注册被单 IP 上限挡下`,
      detail: `过去一小时有 ${fmt(ipLimited)} 次注册因为同一网络当天注册太多被拒。通常说明有人在脚本批量注册。`,
    });
  }
  if (t.signinFailuresPerHour > 0 && signinFails >= t.signinFailuresPerHour) {
    alerts.push({
      key: "auth.signin_failures",
      cooldownSec: 6 * 3600,
      severity: "warning",
      title: `一小时内 ${signinFails} 次登录失败`,
      detail: `过去一小时登录失败 ${fmt(signinFails)} 次，被锁 ${fmt(ev.get("auth.signin.locked") ?? 0)} 次。可能有人在撞库或猜密码。`,
    });
  }

  // ── AI provider health ────────────────────────────────────────────────────
  const ai = await queryOne<{ reached: number; bad: number }>(
    `SELECT SUM(outcome IN ('ok', 'error', 'timeout')) AS reached, SUM(outcome IN ('error', 'timeout')) AS bad
       FROM ai_requests WHERE ts >= :since AND source = 'system'`,
    { since },
  );
  const reached = Number(ai?.reached ?? 0);
  const bad = Number(ai?.bad ?? 0);
  if (reached >= Math.max(1, t.aiMinCalls) && t.aiErrorRatePercent > 0 && (bad / reached) * 100 >= t.aiErrorRatePercent) {
    alerts.push({
      key: "ai.error_rate",
      cooldownSec: 3 * 3600,
      severity: "critical",
      title: `公共 AI 出错率 ${pct(bad, reached)}%`,
      detail: `过去一小时网站自己的模型调用 ${fmt(reached)} 次，失败或超时 ${fmt(bad)} 次。检查模型服务商的状态和 LUMO_AI_KEY / LUMO_AI_BASE_URL。`,
    });
  }

  // ── Server errors (since the previous check, this process only) ───────────
  const http = httpTotalsSnapshot();
  if (lastHttp && http.requests >= lastHttp.requests) {
    const reqs = http.requests - lastHttp.requests;
    const errs = http.serverErrors - lastHttp.serverErrors;
    if (t.serverErrors > 0 && errs >= t.serverErrors && pct(errs, reqs) >= t.serverErrorPercent) {
      alerts.push({
        key: "http.5xx",
        cooldownSec: 3 * 3600,
        severity: "critical",
        title: `服务器返回 5xx ${errs} 次`,
        detail: `上次巡检以来 ${fmt(reqs)} 个请求里有 ${fmt(errs)} 个 5xx（${pct(errs, reqs)}%）。在 Render 日志里搜 "level":"error"。`,
      });
    }
  }
  lastHttp = http;

  return alerts;
}

/** Keep the alerts not sent yet (or past their cool-down) and mark them sent. */
async function claimNew(alerts: Alert[], now: number): Promise<Alert[]> {
  const fresh: Alert[] = [];
  for (const a of alerts) {
    const row = await queryOne<{ sent_at: string }>("SELECT sent_at FROM alert_state WHERE key = :k", { k: a.key });
    if (row) {
      if (a.cooldownSec === null) continue;
      if (now - Date.parse(row.sent_at) < a.cooldownSec * 1000) continue;
    }
    await execute(
      `INSERT INTO alert_state (key, sent_at) VALUES (:k, :t)
       ON CONFLICT(key) DO UPDATE SET sent_at = excluded.sent_at`,
      { k: a.key, t: new Date(now).toISOString() },
    );
    fresh.push(a);
  }
  return fresh;
}

export function renderAlertEmail(alerts: Alert[], now: number): { subject: string; text: string } {
  const critical = alerts.some((a) => a.severity === "critical");
  const subject =
    alerts.length === 1
      ? `[Lumo ${critical ? "严重" : "告警"}] ${alerts[0].title}`
      : `[Lumo ${critical ? "严重" : "告警"}] ${alerts.length} 件事需要看一下`;
  const lines = alerts.map((a, i) => `${i + 1}. ${a.severity === "critical" ? "【严重】" : ""}${a.title}\n   ${a.detail}`);
  const text =
    `Lumo 后台每小时巡检发现：\n\n${lines.join("\n\n")}\n\n` +
    `巡检时间：${new Date(now).toISOString()}\n` +
    `同一件事在冷却时间内不会重复发；额度提醒每个周期只发一次。\n` +
    `运营总览：GET /v1/admin/ops/overview；审计日志：GET /v1/admin/audit。`;
  return { subject, text };
}

/** One check: collect, de-duplicate, log, audit and email. Returns what was sent. */
export async function runAlertCheck(now: number = Date.now()): Promise<Alert[]> {
  const fresh = await claimNew(await collectAlerts(now), now);
  if (fresh.length === 0) return [];
  for (const a of fresh) {
    log("warn", { msg: "alert.fired", alert: a.key, severity: a.severity, title: a.title });
    audit("ops.alert", { alert: a.key, severity: a.severity, ...(a.targetUserId ? { targetUserId: a.targetUserId } : {}) });
  }
  const to = alertRecipients();
  if (to.length === 0) {
    log("warn", { msg: "alert.no_recipients", hint: "set LUMO_ALERT_EMAILS or LUMO_ADMIN_EMAILS" });
    return fresh;
  }
  const { subject, text } = renderAlertEmail(fresh, now);
  for (const addr of to) {
    const sent = await sendEmail({ to: addr, subject, text }).catch(() => false);
    if (!sent) log("warn", { msg: "alert.email_failed", alerts: fresh.length });
  }
  return fresh;
}

/** Shortest gap between two test alerts, so the button can't be used to spam the inbox. */
const TEST_ALERT_GAP_MS = 60_000;
let lastTestAlertAt = 0;

export type TestAlertResult =
  | { ok: true; recipients: number; sent: number }
  | { ok: false; retryAfterSec: number };

/**
 * Email one test alert to the alert recipients through the same path as real
 * alerts (an admin's "send a test alert" button). Logged and audited; at most
 * once a minute per process.
 */
export async function sendTestAlert(byUserId: string, now: number = Date.now()): Promise<TestAlertResult> {
  const wait = lastTestAlertAt + TEST_ALERT_GAP_MS - now;
  if (wait > 0) return { ok: false, retryAfterSec: Math.ceil(wait / 1000) };
  lastTestAlertAt = now;

  const to = alertRecipients();
  const subject = "[Lumo 测试] 告警邮件能收到";
  const text =
    `这是一封测试告警，由管理员在 Lumo 后台手动发出。\n\n` +
    `收到它说明每小时巡检的告警邮件能送到这个邮箱，不用做别的。\n\n` +
    `发送时间：${new Date(now).toISOString()}`;
  let sent = 0;
  for (const addr of to) {
    if (await sendEmail({ to: addr, subject, text }).catch(() => false)) sent += 1;
  }
  log("info", { msg: "alert.test_sent", recipients: to.length, sent });
  audit("ops.alert_test", { userId: byUserId, recipients: to.length, sent });
  return { ok: true, recipients: to.length, sent };
}

const CHECK_EVERY_MS = HOUR;
const FIRST_CHECK_AFTER_MS = 5 * 60_000;

/** Run the check every hour (first one 5 minutes after boot). Never keeps the process alive. */
export function startAlertChecks(): { stop: () => void } | null {
  if (process.env.LUMO_ALERTS === "0") return null;
  const run = () =>
    void runAlertCheck().catch((err: unknown) =>
      log("warn", { msg: "alert.check_failed", error: err instanceof Error ? err.message : String(err) }),
    );
  // Record the HTTP baseline now, so the first check has something to compare.
  lastHttp = httpTotalsSnapshot();
  const first = setTimeout(run, FIRST_CHECK_AFTER_MS);
  first.unref();
  const timer = setInterval(run, CHECK_EVERY_MS);
  timer.unref();
  return {
    stop: () => {
      clearTimeout(first);
      clearInterval(timer);
    },
  };
}
