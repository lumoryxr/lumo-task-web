/**
 * Business numbers on /metrics, read from the database when Prometheus
 * scrapes (not on a timer, so there is no background job):
 *
 *   • lumo_ai_quota_used_tokens{scope="month"|"day"}  — the site's public AI
 *     tokens used this UTC month / today (all accounts together);
 *   • lumo_ai_quota_limit_tokens{scope="month"|"day"} — the hard caps those
 *     count against (0 = no cap). Used ÷ limit is the share used;
 *   • lumo_users — accounts that exist now;
 *   • lumo_mcp_connections — AI apps connected over MCP and not disconnected.
 *
 * Event counts (sign-ups, failed sign-ins, lock-outs, IP-limited sign-ups …)
 * are `lumo_audit_events_total{event}` (lib/audit.ts); AI calls, tokens and
 * outcomes are `lumo_ai_*` (lib/aiRequestLog.ts). Alerting on any of these is
 * done outside the app, in Prometheus rules (docs/ops/overview.md).
 *
 * A failed read leaves that series out of the scrape (logged at warn) rather
 * than failing the whole scrape.
 */
import { Gauge } from "prom-client";
import { queryOne } from "../db/client.js";
import { log } from "./logger.js";
import { register } from "./metrics.js";
import { currentDay, currentPeriod, globalDailyLimit, quotaSettings } from "./aiQuota.js";

function readFailed(metric: string, err: unknown): void {
  log("warn", { msg: "metrics.read_failed", metric, error: err instanceof Error ? err.message : String(err) });
}

new Gauge({
  name: "lumo_ai_quota_used_tokens",
  help: "Public AI tokens used by all accounts together, this UTC month (scope=month) or today (scope=day).",
  labelNames: ["scope"] as const,
  registers: [register],
  async collect() {
    this.reset();
    try {
      const now = Date.now();
      const [month, day] = await Promise.all([
        queryOne<{ tokens: number }>("SELECT tokens FROM ai_usage_global WHERE period = :p", { p: currentPeriod(new Date(now)) }),
        queryOne<{ tokens: number }>("SELECT tokens FROM ai_usage_global_daily WHERE day = :d", { d: currentDay(now) }),
      ]);
      this.set({ scope: "month" }, Number(month?.tokens ?? 0));
      this.set({ scope: "day" }, Number(day?.tokens ?? 0));
    } catch (err) {
      readFailed("lumo_ai_quota_used_tokens", err);
    }
  },
});

new Gauge({
  name: "lumo_ai_quota_limit_tokens",
  help: "Hard cap on public AI tokens for all accounts together, per UTC month (scope=month) or day (scope=day); 0 = no cap.",
  labelNames: ["scope"] as const,
  registers: [register],
  collect() {
    this.set({ scope: "month" }, quotaSettings().global);
    this.set({ scope: "day" }, globalDailyLimit());
  },
});

new Gauge({
  name: "lumo_users",
  help: "Accounts that exist now.",
  registers: [register],
  async collect() {
    this.reset();
    try {
      const row = await queryOne<{ n: number }>("SELECT COUNT(*) AS n FROM users");
      this.set(Number(row?.n ?? 0));
    } catch (err) {
      readFailed("lumo_users", err);
    }
  },
});

new Gauge({
  name: "lumo_mcp_connections",
  help: "AI apps connected to Lumo over MCP (grants not ended). Tool calls are lumo_mcp_tool_calls_total.",
  registers: [register],
  async collect() {
    this.reset();
    try {
      const row = await queryOne<{ n: number }>("SELECT COUNT(*) AS n FROM mcp_oauth_grants WHERE revoked_at IS NULL");
      this.set(Number(row?.n ?? 0));
    } catch (err) {
      readFailed("lumo_mcp_connections", err);
    }
  },
});
