# Changelog

All notable changes to the lumo-task-web project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed
- fix(ops): **the web app's address now follows `LUMO_ALLOWED_ORIGINS`, and a wrong one is flagged at boot.** Where an AI app's sign-in (`/oauth/authorize`), GitHub sign-in and emailed links send the browser was taken only from `LUMO_APP_BASE_URL`; set to the marketing site, it sent people there instead of the web app. Now, when `LUMO_APP_BASE_URL` is empty, the first full origin in `LUMO_ALLOWED_ORIGINS` is used (suffix patterns and entries with a path are skipped), so moving the web app to a new domain is one edit. `LUMO_APP_BASE_URL` still overrides it; in production the server now warns at boot when it is not among `LUMO_ALLOWED_ORIGINS`, and the "not set" warning only fires when neither gives an address. New `configuredWebOrigin()` in `lib/appBaseUrl.ts`. No new setting.

### Added
- feat(mcp): **AI apps can use Lumo over MCP at `/mcp`.** Claude, ChatGPT, Cursor, Claude Code and other MCP clients connect to `https://<api host>/mcp` (Streamable HTTP, stateless, plain JSON; `initialize`, `ping`, `tools/list`, `tools/call`; notifications 202; `GET`/`DELETE` 405; protocol versions 2025-11-25, 2025-06-18, 2025-03-26) with an access token from Lumo's OAuth server. Without one the answer is 401 with `WWW-Authenticate: Bearer resource_metadata=…`. 17 tools, the same ones and the same executor as the pet chat (`lib/mcpTools.ts` picks them): 6 read tools for every connection, 11 change tools only for a connection allowed to read and change, `delete_task`/`delete_person` marked destructive. `classify_tasks` is left out because it would spend the user's Lumo AI quota; MCP calls never do. Arguments are checked against each tool's schema before anything runs, and booleans/numbers from clients are read as the strings the executor expects. Per connection: 60 calls and 20 changes a minute. New `/metrics` series `lumo_mcp_tool_calls_total{tool,result}` and `lumo_mcp_connections`; each change is audited as `mcp.tool.write` (tool and result only). CORS allows the `MCP-Protocol-Version` header and exposes `WWW-Authenticate`. Contract in `packages/contracts/src/mcp.ts`; how to connect each app in docs/api/mcp.md. No new dependency and no new setting.
- feat(web): **AI apps ask on a consent page, and Account lists the connected ones.** New page `#/oauth/consent?request=…` (where `/oauth/authorize` sends the browser): it names the app (marked as self-declared) and the host it returns to, the signed-in account, and lets the user allow read only or read and write (write only when the app asked for it; default is what it asked for) or deny, then goes back to the app. A visitor who isn't signed in is sent to sign in first and comes back to the page afterwards (the request id is kept in sessionStorage for 15 minutes, only ids shaped like `lumo_ar_…`). Account gets a "Connected AI apps" section on the web: the MCP address to copy, each connected app with its access, when it was connected and last used, and Disconnect (with a confirm). Uses the existing `/v1/oauth/*` endpoints; no backend change.
- feat(auth): **Lumo is now an OAuth 2.1 authorization server for AI apps (groundwork for MCP).** New public endpoints at the root: `/.well-known/oauth-protected-resource` (also `/…/mcp`), `/.well-known/oauth-authorization-server`, `POST /oauth/register` (open Dynamic Client Registration; https, loopback http or an app scheme such as `cursor://` as redirect; 20 per IP per hour; a client unused for 30 days with no connection is removed), `GET /oauth/authorize` (PKCE S256 only; checks client, redirect URI and `resource`; sends the browser to the web app's consent page `#/oauth/consent?request=…`), `POST /oauth/token` (form-encoded; authorization code and rotating refresh; access token 1 hour, refresh 30 days) and `POST /oauth/revoke`. Errors there use the OAuth shape `{ error, error_description }`. Signed-in endpoints back the web app: `GET /v1/oauth/requests/:id`, `POST /v1/oauth/requests/:id/decision` (allow read only, or read and write; new error `ACCESS_EXCEEDS_REQUEST`), `GET /v1/oauth/grants` and `DELETE /v1/oauth/grants/:id`. Scopes are `lumo.read` and `lumo.write`. Every secret is stored as a SHA-256 hash; tokens are opaque (`lumo_at_` / `lumo_rt_`) and work only for `/mcp`, never for `/v1`. Reusing a code or a refresh token, disconnecting the app, changing the password (session version) or deleting the account ends the connection; connecting the same app again replaces its old connection. New tables `mcp_oauth_clients`, `mcp_oauth_requests`, `mcp_oauth_codes`, `mcp_oauth_grants`, `mcp_oauth_tokens`, pruned at boot and daily. Issuer and resource URLs come from `LUMO_API_BASE_URL` or the request origin; no new setting is needed. The consent page and the connected-apps list come in the next change, the `/mcp` endpoint after that.
- feat(ops): **business numbers on the Prometheus `/metrics` endpoint.** New series `lumo_audit_events_total{event}` (every audit event by name: sign-ups, failed and locked sign-ins, IP-limited sign-ups, deletions, admin actions), `lumo_ai_quota_used_tokens{scope}` / `lumo_ai_quota_limit_tokens{scope}` (the site's public AI tokens used this UTC month and today, and their caps; read from the database at scrape time) and `lumo_users`, next to the existing HTTP and `lumo_ai_*` series. `/metrics` stays off (404) unless `LUMO_METRICS_TOKEN` is set, and then needs `Authorization: Bearer <token>`. Example alert rules for these are in docs/ops/overview.md. No new dependency.
- feat(web): **admins can read the operations overview and the audit log on the web.** For accounts on `LUMO_ADMIN_EMAILS`, Settings → AI now ends with two more sections under "Everyone's Lumo AI usage": "Operations overview" (accounts, AI calls in the last 24 hours with error rate, slowest-5% latency and quota refusals, the site quota today and this month, the heaviest AI users, failed and locked sign-ins, sign-ups and deletions; with a Refresh button) and "Audit log" (newest first, filter by event or event prefix such as `admin.`, account id or IP, "Load more" pages back, shows how many days events are kept). They read `GET /v1/admin/ops/overview` and `GET /v1/admin/audit`; nothing changes on the backend. The desktop app gets them with its next release.
- feat(ops): **every AI call is recorded and counted, and admins get an operations overview.** Each model call through the public quota or an own key, and each call a quota refused before reaching the model, now writes a row to a new `ai_requests` table (who, `system`/`own`, provider, model, feature, outcome `ok`/`error`/`timeout`/`quota`, input/output/charged tokens, latency, the provider's HTTP status on errors, which quota refused it). No prompt or answer text is stored. Rows are kept `LUMO_AI_REQUEST_RETENTION_DAYS` (default 90), deleted with the account, and `LUMO_AI_REQUEST_LOG=0` turns them off. `/metrics` gains `lumo_ai_requests_total{source,feature,outcome}`, `lumo_ai_tokens_total{source,direction}` and `lumo_ai_request_duration_seconds{source,feature}`. New admin-only `GET /v1/admin/ops/overview`: accounts (total, new in 24 h and 7 days, bound, active on AI), AI calls in the last 24 hours (by outcome, source and feature, tokens, error rate, p95 latency), the site's AI quota today and this month, the 10 heaviest AI users, and security counts from the audit log (failed and locked sign-ins, sign-ups, sign-ups refused per IP, deleted accounts). Old audit and AI rows are pruned by one daily job (`lib/retention.ts`).
- feat(ops): **the audit log is kept in the database and admins can read it.** Every audit event (sign-in, sign-up, password, email and GitHub changes, account deletion, …) is now also written to a new `audit_events` table, except `auth.refresh.ok`, and kept `LUMO_AUDIT_RETENTION_DAYS` days (default 180, pruned at boot and daily; `LUMO_AUDIT_DB=0` turns the writes off). Each row has who (`user_id`), whom for admin actions (`target_user_id`), the client IP, the request id and the other fields after redaction. New events: saving, replacing or removing an own AI key (never the key), changing the AI base URL or provider, and every admin change to an account's AI quota or to a feedback item. Email addresses are no longer written in clear anywhere in the audit trail: log line and table both carry `emailHash`, a keyed hash. New admin-only `GET /v1/admin/audit` (filter by event or event prefix, account, IP; cursor paging). Writes are fire-and-forget and never fail a request. Deleting an account leaves its audit rows in place until they age out, so the trail of an attack (and the deletion itself) survives; this is the one table exempted from the deletion cascade, listed with its reason in `RETAINED_AFTER_DELETION`.
- feat(admin): **admins can see everyone's Lumo AI usage and change one account's quota.** For accounts on `LUMO_ADMIN_EMAILS`, Settings → AI ends with "Everyone's Lumo AI usage": the site's tokens this month against the cap, the default limits, and every account that used the shared model, has its own limit or got extra tokens (or any account found by username or email). Per account an admin can set a monthly limit or make it unlimited, put it back on the default, or add tokens for this month only; the hard cap uses the new limit right away. New `GET /v1/admin/ai-usage` (`period`, `q`), `PUT`/`DELETE /v1/admin/ai-quota/:userId` and `POST /v1/admin/ai-quota/:userId/grants`; `ai_quota_overrides.updated_by` and `ai_quota_grants.created_by` record which admin made each change, and each change is logged. `GET /v1/ai/quota` carries `is_admin: true` for admins.
- feat(web): **AI settings show the public Lumo AI and how much of it is left.** Settings → AI has a new first choice, "Lumo AI", that needs no key: it shows this month's usage against the limit as a bar, when it resets, a plain line when the account's or the site's quota is used up, and a hint to bind an email or GitHub for the bigger quota. Picking an own-key provider shows that key's tokens this month, and a saved key can now be deleted (with a confirm). New accounts start on Lumo AI (`ai_provider: "lumo"`), and the pet chat and morning planning treat the public model as available when no key is saved. The usage refreshes after each chat reply.
- feat(ai): **every account gets a monthly public AI quota on the site's own model, as a hard limit.** The server's model is now set with `LUMO_AI_KEY`, `LUMO_AI_BASE_URL`, `LUMO_AI_MODEL` and optionally `LUMO_AI_PROVIDER` (any OpenAI-compatible endpoint, or Anthropic), instead of a hard-coded Claude model. Usage is counted in tokens from what the provider reports, per UTC month: 500,000 for an account with a bound email or GitHub (`LUMO_AI_FREE_MONTHLY_TOKENS`), 50,000 for one with nothing bound (`LUMO_AI_UNVERIFIED_MONTHLY_TOKENS`) and 20,000,000 for the whole site (`LUMO_AI_GLOBAL_MONTHLY_TOKENS`); Pro is unlimited. Both limits are enforced before the model is called: each call first reserves its worst case (input estimate + 1024 output tokens) in one write transaction that checks the account and the site together, so parallel requests can't go over, and then settles with the real count (never more than it reserved). When the quota is used up, chat replies with a plain message, classify/recommend fall back to the heuristic and parse/breakdown return their empty result, all with `quotaExhausted: "user" | "global"`. Choosing `ai_provider: "lumo"` uses the public model even with a key saved; an account with its own key uses it with no limit (its tokens are only recorded). New `GET /v1/ai/quota`, `ai_quota` in settings, tables `ai_usage_monthly`, `ai_usage_global`, `ai_reservations`, `ai_quota_overrides`, `ai_quota_grants` (`backend/src/lib/aiQuota.ts`). The old per-call counters and `LUMO_AI_CLOUD_GLOBAL_CAP` are no longer read.
- feat(auth): **connect or unbind GitHub from the Account page, and give a GitHub-made account a password.** Account → Security has a GitHub row: "Connect GitHub" goes to GitHub and back, and a bound account shows its GitHub login with "Unbind". GitHub comes back through the existing `/v1/auth/github/callback` (no new GitHub OAuth app setting): a state minted by `POST /v1/account/identities/github/link-start` carries the account that asked, the callback parks the GitHub account behind a one-time code (`github_link_handoffs`, 10 minutes) and redirects to `/#/account?githubLink=<code>`, and the app claims it with `POST /v1/account/identities/github/link-finish`, which only works for the account that started it, so a link started by someone else can't bind your GitHub. Accounts made with GitHub get "Set password" (`POST /v1/account/password/set`, new error `PASSWORD_ALREADY_SET`) in place of "Change password", and once it is set the dialog offers to make a recovery code, since the one made at GitHub sign-up was never shown. Unbinding GitHub or the email needs a password first. The desktop app shows GitHub read-only.
- feat(auth): **bind an email with a 6-digit code instead of an activation link.** Account → Security → Email now has "Bind email", "Verify" (for an address added before this change), "Change" and "Unbind". A two-step dialog (`EmailCodeDialog`) sends a 6-digit code to the address and binds it as soon as the code is typed; "Resend" counts down the server's cooldown. Changing the email checks only the new address and mails the old one a notice with the new address masked. Unbinding needs a password on the account (GitHub-registered accounts get "set password" in a later change). New endpoints: `GET /v1/account/identities`, `POST /v1/account/email/send-code`, `POST /v1/account/email/verify`, `DELETE /v1/account/identities/:provider`, with new error codes `INVALID_CODE`, `CODE_EXPIRED`, `EMAIL_UNCHANGED`, `PASSWORD_REQUIRED`, `CODE_SEND_LIMITED` (with `Retry-After`) and `EMAIL_UNAVAILABLE` (the email could not be sent; the code is discarded). `sendEmail` now reports whether the email went out. The profile carries `githubLinked` and `passwordSet`. The desktop app shows the email read-only with a "Manage on the web" link. The verify banner and old verification links now lead to the code dialog.
- feat(auth): **groundwork for binding a verified email and a GitHub account.** New `user_identities` table (one row per bound login, unique per provider account and per user+provider) and `verification_codes` table (6-digit codes stored as an HMAC, 10-minute life, 5 tries, single use, a new code voids the old one, 60 s resend cooldown, 5 sends per account per hour, 10 per address per day; `backend/src/lib/verificationCode.ts`). The migration backfills identities from already verified emails and from `github_user_id`, and adds `users.password_set` (0 for GitHub-registered accounts). `users.email`, `email_verified` and `github_user_id` stay as mirrors. Password reset now only goes to a verified address, matched case-insensitively; proving an address takes it away from an account that only claimed it unverified; GitHub login, registration and linking go through the identities table. No API or UI change yet.
- feat(website): **the Mac download button shows the release version, like the Windows one.** Both buttons now read the same latest GitHub release and show its tag (e.g. `v3.1.9`) in the same place and style; the Mac button's "Apple silicon" label gives way to the version. Apple silicon is still stated in the FAQ and the release notes.
- ci(release): **every desktop release opens with "✨ 本版更新".** A new `release-notes` job in `release-desktop.yml` (`scripts/release-notes.mjs`) puts the hand-written `release-notes/v<version>.md` at the top of the release body, above the install guide, when the release is created. With no such file, an official version gets a plain list of the PRs merged since the previous official `vX.Y.Z` tag, with a compare link; a pre-release gets nothing. A notes problem never blocks a release, and dry runs show the notes in the job summary. `release-notes/README.md` describes the convention, and `release-notes/v3.1.8.md` holds the v3.1.8 notes. CI runs the script's tests.
- feat(website): **the homepage offers the Mac app too.** Next to "Download for Windows", the hero and the closing call-to-action now have a "Download for Mac" button marked "Apple silicon". It reads the latest GitHub release and links straight to its `.dmg` (falling back to the releases page if the API is unreachable or the release has no `.dmg`). The "Do I need to install anything?" FAQ answer mentions the Windows and Mac desktop apps.
- ci: **keep the free Render backend awake.** A scheduled workflow (`.github/workflows/keep-alive.yml`) calls the Render backend's `/v1/auth/github/config` every 10 minutes, so it doesn't fall asleep and the login page loads without a minute-long wait. It finds the backend URL from Render's own latest successful deploy of `lumo-task-backend`; the `RENDER_BACKEND_URL` repository variable overrides it. It can also be run by hand from the Actions tab.

### Removed
- ops: **the in-app hourly email alerts and the admin "Send test alert" button are gone**, with `POST /v1/admin/ops/test-alert`, the `TEST_ALERT_LIMITED` error code, the `LUMO_ALERT*` settings and the `alert_state` table (dropped at boot). Alerting is done outside the app, in Prometheus rules on `/metrics`. The audit log and the admin operations overview stay.
- feat(auth)!: **the link-based email flow is gone.** `POST /v1/auth/bind-email`, `POST /v1/auth/verify-email` and `POST /v1/auth/resend-verification` are removed (404), along with `lib/emailVerification.ts`. `POST /v1/auth/github/link` is removed too: it could not be reached from the app, and GitHub is now connected from the Account page. A verification link mailed before this change now opens a page that explains the change and leads to Account to verify with a code (`GET /v1/auth/verify-email` redirects there; it never verifies). Addresses that were added but never verified stay on the account as "Not verified" and can be verified with a code.

### Fixed
- fix(ai): **the built-in chat's "recently completed" and "search including completed" tools work again.** `list_completed` and `search_tasks` with `include_completed` treated the paged `{ items, nextCursor }` answer of `GET /v1/completed` as a plain list and threw. The agent tools now call the API in-process through a typed client (`backend/src/lib/internalApi.ts`) that parses every answer with the `@lumo/contracts` schemas, instead of a loopback HTTP call to `127.0.0.1:$PORT`, so a shape change fails loudly in tests. The same requests still go through auth, validation and rate limits; nothing reads the database directly. `classify` now sends the empty JSON body its contract asks for. This tool layer is what the coming MCP endpoint builds on.
- fix(audit): **failed sign-ins no longer keep what was typed as the username in clear.** People sometimes paste a password into the username box, and that text went into the log line and the `audit_events` table as `username`. A wrong password for a real account is now recorded with that account as `targetUserId` (so it shows under the account in the admin audit log) and no username; an unknown name and a locked sign-in carry `usernameHash`, a keyed hash (`auditUsernameHash`, keyed from `LUMO_ENCRYPTION_KEY` like `emailHash`), so an admin who knows a name can still find its attempts. Callers pass the name as `typedUsername`, which `audit()` and `toAuditRow` never write out in clear. Counts in the alerts and the operations overview are unchanged.
- fix(security): **admin access now needs a verified email.** The admin check read `users.email`, which is only a display copy and can still hold a legacy address that was typed but never confirmed; such an account could have matched `LUMO_ADMIN_EMAILS`. It now reads the account's verified email identity (`user_identities`, written only after the address is proved with a code). Operators whose admin email is bound and verified on the Account page keep admin access unchanged.
- fix(security): **GitHub sign-in can no longer be finished in someone else's browser (login CSRF).** `GET /v1/auth/github/start` now also sets an HttpOnly, SameSite=Lax cookie (`lumo_gh_oauth`, path `/v1/auth/github`, 10 minutes) and stores only a hash of it next to the state (`oauth_states.browser_hash`, added on start-up). The callback accepts a login state only when the same browser brings that cookie back, then clears it; otherwise it goes to `/#/login?error=oauth` and audits `auth.github.state_browser_mismatch`. Before, an attacker could send their own half-finished callback link to someone and sign that person into the attacker's account. Linking and re-checking GitHub from the account page were already tied to the signed-in account and are unchanged. A login started before this deploy and finished after it fails once and works on retry.
- fix(api): **creating a record with a client-chosen id that already exists no longer fails with a 500.** `POST /v1/tasks`, `/v1/projects`, `/v1/people`, `/v1/habits` and `/v1/countdowns` take an optional client id so an offline client can replay a create. A replay from the same account now returns the existing record (201) as the contract promised, and an id used by another account (or by the caller's deleted record) gets `409 ID_TAKEN` without revealing that record. The rare case of two creates racing with the same id also answers 409 instead of 500.
- fix(security): **look-alike hosts are no longer treated as a local dev origin by CORS.** The API echoed any `Origin` that merely started with `http://localhost` or `http://127.0.0.1`, so `http://localhost.evil.example` or `http://localhost@evil.example` passed. The origin is now parsed: only plain http on `localhost`, `127.0.0.1` or `[::1]` (any port, no path) counts. Configured origins and suffix patterns are unchanged.
- fix(security): **the built app has a Content Security Policy.** The production `index.html` (web and desktop) now starts with a CSP `<meta>` tag (`web-app/csp.ts`, added by a Vite plugin at build time only, so `npm run dev` is unchanged): only the app's own bundled scripts run (no inline script, no `eval`, no script from another site), no plugins or frames, `base-uri` and `form-action` locked to the app; network calls may go to any https origin (configurable API, sync server and AI endpoints) and to the desktop's local backend. Because the session token lives in localStorage, this is what keeps an injected script from running and taking it. The service-worker registration moved from an inline script in `index.html` into the bundle (`src/lib/registerServiceWorker.ts`). The Electron smoke suite reloads the app and fails on any CSP violation. The desktop app gets it with its next release.
- fix(security): **the desktop app's local backend listens only on this machine, and links can no longer launch arbitrary programs.** The bundled backend now starts with `LUMO_HOST=127.0.0.1`; before, it listened on every network interface, so anyone on the same Wi-Fi could reach it, and since the desktop backend may call private addresses (for a local model server) it could be used as a relay into the user's network. Links the app opens outside itself now go through one policy (`electron/linkPolicy.cjs`) for every window: only `https:`, `mailto:` and `http:` to this machine reach the system; `file:`, `smb:`, custom protocol handlers and the rest are dropped and logged. The app window can no longer navigate away from its own page (an outside https link opens in the browser instead), and `<webview>` tags are refused. Needs the next desktop release.
- docs(ops): **the deployment guides no longer mention the retired `LUMO_AI_CLOUD_GLOBAL_CAP`.** `docs/ops/render-setup.md` and `docs/ops/vps-deployment.md` list only the current token-quota settings, and the pre-launch checklist points to them. The variable was already unused by the code.
- fix(security): **one-time codes no longer appear in the server log.** Every sent email logged its subject and full recipient, and code emails carry the code in the subject ("Lumo 验证码 123456"), so anyone who could read the platform logs could use a fresh code to bind an email or confirm an account deletion. The send log line now masks the recipient (`j***n@example.com`) and replaces runs of 4+ digits in the subject with `####` (`subjectForLog` in `lib/email.ts`).
- fix(security): **hardening bundle: sign-in guesses per account, reopening someone else's task, API keys in AI error logs, and the SSRF switch.** (1) Sign-in now also counts failures per username, not only per IP: after 10 failures in 15 minutes (`LUMO_LOGIN_FAIL_LIMIT`, `0` turns it off) that username gets 429 `LOGIN_LOCKED` with `Retry-After`, even with the right password, until the window closes; unknown usernames are counted the same way, so it reveals nothing, and a successful sign-in clears the count. Before, guesses spread over many IPs were never slowed down. (2) `POST /v1/completed/:id/reopen` only reopens a task that belongs to the caller. An entry's `task_id` comes from the client through sync, so an entry pointing at another user's task id could mark that task active again. Complete/uncomplete updates are scoped to the user as well. (3) The AI client no longer writes the provider's raw error body and full URL to the console or into its Error, which ends up in the log: providers echo key fragments there and some URLs carry a key in the query. Errors keep the status, the URL's origin and path, and a scrubbed, shortened body (`lib/secretScrub.ts`); request/done lines go through the structured logger at debug. (4) Whether a user's AI base URL may reach private or loopback addresses is decided by `LUMO_ALLOW_PRIVATE_OUTBOUND` (the desktop app sets `1`) and is always off when `NODE_ENV=production`; before it followed the database mode, so a server moved to a local or replica database would have allowed it silently (`lib/deployMode.ts`). (5) A production server logs `startup.config_warning` at boot when `LUMO_APP_BASE_URL` is unset (links would be built from the Host header) or `LUMO_ALLOW_PRIVATE_OUTBOUND=1`.
- fix(security): **one network can make at most 10 new accounts a day.** Password sign-up and a first-time GitHub sign-in share a count per client IP per UTC day (`LUMO_SIGNUP_IP_DAILY_LIMIT`, default 10, `0` turns it off). Past it, `POST /v1/auth/register` answers `429 SIGNUP_LIMITED` with `Retry-After` until midnight UTC, and GitHub sends the browser back to `/#/login?error=signup_limited`, which shows a plain message. Signing in to an existing account never counts, and a taken username doesn't use a slot. The count lives in the database (`signup_ip_daily`, the IP kept only as a keyed hash, a week of rows), so a deploy doesn't reset it, and one upsert per attempt keeps parallel sign-ups from going over. An internal or unknown IP is never capped, so a wrong proxy setting can't stop every sign-up. This closes the remaining easy way to farm the free AI quota now that the real client IP is read on Render.
- fix(security)!: **deleting an account now needs proof that it's yours, not just a signed-in session.** `DELETE /v1/user` takes a body with exactly one of `password`, `code` (a 6-digit code from the new `POST /v1/account/reauth/send-code`, sent to the account's verified email) or `github_code` (from the new `POST /v1/account/reauth/github-start`, which goes to GitHub and back to `/#/account?githubReauth=<code>`; the GitHub account must be the one bound, and the code works once within 10 minutes). A wrong proof answers `403 REAUTH_FAILED` and is logged as `account.delete.reauth_failed`; a deletion is logged as `account.deleted` with the method used. The Account page's delete dialog asks for the password, else for an emailed code, else for GitHub; a GitHub-only account in the desktop app is told to delete it on the web. Before this, anyone holding a stolen access token could erase the account in one request. Password guesses are still limited only by the existing 5-per-minute delete limit.
- fix(ai-quota): **daily caps spread the monthly AI quota over the month.** Besides the monthly limits, an account may now spend at most 20% of its monthly limit in one UTC day (never less than 20,000 tokens or its whole limit, if smaller; `LUMO_AI_USER_DAILY_PERCENT`), and the whole site at most 1/15 of its monthly cap (`LUMO_AI_GLOBAL_DAILY_TOKENS`). Unlimited accounts have no daily cap of their own but count toward the site's. Both are checked in the same reserve statement as the monthly caps, so parallel requests can't go over. A refusal reports `quotaExhausted: "user_day"` or `"global_day"` (new values of `AiQuotaScope`), chat and Settings → AI say it resets at 00:00 UTC, and `GET /v1/ai/quota` adds `day_used` and `day_limit`. New tables `ai_usage_daily` and `ai_usage_global_daily` (kept about two months) and column `ai_reservations.day`.
- fix(ai-quota): **an account with nothing bound no longer gets free AI tokens, and throwaway emails can't be bound.** A new username + password costs nothing, so the 50,000-token tier for unbound accounts could be farmed by scripting sign-ups. `LUMO_AI_UNVERIFIED_MONTHLY_TOKENS` now defaults to `0`: such an account is told, before any model call or reservation, to bind an email or GitHub (or use its own key); chat replies with that message (`QuotaExceededError.needsBinding`, still `quotaExhausted: "user"`), and Settings → AI says the same instead of "used up". Setting the variable still gives unbound accounts a tier. `POST /v1/account/email/send-code` refuses addresses at known disposable-mail domains and their subdomains with the new error `EMAIL_DISPOSABLE` (422) and sends nothing; the built-in list (about 11,000 domains, from the CC0 `disposable-email-domains` project) lives in `backend/src/lib/data/disposableDomains.ts`, and `LUMO_BLOCKED_EMAIL_DOMAINS` adds more.
- fix(security): **the real client IP can be read behind Render's proxies.** In production every request's IP resolved to one of Render's internal `10.x` addresses, so the per-IP limits on sign-in, sign-up and password reset were shared by all users and the audit log's `ip` told nothing. New `LUMO_CLIENT_IP_HEADER` (a header the edge sets, such as `cf-connecting-ip`) and `LUMO_TRUSTED_PROXY_HOPS=private` (the right-most X-Forwarded-For entry that isn't internal). The first 20 requests after start-up log `client_ip.shape` (header names, how many X-Forwarded-For entries and whether each is public or private, never an address), and in production a private resolved IP logs `client_ip.private` at most once an hour. Defaults are unchanged.
- fix(ai-quota): **an email or GitHub account unlocks the 500k free AI tier only once.** The free tier now goes to the first account an email or GitHub is bound to. Unbinding it and binding it to another account, or deleting the account and registering again, gives the new account the unverified tier; the first account keeps the free tier if it binds the identity back. New table `ai_quota_identity_claims` (a keyed hash of the identity, never the address; kept when the account is deleted, with its account id replaced by `deleted`) and column `user_identities.quota_eligible`; existing identities are decided at start-up, oldest first (`backend/src/lib/quotaClaims.ts`). The admin usage view's "verified" uses the same rule.
- fix(ai): **AI keys in settings.** Sending an empty `key` in `ai_configs_update` now deletes the stored key (it was ignored), and changing a provider's base URL without entering the key again removes the key, so a saved key is never sent to an address it wasn't entered for. In chat, tool results now go back in the format of the provider actually answering (it used the saved provider name, which broke tool calls on the shared model).
- fix(ai): **the AI chat no longer times out on simple questions.** In production a chat turn took 4–26 s on a slow model, and the app gave up after 15 s with "⚠ 请求超时". "list tasks", "today's tasks", "today's stats" and "What's my priority?" each needed two or three model rounds in a row (decide to call a tool, run it, write the answer), and the priority question nested a third model call inside its tool. Now:
  - The chat panel's quick questions, and plain variants of them in English and Chinese, are answered straight from your tasks in well under a second, with or without an AI key (`backend/src/lib/chatIntent.ts`). Everything else still goes to the model.
  - A chat turn has one time budget for all its model rounds (40 s, `LUMO_AI_CHAT_BUDGET_MS`); each round gets only the time that is left, and at most 4 rounds run (`backend/src/lib/chatLoop.ts`). When the model is too slow the reply says so in plain words, and lists anything it already did, instead of an error. A model call's timeout now also covers reading the response body.
  - The `get_recommended_task` tool picks the task from the matrix itself (Q1 in today's plan first, then other Q1, then due or overdue) instead of calling `/ai/recommend`, which made its own model call.
  - The `get_focus_stats` tool ("today's stats") reads the paginated `/completed` history page by page back to the start of the week; it treated the `{ items, nextCursor }` page as an array and always failed.
  - The app waits up to 90 s for a chat reply (other requests keep 15 s), shows "Still thinking…" after 8 s, and a chat that still times out shows a plain message instead of the request URL.
- fix(calendar): **the week view's columns line up again.** In Matrix → Calendar, the day headers and all-day tasks sat in one row and the hour grid in another, and only the hour grid scrolls. Where scrollbars take up space (Windows, or a Mac with a mouse), the grid's seven columns were a scrollbar's width narrower than the header's, so the grid lines drifted further from the day headers towards the right and today's column looked broken. Both rows now reserve the same scrollbar gutter and share the same minimum widths; when a narrow window scrolls the week sideways the header scrolls with it; and today's tint is the same in both rows and follows the theme accent. UI test TC99 checks the alignment at three window widths and after scrolling sideways.
- fix(backend): **the Render backend really stays awake now.** The scheduled `keep-alive.yml` workflow never helped: GitHub runs scheduled workflows late in this repository (the daily jobs start 9–17 hours after their cron time), and it had not run once in its first 8 hours, so the free Render backend still slept after 15 idle minutes and the next visitor waited about a minute. The backend now calls its own public `/health` every 10 minutes when it runs on Render (`backend/src/lib/keepAwake.ts`, turned on by Render's own `RENDER_EXTERNAL_URL`). The request goes back in through Render's edge, so it counts as inbound traffic. `LUMO_KEEP_AWAKE=0` turns it off, `LUMO_KEEP_AWAKE_URL` sets another target and `LUMO_KEEP_AWAKE_INTERVAL_MINUTES` (1–14) the interval. Keeping one free service awake all month uses about 744 of the workspace's 750 free instance hours.
- feat(web): **the website checks the backend's health while it is open.** The web app calls the backend's `/health` (`useBackendHeartbeat`, `api.pingBackend`) as soon as the page loads, so a backend that did fall asleep starts waking while the user is still on the login page, then every 10 minutes and when the user returns to the tab. It does not run in the desktop app, whose backend is local. The `keep-alive.yml` workflow stays as a manual "wake it now" button and a backup, scheduled off minute :00.
- fix(desktop): **the Mac app no longer looks frozen on the welcome screen.** v3.1.9 opened on macOS but no click reached the app. The startup splash makes its whole frameless window draggable, the app was then loaded into that same window, and macOS kept the splash's drag region because the onboarding and login pages declare none — so every click started a window drag. The splash is now its own window; the app opens in a fresh window at the same place and the splash closes once it is on screen. Reproduced and verified on a real Mac with OS-level mouse clicks; the new macOS smoke spec (`e2e/electron-smoke.mac.spec.ts`, run by the release workflow's `smoke-mac` gate) clicks the onboarding screen that way, since Playwright's own clicks bypass drag regions.
- fix(desktop): **closing the window on a Mac and reopening it from the Dock works.** Closing the last window killed the embedded backend while the app stayed in the Dock, so the reopened window waited on a backend that was gone; reopening also threw "Attempted to register a second handler" because IPC handlers were registered per window, and the new window's buttons acted on the closed one. IPC handlers are now registered once and act on the window that sent them; the backend keeps running until the app quits, and is stopped on quit (Cmd+Q, or the last window closing on Windows). Compact focus mode places the widget inside the display's work area (below the macOS menu bar). The renderer's errors, failed loads, crashes and hangs are now written to the desktop log, and the desktop app no longer tries to register the web service worker from `file://`.
- fix(desktop): **the Mac app no longer opens as "damaged".** The macOS build has no Apple Developer certificate, so it shipped with only per-binary linker signatures and no sealed bundle; downloaded from a browser, macOS on Apple silicon reported it as damaged, with `xattr -cr` in Terminal as the only way in. A new electron-builder `afterPack` hook (`web-app/build/afterPack.cjs`) ad-hoc signs the whole `.app` before the dmg is built and verifies it with `codesign --verify --deep --strict`; the release workflow mounts the finished dmg and fails if the app inside lacks a valid sealed signature. Users now see the usual "unidentified developer" prompt once. The release notes explain opening it via System Settings → Privacy & Security → Open Anyway (right-click → Open no longer works from macOS 15) and that only Apple silicon Macs are supported.
- fix(auth): **the GitHub login button no longer disappears when the backend is slow to wake.** On a free-tier host the backend can need close to a minute to start after sleeping; the login page treated a failed `/auth/github/config` fetch as "GitHub login disabled" and hid the button for the whole visit. It now asks again after 5 s, 10 s and 20 s before giving up. The backend also logs at startup whether GitHub login is enabled and, if not, which variable names are missing (never values), and points out unprefixed `GITHUB_CLIENT_ID`-style names it ignores. `docs/ops/render-setup.md` has a troubleshooting checklist for a missing button.

### Changed
- refactor(settings): **supporting Lumo lives in one place.** The Account page no longer has its own "Support" section; the "Support Lumo" donation link now sits in Settings → About & Support, next to "Report a bug or send feedback". Same link, same wording, opened safely in a new tab.

### Added
- feat(projects): **the weekly brief is wider and exports in high resolution.** The page is 1080 px wide (was 794) and is exported at 3× (3240 px wide), so text stays sharp when zoomed or printed. Type and spacing are re-scaled to the wider page: body text 16 px, section titles 22 px, project name 40 px, KPI values 34 px, with roomier cards and charts. Very long briefs lower the export scale just enough to stay within browser canvas limits, and if a browser still can't export the image (iOS Safari's smaller limit) it is rendered again at a size every browser can draw. The share footer has a larger variant for wide posters.
- feat(projects): **the weekly brief shows where each open task stands, and has a cleaner layout.** In "Current tasks", each task's right-hand column now holds two values: its place in the flow (stage name and step on the stage track, e.g. "Build · 2/4", or "No stage") and its progress percentage with a bar. The brief is restyled and stays flat: a masthead with the project tile, health pill, overall % and the summary in a callout; lettered section badges with hairlines; KPI cards with a colour accent; a daily chart with a baseline and today in bold; status counts with their share; risk rows with a red edge; goals and stages side by side in cards; task groups as cards with a count; this week's closed tasks as a two-column grid with their subtasks; and people with their avatars and done/in-progress bars.
- feat(projects): **key goals are created and edited in a dialog.** "Add goal" opens a dialog with the goal's name, target, unit, current value and an optional starting value; each goal has an edit button that opens the same dialog, filled in, so the name can be changed too. A blank target makes a yes/no goal. Numbers group while typing, an unreadable number is flagged and blocks saving (never saved as blank or 0), and a progress preview shows what will be saved. Editing keeps the goal's done state and check-in.
- feat(projects): **the weekly brief is an A4 report.** The exported image is A4 wide (794 px, exported at 2×), flat (solid fills and hairlines, no gradients or shadows) and as long as the content needs, in six parts:
  - **A. Summary**: completion, done this week, open, needing attention, due in the next 7 days and open value; a closed-per-day chart (Mon–Sun); a task-status bar; and the risks with why and who.
  - **B. Team goals**: progress bar, current / target with unit, % and check-in.
  - **C. Tasks by stage**: a bar per stage, plus tasks with no stage.
  - **D. Current tasks by group**, in the project's group order: owners, stage, due / overdue, progress, high risk, success rate, value, subtasks done, and the latest progress note with its date.
  - **E. Completed this week**, each with its subtasks (done and not done) and owner. The closed tasks are loaded in full when the brief opens (`useTasksStore.fetchTasks`, at most 50, ones that fail to load fall back to the history snapshot).
  - **F. People & workload**: per person, tasks closed this week, subtasks done in them, open tasks and tasks due or scheduled in the next 7 days, with totals.
- feat(settings): **see which version you are running.** Settings → About & Support now shows:
  - **Version**: the release tag you published, e.g. `v3.1.5`, with a link to its release notes. A build made after a release shows `v3.1.5 +2` (2 commits after v3.1.5, not a release build). A build with no tag shows "Development build".
  - **Commit**: the short SHA, linked to the commit on GitHub (the full SHA shows on hover).
  - **Built**: when the bundle was built.
  - **Copy**: copies "Lumo Task v3.1.5 · commit 74c33e7 · built …" for bug reports.
  - Resolved once at build time (`web-app/build-info.ts`, called from `vite.config.ts`) and baked into the bundle as `__BUILD_INFO__`.
  - Desktop releases pass the released version in (`LUMO_APP_VERSION` in `release-desktop.yml`), because the frontend is built before `package.json` is stamped.
  - The VPS image passes the commit and `git describe --long` as build args, because Docker has no `.git`.
  - Render uses `RENDER_GIT_COMMIT`.
- feat(projects): **weekly project brief (项目周报) as a shareable image.** "Weekly brief" on a project page, replacing "Recap", opens a one-page brief and exports it as a PNG (2×, or the system share sheet where supported). Built for leadership readers, it leads with:
  - **Health**: on track / needs attention / off track.
    - Off track: a goal is off track, an overdue task is high risk, or 3+ tasks are overdue.
    - Needs attention: a goal is at risk, or any task is flagged.
  - **A one-line summary**, e.g. "2 tasks closed this week, 38% complete overall, 1 item needs attention."
  - **Four numbers** (overall progress, done this week, open, need attention), a progress bar, and the open value.
  - **Goals** with progress and check-in colour, and **where the work is** (open tasks per stage).
  - **Latest progress**: this week's progress notes across the project's tasks.
  - **Risks & blockers**: overdue, high-risk or <50%-success tasks, with the reasons and the owner.
  - **Completed this week**, and **next 7 days**.
  - Lists are capped with "+N more"; empty sections say so or are left out.
  - The numbers come from `computeProjectBrief` (`src/utils/projectBrief.ts`). `loadProgress` now keeps each project's completion history (`completedByProject`); no new API.
- fix(share): exported share images no longer draw text a few pixels low.
  - Cause: html2canvas 1.4 measures font baselines with a sample `<img>` in the live page, and Tailwind's preflight makes images blocks. Titles in `overflow: hidden` boxes were clipped, and pill labels sat on their borders.
  - `renderToCanvas` (`src/utils/share.ts`) restores that one hidden sample image while a capture runs.
  - It is used by every share card: weekly stats, Wrapped, streak, pet level-up and the project brief.
- fix(deps): **react-router-dom 6.30 → 7.18.7** for a high-severity react-router advisory (open redirect via backslash / tab, ReDoS in `matchPath`; GHSA-wrjc-x8rr-h8h6, GHSA-7m2v-44vx-v55w, GHSA-x8j4-g9rr-8j87) that has no v6 fix and failed the `npm audit` gate on `main`. The app's router usage (hooks, `HashRouter`, `Routes`, `NavLink`, `Navigate`) is unchanged in v7. The lockfile also picks up patched `@tiptap/core` 2.27.3 and `fflate` 0.8.4 (moderate advisories).
- fix(deps): backend `ws` 8.21.0 → 8.23.2 (transitive via `@libsql/client`), for a high-severity memory-exhaustion DoS advisory (GHSA-37g9-w4hg-h9qr) that failed the backend `npm audit` gate. Lockfile only.
- fix(build): `tsconfig.node.json` now emits into `node_modules/.tmp`, so `tsc -b` no longer writes `.js` files next to the sources it type-checks.
- feat(projects): **a project's task values stand out.**
  - On a project's task list, a task with a value shows it as a prominent amount at the row's right edge ("$120K", full amount on hover), instead of a small pill.
  - On phones the amount moves to the pill line under the title, so the title keeps its room.
  - Each group header shows its total.
  - The project overview gains a "Value / opportunity" total of the open tasks.
  - Totals are kept per currency, never added across currencies (`valueTotals` / `formatValueTotals`).
- feat(tasks): **"All details" in the task view.** A folded section at the end of the task view lists every field of the task, grouped:
  - basics: quadrant, status, today's plan, week focus, repeat;
  - time: due with exact date, start time, estimate, pomodoros, created, last updated;
  - progress: completion, stage, sub-tasks, progress updates;
  - assessment: success rate, risk, value;
  - organize: project, group, owner, collaborators, tags;
  - notes & AI: next step, AI suggestion, AI reason.
  - Unset fields show "—". It is also available on completed tasks opened from history.

### Added
- feat(tasks): **task value (价值 / 空间)**: what finishing a task is worth in money, or the size of the opportunity it opens.
  - **Contract first:**
    - `value_amount` (non-negative, decimals allowed, ≤ 1e15) and `value_currency` (CNY / USD / EUR / JPY / GBP / HKD), both optional and nullable;
    - `TASK_VALUE_CURRENCIES` and `MAX_TASK_VALUE` are exported;
    - OpenAPI regenerated.
  - **Backend:**
    - additive columns;
    - create, PATCH (kept unless sent, `null` clears) and the wire mapping handle both fields;
    - sync validation (bad values → 400 INVALID_ROW).
  - **Web:**
    - a "Value / opportunity" field (amount plus currency, default from the language) in Edit and in New task's More options;
    - a compact pill on rows and cards ("$120K", "¥150万");
    - a full amount row in the task view;
    - a "Value" sort for project groups;
    - drafts keep the field, and the request-body guard covers it.

### Changed
- fix(ui): **every text field focuses the same calm way**, like the progress-update composer: the border turns `--accent-edge` with a soft 3px `--accent-fog` glow.
  - **What was wrong:** most fields (and fields nested inside a box) got the global 2px keyboard outline offset outside them. Others had their own louder looks: the Feedback form's full-accent border, Settings' `focus:ring-1`, the habit form's border-only change.
  - **How it works now:** text fields never take the outline.
    - A bordered field uses `.input` / `.field`.
    - A box around a borderless field uses `.field-within`: tag input, history search, duration stepper, progress composer.
    - `.inline-input` follows the same look.
    - A field in error (`aria-invalid`) keeps its red border while focused.
  - **Guard:** a new standards test forbids per-component `focus:ring` / `focus:border-…` utilities.
  - **Also:** the success-rate field's "%" shows only once a rate is set.

### Fixed
- fix(tasks): **a task's value (价值 / 空间) is no longer lost on save.**
  - **What was wrong:** an amount written the way people write money — `10万`, `1.5亿`, `30k`, `￥5,000`, full-width `１００` from a Chinese IME — couldn't be read, so it was saved as "no value". The field still showed what was typed and the save reported success, so the value just disappeared.
  - **Now:**
    - Those forms are read correctly: 万 / 亿 / 千 / 百万, k / w / M / bn, currency marks (¥ ￥ $ € £ HK$, 元, ISO codes) and full-width digits.
    - When an amount is interpreted, the field says what will be saved ("Saves as ¥125,000").
    - Anything still unreadable gets a red border and an explanation, and Save / Create stay disabled (Ctrl+Enter too) until it's fixed. It is never saved as empty.
  - **Same class of bug, also fixed:** clearing a project goal's current value, or typing something unreadable, silently reset it to 0 on blur. It now puts the stored value back. A new goal whose start or target can't be read is flagged instead of quietly becoming a plain (non-KPI) goal.
  - **New guards ("saved means persisted" is now a key check — see CLAUDE.md, the PR review checklist and `docs/testing/strategy.md`):**
    - **Backend round-trip suite** (`tasks-roundtrip.test.ts`): every task PATCH field is written, changed, cleared and read back from a fresh GET. Its sample table is keyed by the contract, so a new field without a sample fails.
    - **Store check** (`web-app/src/lib/persistCheck.ts`): after a task is created or updated, fields the server stores as sent are compared with its answer. If the server didn't keep one (e.g. an older server dropping a field it doesn't know), an error names the field and the form stays open, instead of a silent "saved".
- feat(ui): **numbers are grouped with commas.**
  - **While typing:** the value field and project goal numbers (start / target / current) group thousands as you type (`1,234,567`), keeping the cursor in place.
  - **On screen:** goal numbers, stats totals (tasks, focus minutes and hours, the daily table) and countdown day counts are grouped too.
  - **Shared helpers:** `formatNumber` / `groupDigits` (`src/lib/numberFormat.ts`) and `GroupedNumberInput`.
- fix(desktop): **the Windows app no longer seems to freeze after the installer's Finish or on first launch.**
  - **Cause 1, no window:** the window was only created after the bundled backend answered. On first launch the backend first creates the database, so nothing appeared for several seconds, and the installer (which waits for the launched app to respond) looked stuck on Finish.
    - The window now opens at once on a small branded splash ("Starting…"; after 4 s also "The first launch takes a little longer…") and switches to the app when the backend is ready.
    - `get-api-port` resolves only once the backend is up.
  - **Cause 2, slow database writes:** the local database used SQLite's rollback journal. Every write created, fsynced and deleted a `lumo.db-journal` file: about 140 writes on first launch and 40+ on every later one. That is slow on NTFS with real-time antivirus scanning.
    - Local (desktop) mode now runs in WAL mode (`prepareLocalDatabase`), so a commit appends to one long-lived `-wal` file. Fresh-database setup measured about 2× faster even on Linux.
    - Cloud and replica modes are unchanged.
  - **Database move:** "Move database" now stops the backend and copies the WAL along with the database (`electron/dbFiles.cjs`), so the newest writes are not left behind. If the copy fails, the backend is restarted.
  - **Tests:** a backend test checks that WAL is on after boot and across restarts, plus `dbFiles` unit tests. The Electron E2E tests wait for the app page after the splash.

### Changed
- feat(tasks): **the task view shows success rate and risk level as ordinary property rows** (next to Due and Estimate) instead of two large tiles.
  - The verdict colour is kept: a small green / amber / red pill, plus the success verdict ("Likely to succeed").
  - `AssessmentPanel` is replaced by `AssessmentMetaRows`, and the unused `task.assessment` string is removed.
- feat(tasks): **"More options" in New task now holds every setting a task can have,** in the same groups and order as the Edit form:
  - description;
  - assessment (success rate, risk level);
  - schedule (estimate, start time, repeat);
  - organize (collaborators, project, group, stage, tags).
  - The folded toggle summarises what is set. Drafts keep the new fields, and older drafts still restore.
  - The start-time, group/stage and group-title pieces are shared with the Edit form.

### Fixed
- fix(ui): **a visual pass over every page for consistency and phone layouts.**
  - **Phones:**
    - Task rows put the success-rate and risk pills on their own line, so the title is never squeezed to nothing.
    - The Today header no longer cuts off the greeting: the date pill stays on one line and "New task" becomes an icon button.
    - The project summary sets its numbers in a tidy grid.
  - **Today:**
    - "This week's focus" uses the surface colour like every other card.
    - "Recommended" appears once.
    - The recommended task shows a friendly due label ("Due today") and its assessment pills.
  - **Calendar:**
    - The first hour label is no longer clipped.
    - The task list shows the real due label instead of "Due date set".
  - **Projects:**
    - Same header as Habits / Countdown / Stats: a subtitle and a solid primary "New project" button.
    - Cards read "0/4 Tasks".
    - A missing project says it was not found, instead of "No projects yet".
  - **Settings:** the top-bar subtitle matches the actual sections.
  - **Account:**
    - The companion level sits with the plan badge.
    - The support row no longer repeats its section title.
    - A word value ("Local only") is no longer set as large as a number.
  - **Focus:** steps use the app's round check instead of native checkboxes.

### Removed
- feat(matrix): **the "AI classify" button on the Matrix toolbar, and its review dialog, are removed.**
  - Removed: `AIClassifyModal`, `useTasksStore.classifyTasks`, `api.classifyTasks`, and the `matrix.aiClassify*` strings (en/zh).
  - Quadrants are still set by dragging tasks, from the task form, or by asking the pet chat. The backend `POST /v1/ai/classify` stays, because the pet chat's `classify_tasks` tool uses it.
  - Unit test guards the button's absence; E2E TC32 now checks the toolbar without it. Docs updated.

### Added
- feat(tasks): **success rate (成功率) and risk level (风险等级) on tasks, highlighted wherever they are set.**
  - **Contract first:**
    - `success_rate` (whole number 0–100) and `risk_level` (`low` | `medium` | `high`) are added to the task create/update bodies and to `TaskWireSchema`. Both are optional and nullable.
    - New exports `RISK_LEVELS` and `TaskRiskLevelSchema`.
    - OpenAPI regenerated.
  - **Backend:**
    - `tasks.success_rate` and `tasks.risk_level` columns are added (an additive migration; existing tasks stay unset).
    - Create, PATCH and the wire mapping handle both fields; PATCH leaves them alone unless they are sent, and `null` clears them.
    - Sync carries both, and rejects out-of-range values with 400 INVALID_ROW.
  - **Web:**
    - Edit form: a new "Assessment" group with a success-rate input plus presets, and a low/medium/high risk picker.
    - Task rows and cards: coloured pills (green, amber, red) beside the title.
    - Task view: a spotlight panel with the rate as a big number with a meter and a verdict, and the risk as a three-step gauge.
    - The request-body guard now covers both fields.
- feat(projects): **sort the tasks inside each project group.**
  - Options: manual order, task name, success rate, completion, due date or risk level, ascending or descending.
  - Tasks without a value always go last, and ties keep the manual order.
  - The choice is per group, remembered in this browser (`useTaskSortStore`), and shown on the group header while active.
  - A project without groups can sort its plain list.
  - Dragging a task between groups still works.

### Changed
- feat(history): **a completed task opens in the same task view used everywhere else, read-only.**
  - `TaskDetailModal` takes a `history` prop: completion time and time spent, a "read only — reopen to make changes" banner, and no edit, complete, focus, progress, stage or step controls.
  - Reopen is the way to edit; otherwise Done closes the view.
  - `HistoryTaskDetail` shows the view at once from the entry's record, then fills it from the task. The steps are kept as they were at completion.
  - `CompletedEntryDetail` is removed.
  - The task view dialog is now named by the task title.
  - E2E TC93 is updated, and TC94 (assessment pills and per-group sorting) is added.
- feat(history): **every history list now opens a completed task's details on click**. This covers the Today "Completed today" timeline, the History drawer and the Evening Review results.
  - **What the detail dialog shows:**
    - what was recorded when the task was closed: completion time, time spent, quadrant, project, tags, and the steps (subtasks) with their owners as they were;
    - from the original task, which is kept on the server when closed: the description, owner, due date, next step and progress updates (newest first);
    - if that task was deleted, the recorded details still show, with a note.
  - **Reopen** is offered where the list already allowed it (Today, History). Evening Review is read-only.
  - New `api.getTask` (GET /v1/tasks/:id, already in the contract) and `useHistoryStore.fetchTask`.
  - Tests: unit tests for the dialog and each list, and E2E TC93.

### Changed
- feat(focus): **Focus is now a full-screen overlay, opened from a task**, instead of a page in the sidebar.
  - **Where it opens:** a task's Focus / Start focus button on a task row, in task details or on Today's recommendation card. The sidebar item and the mobile tab are gone, and old `/focus` links land on Today.
  - **Locked while open:**
    - it covers the whole window, sidebar and topbar included;
    - the app behind it is `inert` (no clicks, Tab or screen-reader reach), ⌘K is ignored and the floating pet hides;
    - Escape does nothing, and only **Exit** leaves; once the timer has run, Exit asks "End this focus session?".
  - **Redesigned view:**
    - a header with the task and its next step;
    - a responsive timer ring with Pause/Resume and Mark complete;
    - a **time's-up** state with **+5 min**;
    - the task's **steps (subtasks)**, which can be ticked off in place.
  - **Fix:** the desktop-pet compact mode's "Exit focus" used to *complete* the task. It now just ends the session.
  - New `useFocusStore` and `components/focus/FocusOverlay.tsx`, with tests. `pages/FocusPage.tsx` and its now-unused strings are removed.
  - E2E and docs updated.

### Fixed
- fix(stats): Stats showed two stacked scrollbars on a long page. The page made its own root scrollable inside the Shell's scroll area; it now uses the Shell's scroller like every other page. E2E TC92 walks the main pages with plenty of data and fails on any nested scroll area.

### Removed
- Task detail: the **Clear stage** button next to the stage track. The stage is set by clicking a step, and the extra button only added noise. The `stage.clear` string is removed too.

### Removed
- **Settings → Integrations**, end to end: the private iCal subscription feed and the `.ics` calendar import.
  - **Contract:**
    - the three `/v1/calendar/feed*` endpoints, `CalendarFeedResponseSchema` and the `feed-token` auth mode are removed;
    - the AI chat context drops `calendarBusyHours`;
    - OpenAPI is regenerated (83 → 80 operations).
  - **Backend:**
    - `routes/calendar.ts` and `lib/ics.ts` and their tests are removed, and the old subscription URLs now answer `404` (a DFX test pins this);
    - `generate_today_plan` no longer receives imported-calendar busy hours; hours the user states (`busy_hours`) still apply, reported as `busy_minutes`;
    - the users-table feed-token columns stay, since there are no destructive migrations.
  - **Web:**
    - removed: the Integrations tab with its feed and import cards, the imported-calendar store, the ICS parser, the busy-hours helper, `CalendarEventCard` and the imported-event overlay in the calendar view (the calendar view itself stays);
    - removed: the calendar-view quick-create (only opened from imported events), QuickCreate's `initialDue` prop, the API client methods and 23 strings per locale;
    - the cached imported events are cleared from localStorage at startup (`lib/retiredStorage.ts`).
  - Docs updated.

### Changed
- feat(stats): **Habits this week and the weekly share card redesigned**.
  - **Habits this week** is now a Stats panel like the others.
    - Each row shows an emoji tile, the habit name and its streak.
    - The week is drawn as seven dots: filled means checked in, a ring means missed, dim means still to come.
    - A `2/7` count and a status pill follow.
    - The header ring sums every habit's check-ins so far.
  - **Status is judged by pace.** On a Wednesday a daily habit is due 4 check-ins, not 7, so the start of a week no longer shows every habit as "Needs attention". The states are Goal met, On track and Behind.
  - New helpers `habitWeek` and `habitsWeekSummary` (in `utils/habits.ts`), with tests.
  - **Weekly share card** is now a fixed 360px portrait poster instead of a full-width strip.
    - The week's tasks are the hero number, with a ▲/▼ comparison to last week.
    - Three tiles show focus hours, day streak and habit check-ins (new).
    - The week is drawn as labelled bars, with the best day highlighted.
    - The scan-to-open footer is kept.
    - The week and name, previously printed twice, now appear once.
  - **Export fixes:**
    - The exported PNG was checked by downloading it in a real browser.
    - Inside the poster, tints use only plain colour tokens, because html2canvas cannot parse `color-mix()`. A test guards this.
    - Text uses explicit line heights, so html2canvas no longer clips or misplaces it. The QR footer line was also clipped before.

### Removed
- **Density and Reduced motion settings**, end to end.
  - **Density** never changed the layout: there was no CSS for a compact mode.
  - **Reduced motion:** the in-app toggle duplicated the OS accessibility preference, which the app keeps honouring through the global `@media (prefers-reduced-motion: reduce)` reset. A standards test now also pins the spinner and skeleton rules.
  - **Contract:** `density` and `reduced_motion` are dropped from `SettingsPatchBodySchema` and `SettingsWireSchema`, and OpenAPI is regenerated.
  - **Backend:** the settings route and data export stop reading and writing them. The DB columns stay; there is no destructive migration.
  - **Web:**
    - store fields and setters, `AppSettings` fields, the Settings rows and the onboarding Density step are removed;
    - onboarding now has 4 steps;
    - the `useReducedMotionClass` hook, the `.reduce-motion` / `--still` CSS, the root `density-*` wrapper and 8 strings per locale are deleted.
  - `lumo.app.v1` persisted state is migrated (v1), so old keys are stripped from localStorage.
  - Docs updated.

### Changed
- feat(countdown): **Countdown page redesigned**.
  - **Header:** the shared page header, also now used by Habits (`PageHeader` / `SectionHeading`).
  - **Next up:** a featured card for the soonest event, with its weekday.
  - **Upcoming:** equal-height compact cards in a responsive grid.
  - **Past:** a quiet list instead of a wall of cards.
  - **Card styling:**
    - colours are theme tokens mixed with `color-mix()` instead of hard-coded RGBA;
    - the emoji sits on a tinted tile, with a big day count and its unit;
    - the motif is fainter;
    - Edit / Delete is a real `role=menu`;
    - the constant pulse/glow is gone.
  - **Form:** the New/Edit dialog uses the shared dialog frame, header and buttons.
  - New `splitCountdowns` / `nextOccurrence` helpers with tests.

### Fixed
- fix(tasks): **progress notes were lost after editing a task**. This was a data-loss bug.
  - **Cause:** the web client's task-update request builder silently dropped `progress_log`. A new note only ever existed on screen and was never stored. The next task edit replaced the task with the server's copy, which had no notes, and a reload lost them too.
  - **Fix, at the root:** progress notes now have their own endpoints, `POST /v1/tasks/:id/progress-notes` and `PATCH` / `DELETE /v1/tasks/:id/progress-notes/:noteId`.
    - Each call writes exactly one note.
    - `progress_log` is no longer part of the task create/update body, so a task edit, even a stale one from another device, can never replace or clear notes.
    - Writes are compare-and-swap on the stored list, so two notes added at once are both kept. A retried add with the same client id never duplicates.
    - A note is removed only by an explicit delete.
  - The store keeps the notes already shown when a task-update response arrives. If a note save fails, only that change is rolled back.
  - **Also found:** task create was dropping `week_focus`.
  - **New guard** `requestBodies.contract.test.ts`: every API create/update method (tasks, habits, countdowns, projects, people) is called with every contract field set. The test checks that each field actually reaches `fetch`, so a builder can't silently drop a field again.
  - **Tests:**
    - backend note-endpoint tests: edits keep notes, a retry doesn't duplicate, and completing then re-opening a task keeps them;
    - store tests;
    - E2E TC91: add a note, edit the task, reload, and the note is still there.

### Changed
- feat(habits): **Habits page redesigned**.
  - **Today at a glance** at the top: a progress ring with done/scheduled for today, plus three tiles. They show the longest running streak (and which habit), check-ins this week, and the 30-day completion rate.
  - Habits are grouped into **Today** (still to do first, then done) and **Resting today**. The cards sit in a responsive grid: as many ≥300px columns as fit, one column on a phone.
  - **New habit card**:
    - The emoji sits on a tile in the habit's colour, with the schedule spelled out ("3× a week", "Every 2 days", "Mon · Wed").
    - A **last 7 days strip** shows filled = done, ring = missed, dim = rest day, with today outlined.
    - The 🔥 running streak shows next to the best streak.
    - A clear **Check in** button turns into a "Checked in today" badge once done, and done cards get a soft tint.
    - Calendar, edit and delete stay in the header.
  - New `lastNDays` / `habitsOverview` helpers in `utils/habits.ts`, with unit tests.
- fix(habits): red habits and the Delete menu item used `--status-danger`, a token that doesn't exist, so they had no colour. Both now use `--status-urgent`.
- fix(habits): the done-card tint used an invalid `${cssVar}0a` colour and so never showed; it is now `color-mix()`.

### Changed
- feat(account): **Export my data downloads an Excel workbook** (`lumo-export-YYYY-MM-DD.xlsx`) instead of JSON.
  - One sheet per kind of data: Profile and Settings as Field/Value sheets, then Tasks, Completed, Projects, Members, Habits, Habit check-ins and Countdowns as tables.
  - Sheet names follow the app language.
  - Each table has one column for every field seen, with a bold frozen header row and columns sized to their content. Nested values (tags, goals…) are JSON text, and an empty kind still gets its sheet, marked "No records".
  - The workbook is built in the browser by `lib/xlsx.ts`, a small SpreadsheetML writer. It uses `fflate` (MIT, about 8 KB) for the zip container. It escapes text, strips characters XML can't carry, makes sheet names Excel-safe and unique, and caps a cell at Excel's 32,767-character limit.
  - Checked by opening a generated file with openpyxl: it loads without warnings.

### Changed
- feat(settings): **Members redesigned; Settings and Account adapt to the screen and share one layout**.
  - **Members**:
    - a header with a member count, a one-line purpose and an **Add member** button, plus a search box;
    - members as cards: avatar, name, email (or "No email") and how many open tasks they're on, with icon buttons to edit or remove;
    - the grid fits as many 260px+ cards as the column allows (one on a phone);
    - add and edit happen in one dialog on the shared task-dialog frame, with a live avatar preview, initials that follow the name until you type your own, and round colour swatches with a check;
    - removing still asks first.
  - **Settings on a phone**: the tab list becomes a scrollable row above the content instead of a side column that squeezed it.
  - **Account and Change password** now use the same page frame as the other pages (left-aligned, same margins, no centred column) and the same `SettingsSection` / `SettingsRow` as Settings, which stack on a phone. The usage stats stack on a phone too.

### Removed
- feat: **the Notifications feature is gone**.
  - Web:
    - Settings → Notifications: browser-notification permission, morning planning reminder, Q1 due-today alert, evening review reminder;
    - the background scheduler that fired those reminders;
    - the per-task **Reminder** field in Edit task;
    - the browser notification when a focus session ends;
    - the service worker's notification-click handler, and the Today page's `?planning=open` / `?evening=open` links that served it.
  - API (contract first): the `notifications_enabled`, `morning_reminder_time`, `evening_reminder_time` and `due_alerts_enabled` settings fields and the task `remind_at` field. `openapi.json` was regenerated.
  - Backend: settings no longer read or write those fields, and tasks no longer store or return `remind_at`; their tests are removed.
  - The database columns stay, so existing data still syncs and exports and no destructive migration is needed.

### Changed
- feat(projects): **a project's name, emoji, category and colour are edited in a dialog, not inline**.
  - The detail page header is read-only: a colour tile with the emoji, the name as the page title, and the category as a small tag ("Uncategorized" when empty). An **Edit** button next to it opens the edit dialog, so a stray click no longer starts renaming. Colour moved there from the ⋯ menu, which now holds only Archive and Delete. Notes use a note icon, so Edit is the only pencil.
  - **New / Edit project dialog**, restyled on the same frame as the task dialogs:
    - header with a live preview tile (emoji on the chosen colour) and an X;
    - labelled fields using the shared `FieldLabel` and `.input`;
    - a row of emoji quick picks plus a box for your own emoji;
    - round colour swatches with a check mark;
    - footer with Cancel and Save/Create;
    - full screen on phones.

### Fixed
- fix(matrix): **a quadrant with more tasks than fit now scrolls its own list** — before, the extra tasks were clipped with no scrollbar.
  - Cause: the list used `sm:scroll-y`. `scroll-y` is a custom class in index.css, not a Tailwind utility, so the `sm:` prefix generated no CSS, and the list stayed at `overflow: visible` inside an `overflow: hidden` card.
  - Fix: a `.quadrant-list` class with a ≥640px media rule. In the 2×2 grid each list fills its quadrant and scrolls on its own, with a thin scrollbar; on a phone it still grows with its tasks and the page scrolls.
  - Quadrants never get shorter than 220px (`grid-rows-[repeat(2,minmax(220px,1fr))]`). On a short window the board scrolls instead of squeezing them.
  - Guards:
    - a standards test that fails on any Tailwind variant prefix on a class index.css defines itself, plus a check of the quadrant-list rule;
    - Playwright TC90, which fills a quadrant and scrolls it with the mouse wheel. It fails on the old code.

### Changed
- feat(stats): **the Stats page is now a dashboard with charts**.
  - **Range picker** (7 / 30 / 90 days, 30 by default) in one row above everything it scopes.
  - **KPI tiles**, each with an icon:
    - **Tasks completed** and **Focus time**, each with its change against the previous period of the same length (arrow + words, not colour alone) and a sparkline of the range;
    - **Current streak**, with the best streak;
    - **Tasks per active day**.
  - **Daily output**: a column chart with a solid hairline grid, a labelled average line, and a tooltip on hover or keyboard focus (←/→). Each day's whole slot is its hover target.
  - **Highlights**: plain sentences with icons: best day, peak hour, strongest weekday, Q2 share, focus per task.
  - **Where your effort went**: a tall segmented bar by quadrant, using the app's quadrant colours with shares printed inside, then a swatch list with counts and a one-line reading. The readings no longer say "this week".
  - **When you get things done**: a weekday × hour heatmap in one accent hue, with a Less/More scale and a cell readout on hover or arrow keys.
  - **Top projects** and **Top tags** as ranked bars, with project names and emoji.
  - The **All time** summary, habits this week and the weekly share card stay, restyled to match.
  - Each chart also has a screen-reader table of its numbers.
  - Data comes from a pure `computeDashboard(entries, rangeDays, now)` that buckets by local day and hour.
  - Checked in a browser at 1440 and 390 wide with three months of sample data.

### Removed
- feat: **task and project templates are gone** — tasks and projects are simply created directly.
  - Web: the template library, "Save as template" in the task ⋯ menu and the Matrix toolbar's Templates button.
  - API: the four `/v1/templates` endpoints, their contract schemas and OpenAPI entries (regenerated).
  - The `templates` table stays, so rows people already saved are still synced, exported and purged on account deletion.

### Changed
- feat(ux): **one task card, one New task dialog, and a project page that leads with its tasks**.
  - **One task item everywhere.** The Matrix quadrants and the project board now use the same `TaskRow` as Today and a project's list (a denser "card" variant), replacing two separate card components. A task now looks and behaves the same wherever it appears: completion animation, stage, progress, subtasks, progress-updates count, tags, repeat and this-week star in the meta line, and the same actions (Log progress, Start focus, ⋯ Edit / Duplicate / Delete). Board cards, which couldn't be opened before, now open the task.
  - **Deleting a task from the ⋯ menu asks first**, like every other delete in the app. The menu uses colour tokens instead of raw hex.
  - **One New task dialog.** A project's New task (and a group's +) now opens the same Shell-owned dialog as Today and the Matrix, pre-filed into the project. Creating a task inside a project no longer jumps you to the Matrix.
  - **Project page:** the toolbar is laid out like the Matrix's: the same primary **New task** button first, then Notes, Stages, History and Recap. Colour, archive and delete moved behind ⋯. Tasks now come before key goals, and an empty project shows a New task prompt.
  - **Top bar names the section you're in.** Projects, a project's own page, Habits, Stats and Countdown used to say "Today".
  - **Phones:**
    - Matrix quadrants grow with their tasks instead of clipping them, and the Matrix toolbar wraps.
    - Task rows keep only ⋯ on a phone-width screen, so titles no longer collapse to a few letters.
    - The top bar hides its subtitle.
  - Checked in a browser at 1440×900 and 390×844 (Matrix, project list and board, ⋯ menu, New task from a project). Full Playwright UI suite: 87 passed.

### Changed
- feat(tasks): **progress updates get their own panel; the task view, edit form and New task form share one clear layout**.
  - **Progress updates (进展记录) are now a standalone drawer.** It slides in from the right (360–520px depending on the window, full screen on phones), with the composer at the top (cursor already in it) and every dated update below. It opens from three places:
    - the task row: a count badge (latest update as its tooltip), and **Log progress** among the row's hover actions;
    - the task view: a one-line summary showing the count and the latest update.

    The task view no longer embeds the whole log. On touch screens each update's edit and delete buttons stay visible, since there's no hover.
  - **Task view**, top to bottom:
    - header with **Edit** (moved up from the footer) and the X;
    - the description, which wasn't shown before;
    - properties: due date, estimate, repeat, project, tags, pomodoros, owner and collaborators, in two columns where there is room;
    - progress (进度): the stage track, plus the completion as a bar with **Adjust**, which opens the slider in place;
    - the progress-updates summary;
    - subtasks.

    Footer: **Mark complete** on the left, **Start focus** (the main action) on the right.
  - **Edit task** now follows the New task form's order: name and description, quadrant, due date, owner and collaborators. The rest is grouped under **Schedule** (estimate, scheduled time, repeat, reminder) and **Organize** (project, group, stage, tags). Fields sit in two columns where there is room. The completion slider moved out (adjust it from the task view), and repeat is a row of chips like in the New task form.
  - Shared form pieces (`taskForm/QuadrantPicker`, `DuePicker`, `DurationStepper`, `RecurrencePicker`, `FieldLabel`) make the New task and Edit forms identical where they overlap. The estimate steps by 5 minutes.
  - Copy: the completion card is titled 「进度」, so it isn't confused with 「进展记录」; the owner field's clear action reads 「清空」 instead of 「未指定」.
  - Checked in a browser at 1280×720, 1440×900, 1920×1080 and 390×844: every dialog and the drawer fit the window, and footers stay visible.
  - Tests: form pieces (4), drawer (4), progress log (updated), task row (3), task view (5 new, 6 updated), edit form (2 new, 2 updated)
- feat(ui): **the New task, Edit task and task detail dialogs now adapt to the screen**. Before, each used a fixed width (480–520px), its own height rule (60vh, 90vh or viewport − 190px) and a negative top margin. So they looked small on large monitors, changed size with their content, could be clipped at the top of short windows, and the detail dialog's action buttons scrolled out of view.
  - One shared frame (`.task-dialog` in `index.css`): width follows the window (`clamp(480px, 44vw, 720px)`, or up to 760px for the detail dialog). The dialog is never taller than the window, has a minimum height so a short task doesn't shrink to a sliver, and is centred with padding that scales with the window.
  - Only the middle scrolls: the header (title, X) and the footer actions stay in view at any size.
  - On phones (≤ 640px) the dialogs become full-screen sheets.
  - Checked in a browser at 1280×720, 1440×900, 1920×1080, 2560×1440 and 390×844. All three dialogs fit the window with their footer visible, at 563–634px wide on laptops and 720/760px on large screens.
  - The modal-scroll standards test now guards the shared frame for all three dialogs (it checked only the detail dialog's old inline `maxHeight`). Each dialog's tests check the frame classes and that the header and footer sit outside the scrolling body.

### Security
- fix(deps)!: **upgraded zod 3 → 4** (`^4.6.7`) in `@lumo/contracts`, `backend` and `web-app` to close GHSA-mrhx-c7xc-m3w5 (high: validating an oversized constrained collection can exhaust memory). Zod 3 has no patched release, so this is the only fix. Two Zod 4 behaviour changes needed contract work: (1) **Zod 4 applies `.default()` even inside `.partial()`**, so every `XxxUpdateBodySchema = XxxCreateBodySchema.partial()` would have turned a one-field PATCH into a full reset (e.g. renaming a task would set `quadrant` → `unclassified`, `today` → `false`, `tags` → `[]`; projects, habits and countdowns the same). A new `patchBodyOf()` helper in `primitives.ts` strips create-time defaults before making the fields optional, keeping the Zod 3 semantics; it is used for the Task, Project, Habit, Countdown and Person update bodies and pinned by a new `patch.test.ts` (an empty patch parses to `{}`, and a one-field patch carries only that field). (2) The dependency-free Zod → OpenAPI converter read Zod 3 internals (`_def.typeName`); it now reads Zod 4's `_zod.def.type`, and the regenerated `docs/api/openapi.json` is **byte-identical**, so the published API surface is unchanged. URL/e-mail validation was checked to accept and reject exactly the same inputs as before (including `http://localhost:11434` for local AI providers)
- fix(deps): patched high-severity advisories in transitive dependencies with lockfile-only, semver-compatible updates. web-app: `prosemirror-view` 1.42.0 → 1.42.9 (paste-handling XSS, GHSA-c8x8-7fp4-3x9w) and `markdown-it` 14.3.0 → 14.3.3 (quadratic-time DoS, GHSA-r7fv-28h4-cvq7 / GHSA-vfgh-jcmw-g37q / GHSA-gfr2-rv44-r23c / GHSA-253c-mchw-3w2r), both via `@tiptap/pm`. backend: `undici` 7.29.1 → 7.30.1 (TLS validation bypass, redirect cache poisoning, DoS) and `hono` 4.13.7 → 4.13.16 (`serveStatic` double-decode middleware bypass). No `package.json` range changes

### Changed
- refactor(api)!: **the API surface is now generated from a single route registry**, closing a design↔runtime gap that had grown to 54 endpoints. The list of endpoints previously lived in four places that disagreed: a 693-line hand-written OpenAPI document in `backend/src/routes/docs.ts` (22 endpoints), a stale `docs/openapi.yaml` (17), `docs/openapi.generated.json` (component schemas, **no paths at all**), and the Hono router (84). Nothing detected the gap, so the published docs described under a third of the live API. All of it collapses into `packages/contracts/src/registry.ts` (`API_ROUTES`), which declares every endpoint — method, path, auth mode, request and response schemas — referencing the contract Zod schemas. `buildOpenApiDocument()` generates the complete OpenAPI 3.0.3 document from it; the backend serves that at `GET /docs/openapi.json` and `gen:openapi` writes the identical bytes to `docs/api/openapi.json`. `routes/docs.ts` drops from 693 lines to 29 with no schema of its own, and the two stale specs are deleted. **Enforced, not advisory:** a parity test diffs the registry against `app.routes` and fails in *both* directions — a mounted route with no registry entry is undocumented, and a registry entry with no route means the docs promise a 404 — plus a new `make openapi-check` (and CI job) that regenerates the document and fails if the committed one is stale
- refactor(contracts): **migrated every remaining domain into `@lumo/contracts`** — auth, projects, habits, countdowns, settings, focus/completed, storage, and the AI request bodies. This removes the last inline `z.object()` JSON-body validator from the route layer, so credential rules (password strength, username grammar, reserved names), the goal/KPI grammar, habit frequency vocabulary and AI context bounds are now visible to the frontend and to the published docs instead of being buried in a route file. The contract-first standards scan widens from a two-file allow-list (`tasks.ts`, `people.ts`) to a **repo-wide deny-by-default** check — every domain is migrated, so there is nothing left to exempt — and gains guards that `routes/docs.ts` declares no paths and that no response schema exposes a secret-shaped field

### Fixed
- fix(reliability): **`GET /ready` is now bounded** and answers instead of hanging. It ran an unbounded `SELECT 1`; an unreachable database does not refuse the connection, it hangs, so the probe hung with it until the platform's request timeout fired. A load balancer then observes a timeout rather than a clean 503 — a weaker, slower signal that keeps routing real user traffic to a dead instance meanwhile. The probe now races a 2-second deadline (`READINESS_TIMEOUT_MS`) and reports `503 { ok: false, db: "down" }` if the deadline wins. `GET /health` stays shallow by design
- fix(reliability): **the VPS deployment's container logs are now size-bounded.** `docker-compose.prod.yml` had no `logging:` block, so the app's per-request JSON access logs and Caddy's TLS logs both fell into Docker's default `json-file` driver with **no size cap**. At marketing-time traffic, that driver fills the host disk; once full, SQLite refuses every write and the whole app goes 500 — **and** Docker itself starts failing because its driver can't allocate. Now both `app` and `caddy` declare `max-size: 10m`, `max-file: 3` (a 30m cap per service, rotated by Docker) — enough headroom to investigate, low enough to never threaten the disk. The `lumo-logs` named volume is left in place with a note (it would otherwise be a silent behavioural change if `LUMO_LOG_FILE` is re-enabled later). Doc: `docs/ops/vps-deployment.md` notes the caddy log filter `lumo_access`. Closes `docs/business/commercial-plan-post-launch.md` §3.1
- fix(reliability): **on-box backups are now actually wired up.** `bootstrap.sh` didn't install `sqlite3`, `gzip`, or `cron`, and didn't install a cron entry — so the existing `deploy/vps/backup.sh` (a `sqlite3 .backup` + gzip + 14-day retention + opt-in rclone) sat unused on every box provisioned via bootstrap. The DB-backup.yml workflow it was meant to complement needs `TURSO_DATABASE_URL`, which VPS-mode doesn't set, so it always skipped silently — the on-box path was the only real one, and it never ran. `bootstrap.sh` now (a) installs the missing tooling via apt/dnf/yum (whichever the box has), and (b) installs an idempotent nightly 03:15 cron entry writing to `/var/log/lumo/backup.log`, rewriting its own previous entry on re-runs. The finish-setup message points the operator at `crontab -l`, the `RCLONE_REMOTE` env var for off-box durability, and reminds that **an unverified backup is not a backup** (run `backup.sh` and open the `.db.gz` in a throwaway container). Closes `docs/business/commercial-plan-post-launch.md` §3.2 (config-side). The restore drill itself is a one-time operator action, not scriptable into bootstrap.
- fix(observability): **process crashes are written to the structured log** before the process exits. Every deliberate log line goes through `lib/logger.ts` (JSON per line, credential keys redacted, optional `LUMO_LOG_FILE` sink) — but an unhandled rejection or uncaught exception did none of that, because Node's default prints a raw stack trace to stderr and exits. The single most important event in the life of the process produced the one record an aggregator could not index, redaction never touched, and the file sink never received. Crashes now emit `{"level":"error","fatal":true,"signal":…,"reason":…,"stack":…}` and still exit non-zero so the platform restarts. Grep production logs for `"fatal":true`
- fix(api): **rate-limited responses state their own deadline.** A 429 carried no `Retry-After`, so clients guessed — and ours guessed badly: `web-app`'s client retried on the same fixed 300ms/600ms backoff it uses for a network blip, so against the 60-second auth window it spent both retries inside a second, both certain to fail, then surfaced an error the user need never have seen. Every rate-limited response now carries `RateLimit-Limit` / `RateLimit-Remaining` / `RateLimit-Reset`, a rejected one carries `Retry-After` (rounded up, so it never names a deadline that has not passed), and the client waits the stated delay — capped at 30s so a hostile or misconfigured proxy cannot park a request behind a spinner
- fix(perf): **the rate limiter reclaims expired entries again.** Pruning ran when `hits.size % 100 === 0`, which only holds while the map is growing — a limiter that reached a steady population of distinct keys never pruned again and retained every key it had ever seen. On an endpoint keyed by client IP that is an attacker-controlled memory footprint. Replaced with a time-based sweep
- fix(migrations): the `users` table-rebuild migration no longer fails at boot with `SQLITE_CONSTRAINT: FOREIGN KEY constraint failed` (`statementIndex 3` — the rebuild's `DROP TABLE users`). Reported from the Windows desktop build: the backend never started (`Backend did not start in time`) because migrations aborted. Root cause: `DROP TABLE users` performs an **implicit row-delete** of the users it removes, and **libsql enables `PRAGMA foreign_keys` by default** (unlike better-sqlite3, which the old comment assumed) — so on any real database where child tables (`tasks`, `settings`, `people`, …) already reference `users(id)`, that delete violated the FK and bricked every boot. Fresh/empty databases (and the prior test, which seeded a user with no child rows) slipped through, which is why it only surfaced on installed desktop copies with data. Fix: suspend FK enforcement (`PRAGMA foreign_keys = OFF`) around the rebuild `batch()` and restore it in a `finally` (`… = ON`) — the toggle lives outside the transaction because a `PRAGMA foreign_keys` inside `BEGIN…COMMIT` is a silent no-op. Child rows are preserved; enforcement is never left OFF. Regression pinned in `backend/src/test/api/migrate-rebuild.test.ts` (seeds a `tasks` row referencing the user, asserts the rebuild completes, data survives, and FK is re-enabled)
- fix(migrations): made the `users` table-rebuild migration **crash-safe and self-healing**, fixing a production deploy that bricked with `LibsqlError SQL_INPUT_ERROR: table users_new already exists`. Root cause: the rebuild (make `email` nullable + add the username columns — SQLite can't relax `NOT NULL` in place) ran `CREATE users_new → INSERT → DROP users → RENAME` as **four separately auto-committed statements** (each `execRaw` commits on its own). If the process died mid-rebuild — a Render health-check timeout, an OOM/SIGKILL, or the earlier config-related boot failure — it left an orphaned `users_new` while `users.email` was still `NOT NULL`, so the guard re-fired on the next boot and `CREATE TABLE users_new` threw, permanently boot-looping every subsequent deploy. Fix: the whole rebuild now runs as one atomic `batch()` (BEGIN…COMMIT — a crash rolls back entirely, never orphaning), prefixed with `DROP TABLE IF EXISTS users_new` so **already-broken databases self-heal on the next boot**. Audited the rest of `runMigrations`: the single-column `ADD COLUMN` migrations were already idempotent (PRAGMA-guarded); the remaining **multi-column `ADD COLUMN` blocks** (settings AI config, cloud-usage, remote-sync creds, reminder times; and the `tasks.assignee_ids` add+backfill) were the same non-atomic class and are now wrapped in `batch()` so a mid-block crash can't half-apply a block and make its guard skip the rest forever. Regression pinned by `backend/src/test/api/migrate-rebuild.test.ts` (reproduces the exact orphan-`users_new` crash, asserts self-heal + data preservation + idempotency)

### Removed
- **Project templates**: "Save as template" on a project and "From template" on the Projects page are gone, along with the project-template picker and its store actions (`saveFromProject`, `instantiateProject`, `templateApi.createProject`). Task templates are unchanged. The `/v1/templates` API still accepts `kind: "project"`, and existing project templates are kept on the server but no longer shown or used.

### Added
- feat(tasks): **progress log (进展记录) on every task: short dated updates**. Open a task (from a project or anywhere) and, below the completion card, write what moved forward. Each update is kept under its date, newest day first.
  - Composer: a text box ("What moved forward today?"), a date that defaults to today and can be set to an earlier day (not a future one), and **Add update** (or Ctrl+Enter). Escape doesn't close the task while an update is half-written, and if saving fails the text is kept and a toast says so.
  - Timeline: grouped by day ("Today · Sat, Nov 21", "Yesterday · …", then dates). Within a day the latest update comes first, with its time and an "edited" mark when changed. Each update can be edited in place (text and date) or deleted after a confirmation. Only the latest 6 updates show until "Show N earlier".
  - Contract: `TaskProgressNote` `{ id, date, text, created_at, edited_at? }` and `Task.progress_log` (up to 200 notes of up to 2000 characters, ids unique, text trimmed and non-blank). The wire task defaults it to `[]`, so older payloads still parse. OpenAPI regenerated.
  - Backend: `tasks.progress_log_json` (migration; existing tasks start empty) is written on create/PATCH, read back on every route and synced. A recurring task's next occurrence starts with an empty log. Duplicating a task doesn't copy it.
  - Frontend: `useTasksStore.addProgressNote` / `editProgressNote` / `deleteProgressNote` update optimistically, save the whole list, and roll back on failure. The new `TaskProgressLog` component is shown in `TaskDetailModal`. en/zh strings.
  - Tests: contract (6), backend API (5), store (5), component (10), detail modal (1)
- feat(tasks): **a shorter New task form, with the owner as a single choice**.
  - Only the name is required. Shown up front, each with a one-click default: **quadrant** (one compact row, defaults to Q2), **due date** (Today / Tomorrow / Next week, or a date, on one line) and **owner (主责任人)**, a single choice where picking another person replaces the first.
  - Everything else moves under a folded **More options**: collaborators (协作人, several allowed, available once an owner is picked), project, estimate, repeat and tags. When folded, the toggle lists anything set inside (e.g. "1 collaborator · Weekly · #client"), and it opens by itself when a restored draft has something set there. The dialog body scrolls when it is tall.
  - `AssigneePicker` is now two fields, owner and collaborators, still stored as one ordered `assignee_ids` with the owner first. Clearing the owner promotes the first collaborator, so a task with assignees always has an owner. The edit form shows both fields.
  - Tests: picker (6), create form (6 new, 6 updated for More options), edit form (2)
- feat(tasks): **one primary assignee (主责任人) among several**. A task can still have several assignees, but one is always the primary. Rows and matrix cards show only the primary (avatar and name, plus "+N" when others share the task). The task's details list the primary on its own line and the others under "Also assigned".
  - Picking assignees: the first person picked becomes the primary, ☆ on another selected person makes them the primary, and removing the primary promotes the next one. The new `AssigneePicker` is shared by the create and edit forms.
  - Contract: the primary is the **first** id of `assignee_ids` (documented, with a `primaryAssigneeId()` helper), so a task with assignees always has exactly one primary and no field can drift. `assignee_ids` may no longer list the same person twice (400 `VALIDATION_ERROR`). OpenAPI is unchanged.
  - Backend: deleting a person keeps the remaining assignees in order (`ORDER BY key`), so the next one becomes the primary.
  - Tests: contract (4), backend API (4), chip (7), picker (5), create/edit forms (3), detail (2), task row (1)
- feat(projects): **project notes move behind a Notes button and open in a much larger editor**.
  - The project page no longer shows a Notes section. A 笔记 / Notes button in the header opens them, with a dot when the project has notes.
  - The notes dialog is now large: up to 960px wide and 860px tall, with the writing area filling it, 15px text and larger headings. It fits the screen on phones.
  - fix: the last edit is no longer lost when the notes are closed within the 600ms autosave delay. The pending change is saved on close.
  - Tests: page (2), notes dialog (2), editor (3)
- feat(tasks): **the new-task and edit-task forms no longer close by accident, and keep what you typed**.
  - Only the X (or Cancel) closes them. Escape and clicks outside the form are ignored.
  - Input is saved as a draft while you type, in browser storage, so it survives closing the form and reloading the page. Closing with unsaved input asks: **Keep** (comes back next time), **Discard**, or **Keep editing**. Escape or a click outside that question means keep editing, never discard.
  - New task: one draft, the last unfinished task. It is restored when the form next opens, with a "Restored your unfinished task · Clear" bar. It is not restored when the form opens with text of its own (for example from the command palette). Creating the task clears it.
  - Edit task: one draft per task (the 20 most recent). It is restored only while the task is unchanged since editing began, so a stale draft never overwrites newer changes. A "Restored your unsaved changes · Revert" bar shows. Saving or deleting the task clears it. Keeping a draft does not save the task.
  - `useTaskDraftsStore` (zustand `persist`, `lumo.taskDrafts.v1`). `DraftExitDialog` is the keep/discard question. `useModalA11y` gains `{ closeOnEscape: false }`.
  - en/zh strings. Tests: store (5), dialog (4), hook (1), QuickCreate (10), TaskEditModal (7)
- feat(history): **a project's history of closed tasks, including their subtasks**. A 🕒 History button in the project page header opens a side drawer showing only that project's closed tasks, so the feature takes no space on the page. The home page has no history entry point.
  - The drawer shows closed tasks in the home timeline's style, grouped by day (Today / Yesterday / date, with a count per day). Each task shows its completion time, quadrant, time spent, project and tags. Subtasks fold behind a "Subtasks 3/4" summary that expands in place, with done items ticked and struck through. A search box matches titles, subtasks and tags; older history loads 50 at a time; a task can be reopened from the drawer. The drawer goes full-screen on phones and closes with its X or Esc.
  - Contract: `CompletedEntryWire.subtasks`, a snapshot of the task's subtasks when it was closed, and a new `project_id` query filter on `GET /v1/completed` (`CompletedListQuerySchema`; it works with both the `date` and the paged form). OpenAPI regenerated.
  - Backend: `completed_entries.subtasks_json` is written on completion and on focus-session logs. When the column is first added, existing entries are backfilled once from their still-linked task, so history shows subtasks immediately; later task edits or deletion never rewrite history. The column syncs.
  - Backend: `project_id` is validated (400 `VALIDATION_ERROR` if malformed) and applied as a parameterized clause, so paging with a cursor stays inside the project.
  - Frontend: `useHistoryStore` loads lazily, only when the drawer opens, scoped to the project. Switching projects clears the old entries at once, and a late response from an earlier load is dropped. `api.listCompletedPage(cursor, limit, projectId)` reads one keyset page. Each item drops its project chip, since every entry is in this project.
  - en/zh strings. Tests: contract (4), backend API (9) and sync (1), client (4), store (8), drawer (13), timeline (1)
- feat(tasks): **subtasks can have one owner**. Each subtask row in the task detail shows its owner's avatar (or a faint "+" on hover). Clicking it opens a small menu with "Unassigned" and each person. The menu opens upward when there is no room below. Owners also show in the history drawer's subtask list.
  - Contract: `Subtask.assignee_id` (optional and nullable, the same id grammar as other ids). Older subtasks without it still parse.
  - Frontend: `useTasksStore.setSubtaskAssignee(taskId, subtaskId, personId | null)` updates optimistically, saves the whole subtask list and rolls back on failure (with a toast).
  - Tests: contract (2), backend snapshot (1), store (3), detail modal (3), history drawer (1)
- feat(projects): **the stages section is hidden by default**. A "流程 / Stages" toggle in the project header (with the stage count) shows or hides the stages section above the tasks, so the stage editor stays out of the way until needed. Tests: page (1)
- feat(projects): **drag groups to reorder them**. Each named group has a ⠿ grip handle that shows on hover. Dragging it onto another group puts it in that group's place, and an accent line shows where it will land. The handle also moves the group with ↑/↓, and the menu's Move up / Move down still work. A group drag uses its own MIME type (`application/x-lumo-section`), so it is never mistaken for a task drop. Ungrouped stays first and is not a target. Tests: component (5)
- feat(projects): **custom task stages with a stage track**. Each project defines its own ordered workflow (e.g. 需求 → 设计 → 开发 → 测试 → 上线), and each task records which stage it is in. The UI shows every stage, with the current one highlighted. Contract-first:
  - `ProjectStage { id, name }`; `Project.stages` (ordered, at most 12, unique ids, default `[]`); a nullable `Task.stage_id`. New error code `INVALID_STAGE`. OpenAPI regenerated.
  - Backend: migrations add `projects.stages_json` and `tasks.stage_id`. A task's stage must exist in its own project (create and PATCH, tenant-scoped). Moving a task to another project clears its stage. Deleting a stage clears it from its tasks in the same atomic batch, stamped with the same HLC so it syncs. A recurring task's next occurrence starts with no stage (like progress resetting to 0%). Both columns sync.
  - Frontend:
    - `StageTrack` component. The full stepper shows done stages with ✓, the current stage as a filled, glowing node with a bold accent label, and upcoming stages dimmed, with lit connectors up to the current stage. The compact form is a segment bar plus "Build 3/5".
    - A **阶段** section on the project page, above the task list, shows the track with task counts per stage. Edit mode adds, renames, reorders and deletes stages; deleting a stage that still has tasks asks first.
    - The task detail view's progress card is now a **进展** card. It shows the clickable stage track (saves on click, shows a saving state, plus a Clear stage action), then the completion editor.
    - Project task rows show the compact track, and the edit form has a Stage picker.
  - en/zh strings. Tests: contract (8), backend API (11) and sync (2), client (2), `StageTrack` (11), `ProjectStagesEditor` (10), detail view (4), task row (2), edit form (2), project page (1)
- feat(projects): **custom task groups inside a project**. A project's tasks can be organized into user-defined groups such as Design / Build / QA, and the Tasks section takes less space. Contract-first:
  - `ProjectSection { id, name }`; `Project.sections` (an ordered list, at most 30, unique ids, default `[]`); and a nullable `Task.section_id`. New error code `INVALID_SECTION`. OpenAPI regenerated.
  - Backend: migrations add `projects.sections_json` and `tasks.section_id`. A task's group must exist in its own project (enforced on create and PATCH, tenant-scoped). Moving a task to another project drops its old group unless a new one is given. Removing a group ungroups its tasks in the same atomic batch, stamped with the same HLC so the change syncs. A recurring task's next occurrence stays in its group. Both columns sync.
  - Frontend: a new `ProjectTaskGroups` list on the project page. Each group is collapsible, with a count, a "+" to add a task straight into it, and a menu to rename, move up/down or delete it (with a confirmation; tasks are kept and move to Ungrouped). Tasks move between groups by drag-and-drop, or with the new Group picker in the edit form for touch devices. Tasks without a group, or whose group was deleted, collect under "Ungrouped". A project with no groups still renders as a plain list. Grouped rows use the compact row style.
  - The full-width "Add task" bar below the list is replaced by a compact "+ Add task" button (plus "Add existing task") in the Tasks header.
  - en/zh strings. Tests: contract (8), backend API (14) and sync (2), client (3), `ProjectTaskGroups` (14), QuickCreate (2), edit form (4), page header (1)
- feat(tasks): **task completion percentage (`progress`, 0–100)**. Users can set and adjust how far along a task is, separately from marking it done. Contract-first: `progress` is a required whole number 0..100 on `TaskWire`, defaults to 0 in `TaskCreateBody` and is optional in `TaskUpdateBody`; OpenAPI regenerated. Backend: new `tasks.progress INTEGER NOT NULL DEFAULT 0` migration (existing tasks start at 0%), create/PATCH persistence (a PATCH that omits it leaves it untouched), recurring tasks spawn their next occurrence at 0%, and the field syncs. The sync row schema rejects a `null`, fractional or out-of-range value as `400 INVALID_ROW`, while an older client that omits it gets the default. Frontend: a new `TaskProgress` module with a read-only `TaskProgressBar` (shown on task rows and Matrix cards once progress is above 0, success-colored at 100%) and a `TaskProgressEditor` with a large readout, status pill (Not started / In progress / Done), a token-styled range slider, 0/25/50/75/100 presets and a "Match subtasks (N%)" shortcut. The task detail view edits it in place: it saves when the slider is released or a preset is clicked, disables the editor and shows "Saving…" while the request runs, and reverts on failure. The edit form saves it with the rest of the task. en/zh strings. Tests at every layer: contract (7), backend API (6) and sync (3), client mapping (3), components (19), and the detail/edit/row/matrix integration (11)
- feat(web): **assignee names on task rows and Matrix cards.** Assignees used to show only as small initial avatars, so you couldn't tell who owned a task without opening it. A new `AssigneeChip` shows each avatar with the person's name: on Today/Project rows it's a pill in the trailing assignee slot (up to two names, then `+N`); on Matrix cards the first name (`+N`) goes in the meta line under the title, so it takes no width from the title. Names truncate at a fixed max width so long names don't change the layout, and below the `sm` breakpoint the row moves the chip into its meta line. The tooltip and `aria-label` always list every assignee in full, with a locale-aware separator (`, ` / `、`). Frontend-only, no API change
- feat(feedback): **in-app feedback with admin review** (#473 follow-up) — any signed-in user can send feedback (bug / idea / question / other) from the About & Support tab and see the team's status + reply on their own list, without leaving the app; the public GitHub Issues link stays. Contract-first (`@lumo/contracts/feedback`): `POST`/`GET /v1/feedback` (rate-limited submit, own list + an `isAdmin` capability flag) and admin-only `GET`/`PATCH /v1/admin/feedback` (queue + status/reply). Admin is an **email allow-list** (`LUMO_ADMIN_EMAILS`, comma-separated, case-insensitive) rather than a DB role — power stays out of the database (a DB leak grants nobody admin) and suits the single-tenant model (ADR-0004); the frontend reveals the admin triage panel only when the backend reports `isAdmin`. New server-side `feedback` table (not syncable) added to `USER_SCOPED_TABLES` so account deletion purges it (GDPR-erasure guard). New `FORBIDDEN` (403) error code; OpenAPI component schemas generated. Four test layers: contract (13), backend API (12: create/list/conformance/isAdmin/reply round-trip/404), backend security (5: 401/403 gate, empty allow-list grants nobody, case-insensitive match), frontend component (6)
- feat(settings): in-app **About & Support** tab (#473) — a monitored, account-free way to report bugs / send feedback from inside the app, linking to the project's public GitHub issue tracker (opens in a new tab, `rel=noopener`). No backend/contract change — a plain external link. en/zh parity; extends `SettingsPage.tabs.test`
- feat(logging): optional **local file sink** for the backend logger (`LUMO_LOG_FILE`) — self-hosted / VPS deployments can keep JSON-line logs on disk (in addition to stdout/stderr) with no hosted aggregator or Sentry. Goes through the single logger seam so the level filter and secret redaction apply first; a write failure disables the sink with a one-time diagnostic and never throws into a request. 5 new logger tests; `docs/ops/logging.md` updated
- chore(marketing): consolidated to a **single canonical marketing site** — the Astro `website/` (published to `gh-pages`); removed the superseded static `landing/` and its `deploy-landing.yml`. Carried the truthful-copy reconciliation to `website/` (FAQ "end-to-end / private" wording implied E2E encryption; reworded to state data is stored on our servers, used only to run the account, no third-party ad trackers, open source)
- chore(commercial): **commercialization-readiness prep** (free-beta phase; docs + CI only, no app-logic change) — CI now runs `npm audit` on `packages/contracts` (it ships in the production backend bundle) + a matching Dependabot entry; a committed, **opt-in** scheduled DB-backup workflow (`db-backup.yml`) that skips cleanly until `TURSO_DATABASE_URL` is set; new ops runbooks (`docs/ops/reliability-monitoring.md`, `docs/ops/runbook.md`) and a `docs/security/pre-launch-security-review.md`; `docs/architecture/overview.md` corrected to the real stack (`@libsql/client` + raw parameterized SQL, no Drizzle/Postgres, no service layer); and the landing privacy copy made **truthful across desktop vs hosted** (desktop-only "offline/no-account/nothing-sent" claims scoped to desktop; "zero telemetry" → "no third-party ad tracking"). Tracked in epic #476
- feat: GitHub login (#15) — the only third-party sign-in; the Google/Apple stubs were removed. **Web-only** and **env-gated with graceful degradation**: the flow activates solely when `LUMO_GITHUB_CLIENT_ID` + `LUMO_GITHUB_CLIENT_SECRET` are set. When unset, `GET /v1/auth/github/config` reports `{ githubEnabled: false }` and the login page HIDES the button (so a not-yet-credentialed production stays clean), while `GET /v1/auth/github/start` returns 501 `OAUTH_NOT_CONFIGURED` as a backstop. Server-side Authorization-Code flow (`lib/githubOauth.ts`, fixed GitHub hosts only — SSRF-safe; `client_secret` from env, never logged): `/start` mints a single-use CSRF `state` and 302s to GitHub (`scope=read:user`); `/callback` validates+consumes `state` (invalid → 400 `OAUTH_STATE_INVALID`), exchanges the code and fetches the profile server-side, then either logs into the account already bound to that `github_user_id` or creates a NEW username-only account (username derived from the GitHub `login`, de-duped; **GitHub email is NOT auto-trusted** — email stays NULL/unverified, and a one-time recovery code is issued as in normal registration). The Lumo session is handed to the SPA via a **one-time handoff code** (`POST /v1/auth/github/exchange`, single-use) — tokens are never placed in a URL fragment. `POST /v1/auth/github/link` (authenticated) binds an identity to the current account (409 `GITHUB_ALREADY_LINKED` if it's bound elsewhere). New SPA route `/oauth/github` exchanges the handoff and routes into the app (→ `/login` on failure). Contract-first: new `OAUTH_NOT_CONFIGURED` (501), `OAUTH_STATE_INVALID` (400), `OAUTH_EXCHANGE_FAILED` (502), `GITHUB_ALREADY_LINKED` (409) error codes. DB: `users.github_user_id` (partial-unique index), single-use short-lived `oauth_states` + `oauth_handoffs` tables. Desktop keeps username/password (desktop OAuth is an additive follow-up)

### Changed
- feat: Mandatory login (#14) — signing in is now required to use the app; the "返回"/"continue without an account" escape hatches were removed from the auth screens (the shared `AuthShell` back button now renders only when a caller supplies an explicit destination). The route guard was extracted to a unit-tested policy (`guardRedirect`) that keeps the public routes — sign-in, registration, **password recovery, email verification, and the legal pages** — reachable while signed out. Local-first is unchanged: the desktop app still stores your data locally; you simply sign into a local account for user isolation

### Fixed
- fix(deploy): backend now **fails fast at boot with a clear message on a misconfigured database** instead of dying cryptically mid-migration (which on Render surfaces only as a generic "deploy failed" / health-check timeout). New pure validator `backend/src/db/dbConfig.ts` (called from `index.ts` alongside the secret check) rejects the common cloud footguns — `TURSO_DATABASE_URL` set without `TURSO_AUTH_TOKEN` (or vice-versa), and a `file:`/scheme-less database URL — before the first DB round-trip. The boot log now also prints the resolved DB mode (`local`/`replica`/`cloud`) and the migration-failure path names that mode so the deploy log points at the right knob. Also aligned `backend` `npm start` to run the esbuild bundle (`node dist/bundle.cjs`) so it matches the Render `startCommand` (it previously ran the unbundled `dist/index.js`)
- fix(deploy): removed two dangling absolute-path `node_modules` **symlinks** (`backend/`, `packages/contracts/`) that had been committed to git — they resolved to nothing on a clean Render/CI checkout and could break the install/build. They slipped past `.gitignore` because `node_modules/` (trailing slash) matches directories only, not symlinks; both ignore files now use `node_modules` (no slash) so this can't recur
- ci: added a **Render deploy check** to the CI gate (门禁) — a `render-deploy-check` job reproduces the exact Render backend `buildCommand` (contracts `ci`+build → backend `npm ci --include=dev` → `npm run build`) and then boot-smoke-tests the emitted `dist/bundle.cjs`: it starts the bundle with production env, polls the `/health` check Render uses, and registers a user (expects 201). Wired into the aggregate `ci` job's `needs`, so a broken build or a non-booting bundle now fails CI instead of failing on Render
- chore(deploy): hardened `render.yaml` — `autoDeploy: true` on both services (avoid version skew), and documented the feature env vars operators must set (`LUMO_APP_BASE_URL` for reset/verification email links + OAuth callback origin; `LUMO_EMAIL_PROVIDER`/`LUMO_EMAIL_FROM`/`LUMO_RESEND_API_KEY` for real transactional mail; `LUMO_GITHUB_*` for the GitHub login) plus a clearer `VITE_API_BASE` note (inlined at build time, must match backend CORS)
- security: `POST /v1/auth/bind-email` now invalidates any outstanding email-verification tokens when the bound email changes — a stale link from a previously-bound address can no longer flip `email_verified` on for a newly-bound, unconfirmed email (verification tokens carry only the userId, not the target address)
- fix: the `/verify-email` page's CTAs (and the removed back button) no longer dead-end at `/today` for a signed-out visitor — they route to sign-in under the mandatory-login guard
- chore: removed dead `makeInitials()` from the auth route (superseded by username-derived initials)

### Added
- feat: Username-first auth (#17) + password recovery (#16) — registration now collects only `username` + `password` (no email); `POST /v1/auth/signin` authenticates by username (case-insensitive). Email is optional and bound AFTER registration via `POST /v1/auth/bind-email` (goes through the existing verification flow; the "verify your email" banner only shows once an email is bound-but-unverified). Every account gets a one-time **recovery code** (`LUMO-XXXX-XXXX-XXXX-XXXX`, Crockford base32, stored hashed, shown once at registration) that resets a password offline via `POST /v1/auth/recovery/reset`; `POST /v1/auth/recovery-code/regenerate` rotates it. Two recovery channels surfaced from one "forgot password" entry (email link + recovery code). Contract-first: `username` added to the user profile, `email` made nullable, new `USERNAME_TAKEN` (409) + `INVALID_RECOVERY_CODE` (400) error codes. DB: `users.username`/`username_lower` (partial-unique), `email` made genuinely nullable via a guarded table-rebuild with backfill, new single-use `recovery_codes` table
- feat: Email verification (soft) — registration issues a single-use token and emails a confirmation link; accounts start unverified (`emailVerified` on the profile), a dismissable "verify your email" banner nudges the user, and `POST /v1/auth/verify-email` + `POST /v1/auth/resend-verification` + `/verify-email` page complete the flow. Non-blocking; reuses the `sendEmail()` provider layer. New `INVALID_VERIFICATION_TOKEN` error code
- feat: Production-grade structured logging — leveled logger (`debug`/`info`/`warn`/`error`) with `LUMO_LOG_LEVEL` config, a consistent base envelope (`service`/`env`/`version`) on every JSON line, and mandatory secret redaction of credential-like fields. Audit log now flows through the same seam (`category: "audit"`); route error paths log structured + `requestId`-correlated instead of ad-hoc `console.error`. Docs: `docs/ops/logging.md`
- feat: Password reset flow — `POST /v1/auth/forgot-password` (enumeration-safe) + `POST /v1/auth/reset-password` (short-lived single-use token; resets password, bumps session version, revokes refresh tokens). New `/forgot-password` and `/reset-password` web pages; login page "Forgot password" wired. Provider-agnostic `sendEmail()` lib (Resend + dev transport) behind `LUMO_EMAIL_*` env
- feat: Account data export (GDPR/CCPA) — `GET /v1/user/export` returns a secret-free JSON bundle of all user-scoped data; surfaced in Account → Data & privacy as a download. Contract-first (`DataExportWire`)
- feat: Account deletion (right to erasure) — `DELETE /v1/user` cascades across every user-scoped table; surfaced in Account → Danger zone behind an email-typing confirmation. Contract-first (`DeleteAccountResponse`)
- feat: Bilingual Privacy Policy and Terms of Service pages at `/legal/privacy` and `/legal/terms`, linked from the registration consent line and the marketing footer (content pending legal review)
- docs: `docs/business/launch-checklist.md` (P0/P1/P2 public-beta readiness) and `docs/business/go-to-market.md` (promotion plan)
- feat: Server-side task keyword search — `GET /v1/tasks?q=` filters by title/description (both locales), case-insensitive, LIKE-wildcard-escaped, contract-first (`TaskListQuerySchema`); `api.listTasks(q?)` on the web client
- ci: GitLab CI/CD migrated from GitHub Actions (`.gitlab-ci.yml`) — 13-job gate, tag Release, manual Windows packaging; `.gitlab/` issue/MR templates, root `CODEOWNERS`, `docs/process/engineering-process.md`
- feat: Habit check-in dialog + daily check-in badge (PR #126)
- feat: Optimize completed timeline visual — extracted CompletedTimeline component with 14 unit tests (PR #130)
- feat: AI auto PR code review workflow (PR #131)
- docs: Industry-standard bilingual documentation — README.md (EN), README.zh.md (ZH), updated docs/architecture/overview.md, CHANGELOG.md, new docs/product/roadmap.md (Issue #129)
- Engineering standards documentation (CONTRIBUTING.md, docs/architecture/overview.md)
- Code review checklist and standards
- Custom Claude Code commands (/check-tests, /commit-push-pr, /triage-issues)
- Cross-platform development tools
- GitHub issue templates (Epic, Story)
- Architecture Decision Records (ADR) framework
- Automated issue lifecycle management
- Issue auto-triage workflow
- Release automation workflow

### Changed
- Improved PR template with ECC skills integration and comprehensive checklist
- Enhanced CLAUDE.md with multi-role collaboration guidelines

### Fixed
- test: Migrated the backend integration suite (`integration.test.ts`), the daily DFX regression suite (`dfx.integration.test.ts`), and all Playwright/Electron e2e specs to the username-first auth contract (#17) — register/signin now use `{ username, password }`, the profile asserts `username` + `email: null`, the register e2e flow drives the new one-time recovery-code gate, and the `#387` robustness ACs were rewritten to pin the username validation bounds (charset / length / reserved / min) instead of the removed email-shape + `name`-length bounds. Fixes RED CI on the integration + e2e jobs
- fix: Production frontend no longer silently falls back to `localhost:47291` when `VITE_API_BASE` is unset — it logs a loud error and falls back to same-origin `/v1`
- fix: Dead landing-page footer links (Privacy, Terms, Contact, Documentation, Changelog) now point to real destinations
- Removed hardcoded Windows-specific paths from .claude/settings.json

---

## Version History Format

For each new version, add a section like:

```markdown
## [1.0.0] - 2026-01-15

### Added
- Feature one
- Feature two

### Changed
- Existing feature improvement

### Deprecated
- Old feature (will be removed in 2.0.0)

### Removed
- Removed feature

### Fixed
- Bug fix

### Security
- Security patch
```

---

## Release Notes Guidelines

### When to Release

- **Patch**: Bug fixes, minor improvements (can be released weekly)
- **Minor**: New features (released as needed)
- **Major**: Breaking changes (coordinate with team)

### Before Releasing

1. Ensure CI/CD passes
2. Update CHANGELOG.md
3. Update version in package.json files
4. Create Release on GitHub
5. Deploy to production

### Commit Message Format

Changes should use Conventional Commits:
- `feat:` for features
- `fix:` for bug fixes
- `docs:` for documentation
- `refactor:` for refactoring
- `test:` for tests
- `ci:` for CI/CD
- `chore:` for maintenance

---

## [1.0.0] - TBD

This will be the first stable release of lumo-task-web.

### Planned for 1.0.0
- [ ] Core task management features
- [ ] User authentication
- [ ] Real-time task updates
- [ ] Mobile-responsive design
- [ ] API documentation
- [ ] User guide and tutorials

---

## How to Update CHANGELOG

### Automatically (Recommended)
When a PR is merged, the CHANGELOG is automatically updated based on commit messages.

```bash
# PR commit message
feat(tasks): add task filtering

# After merge, CHANGELOG.md is updated:
## [Unreleased]
### Added
- Add task filtering capability
```

### Manually
If automatic update didn't work, manually add to `## [Unreleased]` section:

1. Open CHANGELOG.md
2. Find the `## [Unreleased]` section
3. Add your change under appropriate subsection (Added, Changed, Fixed, etc.)
4. Keep entries organized and user-friendly

### Example Entry

```markdown
### Added
- Task filtering by priority and due date (#123)
- API endpoint `/api/tasks/filter` for task queries

### Fixed
- Incorrect task count in sidebar (#456)

### Changed
- API response format for bulk task operations (BREAKING CHANGE: see migration guide)
```

---

## Linking Issues

Use issue numbers to link changes to the tracking system:

```markdown
### Added
- New notification system (#789)

### Fixed
- Memory leak in task list component (#790)
```

These will automatically link to GitHub issues.

---

## Breaking Changes

Always mark breaking changes clearly:

```markdown
### Changed
- **BREAKING CHANGE**: API response format changed from XML to JSON
  - Migration guide: See API documentation at /docs/migration-v2.0.md
  - Affects: All API clients
```

---

## Pre-release Versions

For alpha, beta, or RC versions:

```markdown
## [2.0.0-beta.1] - 2026-02-01

### Added
- Experimental real-time sync feature

### Known Issues
- Real-time sync may cause high CPU usage (issue #999)
```

---

## Archive

Old releases are tagged in Git:
```bash
git tag v1.0.0
git log --oneline v1.0.0
```

View archived releases: https://github.com/lumoryxr/lumo-task-web/releases

---

## Questions?

- Check [Semantic Versioning](https://semver.org/) for version format
- See [Keep a Changelog](https://keepachangelog.com/) for format best practices
- Review [.github/VERSION.md](.github/VERSION.md) for versioning policy
- Check [CONTRIBUTING.md](.github/CONTRIBUTING.md) for commit conventions
