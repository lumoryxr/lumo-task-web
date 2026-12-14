import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { cors } from "hono/cors";
import authRoutes from "./routes/auth.js";
import oauthGithubRoutes from "./routes/oauthGithub.js";
import userRoutes from "./routes/user.js";
import accountRoutes from "./routes/account.js";
import tasksRoutes from "./routes/tasks.js";
import peopleRoutes from "./routes/people.js";
import completedRoutes from "./routes/completed.js";
import focusRoutes from "./routes/focus.js";
import settingsRoutes from "./routes/settings.js";
import aiRoutes from "./routes/ai.js";
import adminAiRoutes from "./routes/adminAi.js";
import adminAuditRoutes from "./routes/adminAudit.js";
import adminOpsRoutes from "./routes/adminOps.js";
import storageRoutes from "./routes/storage.js";
import syncRoutes from "./routes/sync.js";
import docsRoutes from "./routes/docs.js";
import oauthServerRoutes from "./routes/oauthServer.js";
import oauthAppsRoutes from "./routes/oauthApps.js";
import mcpRoutes from "./routes/mcp.js";
import habitsRoutes from "./routes/habits.js";
import countdownsRoutes from "./routes/countdowns.js";
import projectsRoutes from "./routes/projects.js";
import { feedbackRoutes, adminFeedbackRoutes } from "./routes/feedback.js";
import { queryOne } from "./db/client.js";
import { log, resolveRequestId, resolveTraceContext, runWithCorrelation } from "./lib/logger.js";
import { bodySizeLimit } from "./lib/bodyLimit.js";
import { metricsMiddleware, registerMetricsRoute } from "./lib/metrics.js";
// Registers the business gauges (AI quota used, users) on /metrics.
import "./lib/businessMetrics.js";
import { STATUS_PAGE_HTML } from "./lib/statusPage.js";
import { checkReadiness } from "./lib/readiness.js";
import { noteClientIp } from "./lib/clientIp.js";
import { isIdUniqueViolation } from "./lib/clientId.js";
import { registerInternalApp } from "./lib/internalApi.js";

const allowedOrigins = (process.env.LUMO_ALLOWED_ORIGINS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const exactOrigins = allowedOrigins.filter((o) => !o.startsWith("."));
const suffixPatterns = allowedOrigins.filter((o) => o.startsWith("."));

/**
 * A local dev server origin: plain http on a loopback host, any port. Parsed,
 * not prefix-matched, so `http://localhost.evil.example` and
 * `http://localhost@evil.example` are not mistaken for localhost.
 */
const LOCAL_DEV_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
function isLocalDevOrigin(origin: string): boolean {
  let u: URL;
  try {
    u = new URL(origin);
  } catch {
    return false;
  }
  return u.protocol === "http:" && LOCAL_DEV_HOSTS.has(u.hostname) && u.origin === origin;
}

type AppVariables = { requestId: string; traceId: string; spanId: string };
export const app = new Hono<{ Variables: AppVariables }>();

// Request correlation + structured access log. Assigns each request a trace id
// (honoring a safe inbound x-request-id), echoes it on the response, and emits
// one JSON line per request so a prod 500 can be traced back to its request.
const QUIET_LOG = process.env.NODE_ENV === "test";
app.use("/*", async (c, next) => {
  const requestId = resolveRequestId(c.req.header("x-request-id"));
  // W3C trace context: continue an inbound traceparent (same trace_id) or start
  // a fresh trace; always mint a new span_id for this hop.
  const tc = resolveTraceContext(c.req.header("traceparent"));
  c.set("requestId", requestId);
  c.set("traceId", tc.traceId);
  c.set("spanId", tc.spanId);
  const start = Date.now();
  if (!QUIET_LOG) noteClientIp(c.req);
  // Run the whole downstream chain inside the correlation scope so every log
  // line it emits (route logs, audit, the error handler) auto-carries trace_id.
  await runWithCorrelation({ requestId, traceId: tc.traceId, spanId: tc.spanId }, () => next());
  c.header("x-request-id", requestId);
  // Echo the trace context so a caller/proxy can correlate; x-trace-id is a
  // convenience mirror of the trace_id for quick lookup. Not secrets.
  c.header("traceparent", tc.traceparent);
  c.header("x-trace-id", tc.traceId);
  if (!QUIET_LOG) {
    log("info", {
      requestId,
      traceId: tc.traceId,
      spanId: tc.spanId,
      method: c.req.method,
      path: c.req.path,
      status: c.res.status,
      durationMs: Date.now() - start,
    });
  }
});

// Record request volume, latency, and concurrency for Prometheus. Placed right
// after the access log so it times the full downstream chain (routes + all
// later middleware). Self-skips the /metrics scrape endpoint.
app.use("/*", metricsMiddleware);

// Baseline security headers on every response (defense-in-depth for the API).
app.use("/*", async (c, next) => {
  await next();
  c.header("X-Content-Type-Options", "nosniff");
  c.header("X-Frame-Options", "DENY");
  c.header("Referrer-Policy", "no-referrer");
  c.header("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
});

app.use(
  "/*",
  cors({
    origin: (origin) => {
      // No Origin header → server-to-server / Electron IPC (safe, no ACAO header added)
      // "null" Origin → Electron file:// renderer; return "null" not wildcard "*"
      if (!origin || origin === "null") return origin || null;
      if (isLocalDevOrigin(origin)) return origin;
      if (exactOrigins.includes(origin)) return origin;
      if (suffixPatterns.some((p) => origin.endsWith(p))) return origin;
      return null;
    },
    // MCP-Protocol-Version: sent by MCP clients on /mcp (browser-based ones need it allowed).
    allowHeaders: ["Content-Type", "Authorization", "MCP-Protocol-Version"],
    allowMethods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    // A browser-based MCP client reads where to sign in from this header on a 401.
    exposeHeaders: ["WWW-Authenticate"],
  })
);

// Reject oversized request bodies at the edge (before JSON parse / Zod). Coarse
// byte-level backstop complementing the per-array count caps on bulk imports.
app.use("/*", bodySizeLimit);

const v1 = new Hono();
v1.route("/auth/github", oauthGithubRoutes);
v1.route("/auth", authRoutes);
v1.route("/account", accountRoutes);
v1.route("/user", userRoutes);
v1.route("/tasks", tasksRoutes);
v1.route("/people", peopleRoutes);
v1.route("/completed", completedRoutes);
v1.route("/focus", focusRoutes);
v1.route("/settings", settingsRoutes);
v1.route("/ai", aiRoutes);
v1.route("/storage", storageRoutes);
v1.route("/sync", syncRoutes);
v1.route("/habits", habitsRoutes);
v1.route("/countdowns", countdownsRoutes);
v1.route("/projects", projectsRoutes);
v1.route("/feedback", feedbackRoutes);
v1.route("/admin/feedback", adminFeedbackRoutes);
v1.route("/admin", adminAiRoutes);
v1.route("/admin", adminAuditRoutes);
v1.route("/admin", adminOpsRoutes);
v1.route("/oauth", oauthAppsRoutes);

app.route("/v1", v1);
app.route("/docs", docsRoutes);
// OAuth 2.1 for AI apps (MCP): /.well-known/*, /oauth/*. See lib/oauthServer.ts.
app.route("/", oauthServerRoutes);
// The MCP endpoint AI apps call with those tokens: /mcp. See routes/mcp.ts.
app.route("/", mcpRoutes);

// Agent tools (built-in AI chat, MCP) call the REST routes in-process through
// this app instead of over a loopback socket. See lib/internalApi.ts.
registerInternalApp(app);

// Liveness: is the process up? Kept shallow (no DB call) because this is what
// Render's healthCheckPath polls — coupling it to the DB would let a transient
// Turso blip restart-loop an otherwise-healthy instance.
app.get("/health", (c) => c.json({ ok: true }));

// Prometheus scrape endpoint (GET /metrics). Off unless LUMO_METRICS_TOKEN is
// set; when set, requires a matching Bearer token. See docs/ops/overview.md.
registerMetricsRoute(app);

// Readiness: can the process actually serve (DB reachable)? For load-balancer
// draining / external monitoring — returns 503 when the DB is unreachable.
//
// The probe is bounded (see lib/readiness.ts): an unreachable database does not
// refuse the connection, it hangs, and a readiness endpoint that hangs is worse
// than useless — the balancer sees a timeout instead of a clean "drain me" and
// keeps routing user traffic here in the meantime. Losing the race is reported
// as down, promptly.
app.get("/ready", async (c) => {
  const result = await checkReadiness(() => queryOne("SELECT 1 AS ok"));
  if (result.ok) return c.json({ ok: true, db: "up" });
  log("error", {
    msg: "ready: db check failed",
    requestId: c.get("requestId"),
    error: result.error,
  });
  return c.json({ ok: false, db: "down" }, 503);
});

// Public status page (#473): a lightweight, dependency-free HTML page that polls
// /health + /ready from the same origin and renders a plain "is it up?" answer —
// the honest MVP status page from docs/ops/runbook.md, no external account needed.
// Unauthenticated like /health; served BY the backend, so it reports a degraded
// DB while the process is up (full outage detection = the uptime monitor, #471).
app.get("/status", (c) => c.html(STATUS_PAGE_HTML));

app.onError((err, c) => {
  // Hono raises HTTPException for client-side faults detected before/within a
  // route handler — most importantly a malformed JSON body, which the validator
  // throws as HTTPException(400). Honor its (client-error) status so a bad
  // request can never masquerade as a 5xx outage, normalized into our standard
  // { error: { code, message } } envelope. Our own routes never throw
  // HTTPException (they return via httpError), so this only catches framework
  // parse errors. A 5xx HTTPException is a real server fault — fall through to
  // the logged generic 500 below rather than relaying its internal message.
  if (err instanceof HTTPException && err.status < 500) {
    const isBadJson = err.status === 400 && /malformed json/i.test(err.message);
    const code = isBadJson ? "INVALID_JSON" : err.status === 400 ? "BAD_REQUEST" : "HTTP_ERROR";
    const message = isBadJson ? "Malformed JSON body" : err.message;
    return c.json({ error: { code, message } }, err.status);
  }
  // Two creates raced with the same client-chosen id: the loser is a client
  // conflict, not an outage (the normal path answers 409 before inserting).
  if (isIdUniqueViolation(err)) {
    return c.json(
      { error: { code: "ID_TAKEN", message: "This id is already used by another record. Create it without an id, or with a new one." } },
      409,
    );
  }
  // Real server fault — log it with the request id (and stack, server-side only)
  // and hand the id back to the caller so a user-reported error is traceable to
  // this exact request in the logs, without leaking the internal message.
  const requestId = c.get("requestId");
  log("error", {
    requestId,
    msg: err?.message ?? String(err),
    stack: err?.stack,
    method: c.req.method,
    path: c.req.path,
  });
  return c.json(
    { error: { code: "INTERNAL_ERROR", message: "Internal server error", requestId } },
    500
  );
});
