# Logging & Audit (Backend)

Production-grade, structured logging for the Lumo backend. Every log line is a
single JSON object (one per line, "JSON-lines") so an aggregator — Datadog, Loki,
CloudWatch Logs, Better Stack, … — can index fields instead of scraping text.

## The one seam

All backend logging goes through `backend/src/lib/logger.ts`:

```ts
import { log } from "../lib/logger.js";
log("info", { requestId, route: "GET /v1/user", msg: "…" });
```

Routes and middleware call `log(...)` rather than `console.*`. The audit helper
(`lib/audit.ts`) is a thin wrapper over the same seam. Only a few intentional
`console.error` calls remain: fatal boot failures in `index.ts` that must print
before the process exits, regardless of log level.

## Line schema

Every line carries a base envelope plus the caller's fields:

| Field     | Meaning                                                        |
|-----------|----------------------------------------------------------------|
| `level`   | `debug` \| `info` \| `warn` \| `error`                         |
| `ts`      | ISO-8601 UTC timestamp                                          |
| `service` | `lumo-backend`                                                 |
| `env`     | `NODE_ENV` (`production` / `development` / `test`)             |
| `version` | `LUMO_VERSION` (default `1.0.0`)                                |
| `requestId` | Per-request correlation id (auto, from the request scope)    |
| `traceId` | W3C trace id, 32 hex (auto, from the request scope)            |
| `spanId`  | W3C span id for this hop, 16 hex (auto, from the request scope) |
| …fields   | caller-supplied (e.g. `route`, `status`, `msg`)                |

`error`-level lines go to **stderr**; everything else to **stdout**.

`requestId`/`traceId`/`spanId` are injected automatically on **every** line
emitted during a request via an `AsyncLocalStorage` scope set in the correlation
middleware — routes and `audit()` don't pass them by hand. An explicitly-passed
field of the same name still wins.

### Request access log
The correlation middleware (`app.ts`) emits one line per request:
`{ level:"info", requestId, traceId, spanId, method, path, status, durationMs }`.
It is suppressed under `NODE_ENV=test` to keep test output clean.

### Error log
`app.onError` logs unhandled faults with the `requestId`, method, path, message,
and server-side stack, and returns the same `requestId` to the caller — so a
user-reported error is traceable to one request without leaking internals.

## Correlation

Each request gets a trace id: a safe inbound `x-request-id` is honored, otherwise
one is generated. It is echoed on the response `x-request-id` header and attached
to the request/error logs. Route handlers read it with `c.get("requestId")` and
should include it when logging inside a `catch`.

## Levels & verbosity

Controlled by `LUMO_LOG_LEVEL` (read per-call, so it can be changed without a
code change): `debug` | `info` (default) | `warn` | `error` | `silent`. A line is
emitted only when its level is at or above the configured threshold. `silent`
suppresses everything (use sparingly — it also hides errors).

## Secret redaction (mandatory backstop)

Before serialization, any field whose **key** looks like a credential is replaced
with `[REDACTED]`, recursively, at every depth. Matched (case-insensitive,
substring): `password`, `token`, `secret`, `api_key`/`apiKey`, `authorization`,
`cookie`, `credential`, `refresh`, `private_key`, `session_id`, and similar.

This is a backstop, not the primary control — **still never pass secrets to the
logger.** It exists so a careless `log("info", { authorization })` cannot leak a
bearer token into the log stream. A test (`api/logger.test.ts`) asserts a planted
secret never reaches the emitted line.

> PII note: audit lines intentionally include `email` and `ip` for security
> forensics; these are **not** redacted. If a compliance regime requires masking
> them, extend the redaction key list (or hash the values) — the single seam
> makes that a one-file change.

## Audit log

Security-relevant events are logged via `audit(event, fields)`, which emits a
normal log line tagged `category: "audit"` and `audit: "<event>"` (plus the base
envelope). Grep/alert on `category:"audit"`.

Every event except `auth.refresh.ok` (one per token refresh, too noisy) is also
written to the **`audit_events` table** (`backend/src/lib/auditStore.ts`), so it
outlives the platform's log retention and admins can look it up in the app:

- `GET /v1/admin/audit` (admins only, `LUMO_ADMIN_EMAILS`): newest first, filter
  by `event` (exact, or a prefix ending in `.` such as `admin.`), `userId` (who
  did it or, for admin actions, whom it was done to) and `ip`; page with
  `before=<nextCursor>`, `limit` 1–200 (default 50).
- Columns: `ts`, `event`, `user_id` (who), `target_user_id` (whom, admin
  actions), `ip`, `request_id` (matches the request's log lines), and
  `details_json` (the other fields after key-based redaction, at most 1000
  characters, else `{"truncated":true}`).
- **Email addresses are never stored or logged in clear.** An `email` field is
  replaced by `emailHash`, an HMAC keyed from `LUMO_ENCRYPTION_KEY`
  (case-insensitive), in both the log line and the table.
- Kept `LUMO_AUDIT_RETENTION_DAYS` days (default 180); older rows are deleted at
  boot and once a day. `LUMO_AUDIT_DB=0` turns the table writes off.
- A write never blocks or fails the request; a failed write logs
  `audit.persist_failed` at warn.

Current audit events:

| Event                                  | When                                        |
|----------------------------------------|---------------------------------------------|
| `auth.register`                        | Account created                             |
| `auth.signin.ok` / `auth.signin.fail`  | Sign-in success / failure (with reason)     |
| `auth.signin.locked`                   | Sign-in refused: too many failures for that username (`LUMO_LOGIN_FAIL_LIMIT`) |
| `auth.signout`                         | Sign-out                                    |
| `auth.refresh.ok` / `auth.refresh.fail`| Refresh-token rotation success / failure    |
| `auth.password_change` / `…​.fail`      | Password change success / wrong current pw  |
| `auth.password_reset.request`          | Reset requested for a known email           |
| `auth.password_reset.request_unknown`  | Reset requested for an unknown email        |
| `auth.password_reset.ok` / `…​.fail`    | Reset completed / invalid-or-expired token  |
| `auth.register.ip_limited` / `auth.github.register_ip_limited` | Sign-up refused: this IP's daily new-account cap |
| `account.deleted`                      | Account deleted (with the re-auth `method`) |
| `account.delete.reauth_failed`         | Delete refused: wrong password/code/GitHub  |
| `account.reauth_code.sent`             | Delete-confirmation code emailed            |
| `settings.ai_key.set`                  | Own AI key saved (`provider`, `replaced`); never the key |
| `settings.ai_key.removed`              | Own AI key removed (`reason`: `deleted` or `base_url_changed`) |
| `settings.ai_base_url.changed`         | AI base URL changed (`to`: origin + path, or `default`) |
| `settings.ai_provider.changed`         | AI provider switched (`from`, `to`)         |
| `admin.ai_quota.set` / `.reset` / `.grant` | Admin changed an account's AI quota (`userId` = admin, `targetUserId`) |
| `admin.feedback.updated`               | Admin changed a feedback item's status or reply |

Plus the `account.*` email/identity/GitHub events and the `auth.github.*`
events emitted by `routes/account.ts` and `routes/oauthGithub.ts`.

Pass identifiers only (`userId`, `targetUserId`, `email`, `ip`) — never secrets.
Avoid field names containing `token`, `key`, `secret` or `password`: the
redactor masks them (that is why the quota events say `monthlyLimit` and
`grantAmount`).

## AI request log

Every AI model call made through `callModel` (lib/aiQuota.ts), including the
ones a quota refused before the model was reached, is recorded by
`lib/aiRequestLog.ts`: a row in `ai_requests` (user, `source` system/own,
provider, model, `feature`, `outcome` ok/error/timeout/quota, input/output and
charged tokens, latency, provider HTTP status on errors, quota scope on
refusals, request id) and the `lumo_ai_*` Prometheus series (see
docs/ops/overview.md). **No prompt or answer text is stored.** Rows are kept
`LUMO_AI_REQUEST_RETENTION_DAYS` (default 90), deleted with the account, and
summarised for admins by `GET /v1/admin/ops/overview`. `LUMO_AI_REQUEST_LOG=0`
turns the rows off. A failed write logs `ai_request.persist_failed` at warn.

Old `audit_events` and `ai_requests` rows are deleted at boot and once a day
(`lib/retention.ts`; logs `retention.pruned` / `retention.prune_failed`).

## Alerts (hourly checks)

`lib/alerts.ts` runs once an hour (first run 5 minutes after boot;
`LUMO_ALERTS=0` turns it off) and emails `LUMO_ALERT_EMAILS` (else
`LUMO_ADMIN_EMAILS`) through the normal mail setup. To check that alerts
arrive, an admin can send a test one with `POST /v1/admin/ops/test-alert`
(at most once a minute; logged as `alert.test_sent`, audited as
`ops.alert_test`). Conditions and their
thresholds:

| Alert key | When | Sent again |
|-----------|------|------------|
| `quota.month.{50,80,95}:<period>` | Site's public AI tokens this month pass 50/80/95% of `LUMO_AI_GLOBAL_MONTHLY_TOKENS` | once per month per threshold |
| `quota.day.{80,100}:<day>` | Today's site-wide cap 80% used / used up | once per day per threshold |
| `ai.user_spike:<userId>` | One account ≥ `LUMO_ALERT_USER_HOURLY_TOKENS` (100,000) tokens or ≥ `LUMO_ALERT_USER_HOURLY_REFUSALS` (30) quota refusals in the last hour | after 6 h |
| `auth.signup_spike` | ≥ `LUMO_ALERT_SIGNUPS_PER_HOUR` (30) sign-ups in the last hour | after 6 h |
| `auth.signup_ip_limited` | ≥ `LUMO_ALERT_SIGNUP_IP_LIMITED_PER_HOUR` (5) sign-ups refused per IP | after 6 h |
| `auth.signin_failures` | ≥ `LUMO_ALERT_SIGNIN_FAILURES_PER_HOUR` (100) failed sign-ins | after 6 h |
| `ai.error_rate` | Site-model calls failing or timing out ≥ `LUMO_ALERT_AI_ERROR_RATE_PERCENT` (25%) with ≥ `LUMO_ALERT_AI_MIN_CALLS` (10) calls | after 3 h |
| `http.5xx` | ≥ `LUMO_ALERT_5XX_COUNT` (10) 5xx answers and ≥ `LUMO_ALERT_5XX_PERCENT` (5%) since the previous check (this process) | after 3 h |

A threshold set to `0` turns that check off. Sent keys are kept in
`alert_state`. Every alert is logged as `alert.fired` (warn) and recorded as
the audit event `ops.alert`, so it is on record even when mail can't be sent
(`alert.email_failed`, `alert.no_recipients`). New alerts found in the same run
go out as one email.

## Configuration

| Env var           | Default        | Purpose                              |
|-------------------|----------------|--------------------------------------|
| `LUMO_LOG_LEVEL`  | `info`         | Minimum level to emit; `silent` = off|
| `LUMO_VERSION`    | `1.0.0`        | Stamped on every line as `version`   |
| `LUMO_LOG_FILE`   | *(unset)*      | If set, also append every emitted line to this file |
| `LUMO_AUDIT_RETENTION_DAYS` | `180` | Days audit events are kept in `audit_events` |
| `LUMO_AUDIT_DB`   | *(on)*         | `0` = audit events go to the log stream only |
| `LUMO_AI_REQUEST_RETENTION_DAYS` | `90` | Days AI call rows are kept in `ai_requests` |
| `LUMO_AI_REQUEST_LOG` | *(on)*     | `0` = no `ai_requests` rows (metrics stay) |

## Local file sink (self-hosted / VPS)

Set `LUMO_LOG_FILE=/var/log/lumo/backend.log` to **also** append every emitted
line to that file, in addition to stdout/stderr. This is the zero-dependency
option for a self-hosted VPS deployment that keeps logs on disk instead of
shipping them to a hosted aggregator (no Sentry / third-party log service
required).

- The file receives the **same lines** the console does: the `LUMO_LOG_LEVEL`
  filter and secret redaction are applied first, so `LUMO_LOG_FILE` never
  captures more than the console (and never a raw secret).
- The parent directory is created on first write if missing.
- A write failure (bad path, full disk, permissions) **disables the sink** and
  prints a one-time `{"msg":"log file sink disabled",…}` line to stderr — it
  never throws into a request handler, so a misconfigured path degrades to
  "console-only", never a crash.
- Rotate it with the OS: point `logrotate` (or systemd's `journald` if you run
  the service under systemd and log to stdout instead) at the file. The process
  reopens the path lazily, so `copytruncate` works.

Example (systemd unit): `Environment=LUMO_LOG_FILE=/var/log/lumo/backend.log`.

## Shipping to an aggregator

The process logs to stdout/stderr; the platform collects them:

- **Render**: captured automatically; add a Log Stream to forward to a provider.
- **Docker/K8s**: the stdout JSON is picked up by the node agent / sidecar.
- **Self-hosted VPS**: use `LUMO_LOG_FILE` (above) and/or systemd `journald`.
- Point your collector at the JSON-lines format and index `level`, `requestId`,
  `route`, `status`, `durationMs`, and `category` for dashboards and alerts.
```

## AI provider calls

The AI client logs `llm.request` and `llm.done` at `debug`, and `llm.error` at
`warn` with the HTTP status, the URL's origin and path (never its query) and the
provider's error body after `scrubSecrets` (`backend/src/lib/secretScrub.ts`):
the API key that was sent, its last characters, `sk-…`/`AIza…` shapes, Bearer
tokens and long token-like runs are replaced with `[REDACTED]`, and the body is
cut to 300 characters. The same scrubbed text is the Error message that route
handlers log.

## Startup warnings

With `NODE_ENV=production` the server logs `startup.config_warning` once per boot
for settings that weaken it without stopping it: `LUMO_APP_BASE_URL` unset, or
`LUMO_ALLOW_PRIVATE_OUTBOUND=1`.
