/**
 * Real API client — talks to the local Hono/SQLite backend.
 *
 * Base URL is resolved once at startup:
 *  - Electron: port from Electron IPC (injected by main.cjs)
 *  - Web:      VITE_API_BASE env var. In a production build without it, we log a
 *              loud error and fall back to same-origin "/v1" (never localhost).
 *  - Dev:      VITE_API_BASE, or http://localhost:47291/v1
 *
 * JWT token is stored in localStorage and attached to every request.
 */

import { GATEWAY_STATUS, markOnline, requestConnectionCheck } from "@/lib/connection";
export { isConnectionError } from "@/lib/connection";
import type { AppSettings, BreakdownResponse, CompletedEntry, CountdownEvent, Habit, HabitLog, Person, PetChatMessage, Project, Task, TaskCreateInput, TaskUpdateInput, TaskCompleteResponse, User } from "@/types/task";
import type {
  SyncStatusResponse,
  SyncCycleResponse,
  DataExportWire,
  AiQuota,
  AdminAiUsageResponse,
  AdminAiUserUsage,
  AdminAuditQuery,
  AdminAuditResponse,
  AdminOpsOverview,
} from "@lumo/contracts";
import type {
  FeedbackListResponse,
  FeedbackWire,
  AdminFeedbackWire,
  CreateFeedbackInput,
  CreateFeedbackResponse,
  UpdateFeedbackInput,
  AdminFeedbackListResponse,
  AdminFeedbackUpdateResponse,
  AccountIdentitiesWire,
  SendEmailCodeResponse,
  IdentityProvider,
  GithubLinkStartResponse,
  GithubReauthStartResponse,
  ReauthInput,
  OAuthAccess,
  OAuthAuthorizationRequestWire,
  OAuthDecisionResponse,
  OAuthGrantWire,
  OAuthGrantListResponse,
} from "@lumo/contracts";
import { ApiError } from "@/api/ApiError";

// ── Base URL ─────────────────────────────────────────────────────────────────

let resolvedBase: string | null = null;

async function getBase(): Promise<string> {
  if (resolvedBase) return resolvedBase;
  if (typeof window !== "undefined" && window.electronAPI?.isElectron) {
    const port = await window.electronAPI.getApiPort();
    resolvedBase = `http://127.0.0.1:${port}/v1`;
  } else {
    const configured = import.meta.env.VITE_API_BASE as string | undefined;
    if (configured) {
      resolvedBase = configured;
    } else if (import.meta.env.PROD) {
      // A production bundle shipped without VITE_API_BASE must NOT silently point
      // at localhost — every user's app would look broken with no clue why. Fail
      // loudly and fall back to same-origin `/v1` (correct when the API is served
      // behind the same host), which is far less wrong than a dev localhost port.
      console.error(
        "[lumo] VITE_API_BASE was not set at build time. Falling back to same-origin '/v1'. " +
          "Set VITE_API_BASE to your backend URL in the production build to fix this."
      );
      resolvedBase = "/v1";
    } else {
      resolvedBase = "http://localhost:47291/v1";
    }
  }
  return resolvedBase;
}

// ── Token ─────────────────────────────────────────────────────────────────────

const TOKEN_KEY = "lumo.token";
const REFRESH_KEY = "lumo.refresh_token";

// Prevents concurrent 401s from firing multiple lumo:session-expired events.
let sessionExpiredNotified = false;

function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

function setToken(token: string) {
  sessionExpiredNotified = false;
  localStorage.setItem(TOKEN_KEY, token);
}

function clearToken() {
  localStorage.removeItem(TOKEN_KEY);
}

function getRefreshToken(): string | null {
  return localStorage.getItem(REFRESH_KEY);
}

function setRefreshToken(token: string) {
  localStorage.setItem(REFRESH_KEY, token);
}

function clearRefreshToken() {
  localStorage.removeItem(REFRESH_KEY);
}

// A single in-flight refresh shared by all concurrent 401s. Refresh tokens are
// single-use with server-side reuse detection, so two parallel refreshes with
// the same token would trip the theft guard and revoke the whole family. This
// guard ensures exactly one rotation happens; everyone else awaits its result.
let refreshPromise: Promise<boolean> | null = null;

async function tryRefresh(): Promise<boolean> {
  if (refreshPromise) return refreshPromise;
  const rt = getRefreshToken();
  if (!rt) return false;
  refreshPromise = (async (): Promise<boolean> => {
    try {
      const base = await getBase();
      const res = await fetch(`${base}/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken: rt }),
      });
      if (!res.ok) {
        clearRefreshToken(); // unknown/expired/revoked → stop trying
        return false;
      }
      const data = await res.json().catch(() => null);
      if (data?.token) setToken(data.token);
      if (data?.refreshToken) setRefreshToken(data.refreshToken);
      return Boolean(data?.token);
    } catch {
      return false; // network blip — keep the refresh token, try again later
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

// ── Resilience config ───────────────────────────────────────────────────────
//
// Slow or flaky networks must never leave the UI stuck on an infinite spinner,
// and a transient blip on a read should self-heal without bothering the user.
//
//  • Timeout — every attempt is abort()ed after REQUEST_TIMEOUT_MS so a request
//    that never responds rejects with a clear "请求超时" error.
//  • Retry — only *idempotent* reads (GET) are retried, on network failures,
//    timeouts, and transient (gateway/overload) statuses. Writes are NEVER
//    retried, so a slow POST can't silently duplicate a row.
//  • 500 is deliberately NOT retryable: it's usually a deterministic app error,
//    not a blip, so retrying just delays the inevitable failure.

const REQUEST_TIMEOUT_MS = 15_000; // per-attempt cap

/**
 * AI chat needs far longer than an ordinary API call: a turn can be several
 * sequential model rounds (decide → run a tool → answer), and a sleeping free
 * Render instance adds a cold start before any of that. The backend caps the
 * whole turn at ~40 s and then answers with a "that took too long" reply, so
 * this only has to outlast that plus a cold start. Chat is a POST, so it is
 * never retried — a long wait cannot duplicate an action.
 */
export const AI_CHAT_TIMEOUT_MS = 90_000;

/**
 * A request that got no response before its timeout. Kept as an Error whose
 * message starts with "请求超时" (what callers and logs already look for) but
 * typed, so the AI chat can show a friendly message instead of a raw URL.
 */
export class RequestTimeoutError extends Error {
  readonly timeoutMs: number;
  constructor(url: string, timeoutMs: number) {
    super(`请求超时 (${url})`);
    this.name = "RequestTimeoutError";
    this.timeoutMs = timeoutMs;
  }
}

/**
 * The request never reached the backend (DNS, refused, offline, CORS-blocked
 * network error). Same message as before ("无法连接到服务器 …"), now typed.
 */
export class ConnectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConnectionError";
  }
}

/**
 * A normal request still waiting after this long is a hint the backend may be
 * asleep or gone: ask the connection monitor to probe /health. The probe, not
 * this hint, decides whether the "connecting" notice shows.
 */
const SLOW_REQUEST_HINT_MS = 3_000;

const MAX_RETRIES = 2; // total attempts = 1 + MAX_RETRIES
const RETRY_BASE_DELAY_MS = 300; // exponential backoff base (300ms, 600ms)
const RETRYABLE_STATUS = new Set([408, 429, 502, 503, 504]);

// Longest server-stated delay we will actually wait. A hostile or misconfigured
// proxy can send `Retry-After: 86400`; honouring that literally would park the
// request behind a spinner for a day. Past this ceiling we fall back to our own
// backoff and let the attempt fail normally, which the UI can report.
const MAX_RETRY_AFTER_MS = 30_000;

function isIdempotent(method: string): boolean {
  return method === "GET";
}

/**
 * The server's own answer to "when should I come back?", in ms.
 *
 * Returns null when the header is absent, unparseable, or beyond
 * MAX_RETRY_AFTER_MS — in each case the caller falls back to exponential
 * backoff. Only the delta-seconds form is handled: that is what our backend
 * sends, and the HTTP-date form buys nothing here.
 */
function retryAfterMs(res: Response): number | null {
  const raw = res.headers?.get?.("Retry-After");
  if (!raw) return null;
  const seconds = Number(raw.trim());
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  const ms = seconds * 1000;
  return ms > MAX_RETRY_AFTER_MS ? null : ms;
}

function backoff(attempt: number, overrideMs?: number | null): Promise<void> {
  // attempt is 1-based for the first retry.
  const delay = overrideMs ?? RETRY_BASE_DELAY_MS * 2 ** (attempt - 1);
  return new Promise((resolve) => setTimeout(resolve, delay));
}

// ── Fetch helper ──────────────────────────────────────────────────────────────

async function req<T>(
  method: string,
  path: string,
  body?: unknown,
  opts?: { idempotencyKey?: string; timeoutMs?: number }
): Promise<T> {
  const timeoutMs = opts?.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const base = await getBase();
  let token = getToken();
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (token) headers["Authorization"] = `Bearer ${token}`;
  if (opts?.idempotencyKey) headers["Idempotency-Key"] = opts.idempotencyKey;
  const retryable = isIdempotent(method);
  const isAuthPath = path.startsWith("/auth/");
  // One transparent access-token refresh per call: a 401 is rejected at the auth
  // middleware before the handler runs, so retrying once after a refresh is safe
  // even for writes (the original never executed → no duplicate).
  let refreshAttempted = false;

  // Long calls (AI chat waits up to 90 s on purpose) are slow by design, so
  // their slowness and timeouts say nothing about the connection.
  const watchSlowness = timeoutMs <= REQUEST_TIMEOUT_MS;

  for (let attempt = 0; ; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const slowHint = watchSlowness ? setTimeout(requestConnectionCheck, SLOW_REQUEST_HINT_MS) : undefined;

    let res: Response;
    try {
      res = await fetch(`${base}${path}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
    } catch (networkErr) {
      clearTimeout(timer);
      clearTimeout(slowHint);
      const isTimeout = networkErr instanceof Error && networkErr.name === "AbortError";
      if (!isTimeout || watchSlowness) requestConnectionCheck();
      // Idempotent reads retry on network errors / timeouts; writes never do.
      if (retryable && attempt < MAX_RETRIES) {
        await backoff(attempt + 1);
        continue;
      }
      if (isTimeout) {
        throw new RequestTimeoutError(`${base}${path}`, timeoutMs);
      }
      const detail = networkErr instanceof Error ? networkErr.message : String(networkErr);
      throw new ConnectionError(`无法连接到服务器 (${base})：${detail}`);
    }
    clearTimeout(timer);
    clearTimeout(slowHint);
    // Any real answer means the backend is there; a gateway error (Render
    // restarting or waking) means it is not, so probe.
    if (GATEWAY_STATUS.has(res.status)) requestConnectionCheck();
    else markOnline();

    if (!res.ok) {
      // Retry transient (gateway/overload) statuses for idempotent reads before
      // consuming the body or surfacing the error.
      if (retryable && RETRYABLE_STATUS.has(res.status) && attempt < MAX_RETRIES) {
        // Prefer the server's stated deadline over our guess. Against a
        // 60-second rate-limit window the default backoff retries twice inside a
        // second, both attempts certain to fail; Retry-After makes the wait
        // match the window that is actually open.
        await backoff(attempt + 1, retryAfterMs(res));
        continue;
      }
      // 401 with a token present (not during login/register) means session expired.
      // Guard token && to avoid mis-firing on wrong-password 401s at the login page.
      // Deduplicate concurrent 401s so only one event + one toast reaches the user.
      // EXEMPT /sync/*: those 401s are about the CLOUD account (e.g. a wrong cloud
      // password on /sync/enable), NOT the local session — they must not log the
      // user out of the local app.
      const isSyncAuth = path.startsWith("/sync/");
      if (res.status === 401 && token && !isAuthPath && !isSyncAuth) {
        // Access token likely expired — try a one-time transparent refresh and
        // replay the request before declaring the session dead.
        if (!refreshAttempted) {
          refreshAttempted = true;
          const refreshed = await tryRefresh();
          if (refreshed) {
            token = getToken();
            if (token) headers["Authorization"] = `Bearer ${token}`;
            continue; // replay the original request with the fresh access token
          }
        }
        // Refresh unavailable or failed → the session is truly over.
        if (!sessionExpiredNotified) {
          sessionExpiredNotified = true;
          clearToken();
          clearRefreshToken();
          window.dispatchEvent(new Event("lumo:session-expired"));
        }
      }
      const err = await res.json().catch(() => ({ error: res.statusText }));
      const errBody = (err as any).error;
      const errMsg =
        typeof errBody === "string"
          ? errBody
          : errBody?.message ?? `HTTP ${res.status} ${res.statusText}`;
      // Surface the backend's canonical envelope (code + full message + status +
      // optional per-field detail) on a typed ApiError so callers can map
      // specific failures (e.g. CLOUD_AUTH_FAILED) and render inline field
      // messages, instead of substring-matching a localized string.
      const code =
        errBody && typeof errBody === "object" && typeof errBody.code === "string"
          ? (errBody.code as string)
          : undefined;
      const fields =
        errBody && typeof errBody === "object" && Array.isArray(errBody.fields)
          ? (errBody.fields as ApiError["fields"])
          : undefined;
      throw new ApiError(errMsg, { code, status: res.status, fields });
    }

    if (res.status === 204) return undefined as T;
    return res.json() as Promise<T>;
  }
}

// ── Type adapters (backend snake_case → frontend camelCase where needed) ──────

/**
 * The PATCH /tasks/:id wire body. Every field of `TaskUpdateBodySchema` must be
 * forwarded here — `requestBodies.contract.test.ts` fails if one is dropped.
 * Progress notes are not a task field: they have their own endpoints.
 */
export function buildTaskUpdateBody(patch: TaskUpdateInput) {
  return {
    ...(patch.title !== undefined && { title: patch.title }),
    ...(patch.desc !== undefined && { desc: patch.desc }),
    ...(patch.quadrant !== undefined && { quadrant: patch.quadrant }),
    ...(patch.today !== undefined && { today: patch.today }),
    ...(patch.week_focus !== undefined && { week_focus: patch.week_focus }),
    ...(patch.due !== undefined && { due: patch.due }),
    ...(patch.duration !== undefined && { duration: patch.duration }),
    ...(patch.pomos_total !== undefined && { pomos_total: patch.pomos_total }),
    ...(patch.assignee_ids !== undefined && { assignee_ids: patch.assignee_ids }),
    ...(patch.conviction !== undefined && { conviction: patch.conviction }),
    ...(patch.next_step !== undefined && { next_step: patch.next_step }),
    ...(patch.reason !== undefined && { reason: patch.reason }),
    ...(patch.ai_suggest !== undefined && { ai_suggest: patch.ai_suggest }),
    ...(patch.not_now !== undefined && { not_now: patch.not_now }),
    ...(patch.recurrence !== undefined && { recurrence: patch.recurrence }),
    ...(patch.subtasks !== undefined && { subtasks: patch.subtasks }),
    ...(patch.tags !== undefined && { tags: patch.tags }),
    ...(patch.project_id !== undefined && { project_id: patch.project_id }),
    ...(patch.scheduled_start !== undefined && { scheduled_start: patch.scheduled_start }),
    ...(patch.progress !== undefined && { progress: patch.progress }),
    ...(patch.section_id !== undefined && { section_id: patch.section_id }),
    ...(patch.stage_id !== undefined && { stage_id: patch.stage_id }),
    ...(patch.success_rate !== undefined && { success_rate: patch.success_rate }),
    ...(patch.risk_level !== undefined && { risk_level: patch.risk_level }),
    ...(patch.value_amount !== undefined && { value_amount: patch.value_amount }),
    ...(patch.value_currency !== undefined && { value_currency: patch.value_currency }),
  };
}

/** PATCH /habits/:id wire body — curates undefined→null so an offline replay
 *  clears a field the same way the online call does. Shared by both paths. */
export function buildHabitUpdateBody(patch: Partial<Omit<Habit, "id" | "createdAt">>) {
  return {
    ...(patch.title !== undefined && { title: patch.title }),
    ...("emoji" in patch && { emoji: patch.emoji ?? null }),
    ...(patch.color !== undefined && { color: patch.color }),
    ...(patch.frequency !== undefined && { frequency: patch.frequency }),
    ...("frequencyDays" in patch && { frequencyDays: patch.frequencyDays ?? null }),
    ...("frequencyTimes" in patch && { frequencyTimes: patch.frequencyTimes ?? null }),
    ...("frequencyInterval" in patch && { frequencyInterval: patch.frequencyInterval ?? null }),
    ...("note" in patch && { note: patch.note ?? null }),
  };
}

/** PATCH /countdowns/:id wire body — shared by online update and offline replay. */
export function buildCountdownUpdateBody(patch: Partial<Omit<CountdownEvent, "id" | "createdAt">>) {
  return {
    ...(patch.title !== undefined && { title: patch.title }),
    ...(patch.date !== undefined && { date: patch.date }),
    ...("emoji" in patch && { emoji: patch.emoji ?? null }),
    ...(patch.color !== undefined && { color: patch.color }),
    ...(patch.repeat !== undefined && { repeat: patch.repeat }),
    ...("note" in patch && { note: patch.note ?? null }),
    ...(patch.calendar !== undefined && { calendar: patch.calendar }),
  };
}

/** The POST /tasks wire body. Guarded field-by-field against the contract like the update body. */
export function buildTaskCreateBody(input: TaskCreateInput, id?: string) {
  return {
    ...(id ? { id } : {}),
    title: input.title,
    desc: input.desc ?? null,
    quadrant: input.quadrant,
    today: input.today,
    ...(input.week_focus !== undefined && { week_focus: input.week_focus }),
    due: input.due ?? null,
    duration: input.duration,
    pomos_total: input.pomos_total,
    assignee_ids: input.assignee_ids ?? [],
    conviction: input.conviction ?? null,
    next_step: input.next_step ?? null,
    reason: input.reason ?? null,
    ai_suggest: input.ai_suggest ?? null,
    not_now: input.not_now ?? [],
    recurrence: input.recurrence ?? "none",
    subtasks: input.subtasks ?? [],
    tags: input.tags ?? [],
    ...(input.project_id !== undefined && { project_id: input.project_id }),
    ...(input.section_id !== undefined && { section_id: input.section_id }),
    ...(input.stage_id !== undefined && { stage_id: input.stage_id }),
    scheduled_start: input.scheduled_start ?? null,
    progress: input.progress ?? 0,
    success_rate: input.success_rate ?? null,
    risk_level: input.risk_level ?? null,
    value_amount: input.value_amount ?? null,
    value_currency: input.value_currency ?? null,
  };
}

function adaptTask(raw: any): Task {
  return {
    id: raw.id,
    assignee_ids: raw.assignee_ids ?? [],
    title: raw.title,
    desc: raw.desc ?? undefined,
    quadrant: raw.quadrant,
    today: raw.today,
    week_focus: raw.week_focus ?? false,
    due: raw.due ?? null,
    duration: raw.duration,
    pomos_done: raw.pomos_done,
    pomos_total: raw.pomos_total,
    conviction: raw.conviction ?? undefined,
    next_step: raw.next_step ?? undefined,
    reason: raw.reason ?? undefined,
    ai_suggest: raw.ai_suggest ?? undefined,
    completed: raw.completed,
    not_now: raw.not_now ?? [],
    recurrence: raw.recurrence ?? "none",
    subtasks: raw.subtasks ?? [],
    tags: raw.tags ?? [],
    project_id: raw.project_id ?? null,
    scheduled_start: raw.scheduled_start ?? null,
    progress: raw.progress ?? 0,
    progress_log: raw.progress_log ?? [],
    section_id: raw.section_id ?? null,
    stage_id: raw.stage_id ?? null,
    success_rate: raw.success_rate ?? null,
    risk_level: raw.risk_level ?? null,
    value_amount: raw.value_amount ?? null,
    value_currency: raw.value_currency ?? null,
    created_at: raw.created_at ?? undefined,
    updated_at: raw.updated_at ?? undefined,
  };
}

function adaptEntry(raw: any): CompletedEntry {
  return {
    id: raw.id,
    taskId: raw.task_id ?? undefined,
    title: raw.title,
    duration: raw.duration,
    quadrant: raw.quadrant ?? undefined,
    startedAt: raw.startedAt ?? undefined,
    completedAt: raw.completedAt ?? undefined,
    projectId: raw.project_id ?? null,
    tags: Array.isArray(raw.tags) ? raw.tags : [],
    subtasks: Array.isArray(raw.subtasks) ? raw.subtasks : [],
  };
}

function adaptPerson(raw: any): Person {
  return {
    id: raw.id,
    name: raw.name,
    initials: raw.initials,
    color: raw.color,
    email: raw.email ?? undefined,
  };
}

// ── Local stand-in user (no-auth fallback) ────────────────────────────────────

const LOCAL_USER: User = {
  id: "local",
  name: "You",
  username: "",
  email: null,
  initials: "YO",
  local: true,
  emailVerified: true,
  plan: "free",
  stats: { tasks: 0, pomodoros: 0, syncOK: false },
};

// ── Public API ────────────────────────────────────────────────────────────────

export const api = {
  async getUser(): Promise<User> {
    return req<User>("GET", "/user");
  },

  /** GDPR/CCPA "download my data" — the full account export bundle (no secrets). */
  async exportData(): Promise<DataExportWire> {
    return req<DataExportWire>("GET", "/user/export");
  },

  /**
   * Irreversibly delete the signed-in account and every row it owns. On success
   * the server has erased the user, so the local tokens are now dead — clear
   * them so the client drops to a clean signed-out state.
   */
  async deleteAccount(proof: ReauthInput): Promise<void> {
    await req<{ ok: true }>("DELETE", "/user", proof);
    clearToken();
    clearRefreshToken();
  },

  async signIn(input: { username: string; password: string }): Promise<User> {
    const res = await req<{ token: string; refreshToken?: string; user: User }>("POST", "/auth/signin", input);
    setToken(res.token);
    if (res.refreshToken) setRefreshToken(res.refreshToken);
    return res.user;
  },

  /**
   * Whether GitHub login is enabled on this backend. Env-gated: the server only
   * reports `true` once its GitHub OAuth credentials are provisioned, so the
   * frontend can hide the button in a not-yet-configured production build.
   */
  async getGithubConfig(): Promise<{ githubEnabled: boolean }> {
    return req<{ githubEnabled: boolean }>("GET", "/auth/github/config");
  },

  /**
   * Health check heartbeat: GET the backend's `/health` (served at the server
   * root, beside `/v1`). Unauthenticated and uncached. Resolves `true` on a 2xx
   * answer and `false` otherwise; never throws, because a missed beat must not
   * surface as an error to the user. Used by `useBackendHeartbeat`.
   */
  async pingBackend(timeoutMs?: number): Promise<boolean> {
    const controller = timeoutMs ? new AbortController() : undefined;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : undefined;
    try {
      const base = await getBase();
      const root = base.replace(/\/v1\/?$/, "");
      const res = await fetch(`${root}/health`, {
        method: "GET",
        cache: "no-store",
        ...(controller ? { signal: controller.signal } : {}),
      });
      return res.ok;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  },

  /**
   * Absolute URL of the backend's GitHub authorize entrypoint. The login page
   * navigates the whole window here (not fetch) so the browser follows the 302
   * to GitHub — an XHR could not complete the cross-origin auth redirect.
   */
  async githubStartUrl(): Promise<string> {
    return `${await getBase()}/auth/github/start`;
  },

  /**
   * Trade the one-time handoff `code` from the OAuth callback for a Lumo session.
   * Stores the returned tokens and resolves with the signed-in user. Single-use:
   * the backend rejects a replayed code.
   */
  async exchangeGithubCode(code: string): Promise<User> {
    const res = await req<{ token: string; refreshToken?: string; user: User }>(
      "POST",
      "/auth/github/exchange",
      { code },
    );
    setToken(res.token);
    if (res.refreshToken) setRefreshToken(res.refreshToken);
    return res.user;
  },

  /**
   * Register a username-only account. Returns the signed-in user AND the one-time
   * recovery code — the plaintext is shown exactly once and never re-fetchable.
   */
  async register(input: {
    username: string;
    password: string;
    confirm: string;
  }): Promise<{ user: User; recoveryCode: string }> {
    if (input.password !== input.confirm) {
      // Shape this like a backend validation failure so the form can render it
      // inline under the confirm field (RegisterPage whitelists "confirm"),
      // rather than surfacing a generic toast for a per-field problem.
      throw new ApiError("Passwords don't match.", {
        code: "VALIDATION_ERROR",
        fields: [{ path: "confirm", message: "Passwords don't match." }],
      });
    }
    const res = await req<{ token: string; refreshToken?: string; user: User; recoveryCode: string }>(
      "POST",
      "/auth/register",
      { username: input.username, password: input.password },
    );
    setToken(res.token);
    if (res.refreshToken) setRefreshToken(res.refreshToken);
    return { user: res.user, recoveryCode: res.recoveryCode };
  },

  /** The account's bound logins (email, GitHub) and any email still waiting for a code. */
  async getIdentities(): Promise<AccountIdentitiesWire> {
    return req<AccountIdentitiesWire>("GET", "/account/identities");
  },

  /**
   * Email a 6-digit code to the address being bound. Throws an ApiError with
   * EMAIL_TAKEN, EMAIL_UNCHANGED, CODE_SEND_LIMITED or EMAIL_UNAVAILABLE.
   */
  async sendEmailCode(email: string): Promise<SendEmailCodeResponse> {
    return req<SendEmailCodeResponse>("POST", "/account/email/send-code", { email });
  },

  /** Prove the address with its code; binds it. Throws INVALID_CODE or CODE_EXPIRED. */
  async verifyEmailCode(input: { email: string; code: string }): Promise<AccountIdentitiesWire> {
    return req<AccountIdentitiesWire>("POST", "/account/email/verify", input);
  },

  /** Email a 6-digit code to the bound address, to confirm deleting the account. */
  async sendReauthCode(): Promise<SendEmailCodeResponse> {
    return req<SendEmailCodeResponse>("POST", "/account/reauth/send-code");
  },

  /** Confirm with the bound GitHub: returns GitHub's authorize URL; it comes back with `githubReauth`. */
  async startGithubReauth(): Promise<GithubReauthStartResponse> {
    return req<GithubReauthStartResponse>("POST", "/account/reauth/github-start");
  },

  /** Start binding GitHub: returns GitHub's authorize URL to send the browser to. */
  async startGithubLink(): Promise<GithubLinkStartResponse> {
    return req<GithubLinkStartResponse>("POST", "/account/identities/github/link-start");
  },

  /**
   * Claim the GitHub account the OAuth callback parked for this account (the
   * `githubLink` code GitHub's redirect brought back). Throws OAUTH_STATE_INVALID
   * or GITHUB_ALREADY_LINKED.
   */
  async finishGithubLink(code: string): Promise<AccountIdentitiesWire> {
    return req<AccountIdentitiesWire>("POST", "/account/identities/github/link-finish", { code });
  },

  /** Give a password-less (GitHub-made) account its first password. Throws PASSWORD_ALREADY_SET. */
  async setPassword(newPassword: string): Promise<void> {
    await req<{ ok: true }>("POST", "/account/password/set", { new_password: newPassword });
  },

  /**
   * The address AI apps connect to (`…/mcp`, next to the API's `/v1`). Lives on
   * the same server as the API, so it follows VITE_API_BASE / same-origin.
   */
  async mcpServerUrl(): Promise<string> {
    const base = new URL(await getBase(), window.location.href);
    base.pathname = base.pathname.replace(/\/v1\/?$/, "") + "/mcp";
    base.search = "";
    base.hash = "";
    return base.toString();
  },

  /** A pending "connect an AI app" request the signed-in user is asked to approve. Throws NOT_FOUND once it expired or was answered. */
  async getOAuthRequest(id: string): Promise<OAuthAuthorizationRequestWire> {
    return req<OAuthAuthorizationRequestWire>("GET", `/oauth/requests/${encodeURIComponent(id)}`);
  },

  /**
   * Approve (with read or read-and-write access) or deny a connection request.
   * Returns where the browser goes next: the app's own redirect address.
   */
  async decideOAuthRequest(
    id: string,
    decision: { approve: true; access: OAuthAccess } | { approve: false },
  ): Promise<OAuthDecisionResponse> {
    return req<OAuthDecisionResponse>("POST", `/oauth/requests/${encodeURIComponent(id)}/decision`, decision);
  },

  /** AI apps (Claude, ChatGPT, ...) currently connected to this account. */
  async listOAuthGrants(): Promise<OAuthGrantWire[]> {
    const res = await req<OAuthGrantListResponse>("GET", "/oauth/grants");
    // An older server (or a proxy page) answers without `grants`: show none rather than break Account.
    return Array.isArray(res?.grants) ? res.grants : [];
  },

  /** Disconnect an AI app: its access ends at once. */
  async revokeOAuthGrant(id: string): Promise<void> {
    await req<unknown>("DELETE", `/oauth/grants/${encodeURIComponent(id)}`);
  },

  /** Unbind the email or the GitHub account. Throws PASSWORD_REQUIRED for a password-less account. */
  async unbindIdentity(provider: IdentityProvider): Promise<AccountIdentitiesWire> {
    return req<AccountIdentitiesWire>("DELETE", `/account/identities/${provider}`);
  },

  /**
   * Reset a password with a recovery code — the offline fallback. Throws an
   * ApiError with code INVALID_RECOVERY_CODE when the (username, code) pair is
   * wrong or the code was already used.
   */
  async recoveryReset(input: { username: string; code: string; new_password: string }): Promise<void> {
    await req<{ ok: true }>("POST", "/auth/recovery/reset", input);
  },

  /** Regenerate the signed-in account's recovery code — returns the new plaintext once. */
  async regenerateRecoveryCode(): Promise<string> {
    const res = await req<{ recoveryCode: string }>("POST", "/auth/recovery-code/regenerate");
    return res.recoveryCode;
  },

  // Change the signed-in user's password. The server verifies `current_password`
  // (400 WRONG_PASSWORD on mismatch) and, on success, bumps the account's
  // session_version — which invalidates THIS session's access + refresh tokens.
  // Callers must re-authenticate afterwards to mint fresh tokens (see the auth
  // store action), otherwise the next request will 401 the user out.
  async changePassword(input: { current_password: string; new_password: string }): Promise<void> {
    await req<{ ok: true }>("POST", "/auth/change-password", input);
  },

  // Request a reset link. The backend responds identically whether or not the
  // email is registered, so this resolves the same way for any input (no
  // account-enumeration signal for the UI to leak).
  async forgotPassword(email: string): Promise<void> {
    await req<{ ok: true }>("POST", "/auth/forgot-password", { email });
  },

  // Complete a reset with the token from the emailed link. Throws an ApiError
  // with code INVALID_RESET_TOKEN when the link is bad/expired/used.
  async resetPassword(input: { token: string; new_password: string }): Promise<void> {
    await req<{ ok: true }>("POST", "/auth/reset-password", input);
  },

  /**
   * Sign out at once, without waiting on the network: forget both tokens now,
   * then ask the server to revoke them in the background (best-effort). Used by
   * the idle sign-out, which must not leave a half-signed-in app while a
   * sleeping backend takes a minute to answer.
   */
  signOutNow(): void {
    const token = getToken();
    const refreshToken = getRefreshToken();
    clearToken();
    clearRefreshToken();
    if (!token) return;
    void (async () => {
      try {
        const base = await getBase();
        await fetch(`${base}/auth/signout`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify(refreshToken ? { refreshToken } : {}),
        });
      } catch {
        // The server also refuses a session idle past a day on its own.
      }
    })();
  },

  async signOut(): Promise<User> {
    // Send the refresh token so the server can revoke it (best-effort).
    const refreshToken = getRefreshToken() ?? undefined;
    await req("POST", "/auth/signout", refreshToken ? { refreshToken } : undefined).catch(() => {});
    clearToken();
    clearRefreshToken();
    return LOCAL_USER;
  },

  // `q` performs a server-side keyword search over task title/description.
  // Omitted (default) → returns the full incomplete-task list.
  //
  // The API is keyset-paginated ({ items, nextCursor }); we transparently page
  // through to assemble the full list so callers (matrix/today/week views) keep
  // their full-set semantics. Each HTTP request stays bounded (server-side P1
  // win); a hard page cap guards against a pathological loop. Server-driven
  // infinite scroll is a future increment (ADR-0001).
  async listTasks(q?: string): Promise<Task[]> {
    const base = q ? `/tasks?q=${encodeURIComponent(q)}&limit=200` : "/tasks?limit=200";
    const out: Task[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 1000; page++) {
      const path: string = cursor ? `${base}&cursor=${encodeURIComponent(cursor)}` : base;
      const res: { items: any[]; nextCursor: string | null } = await req("GET", path);
      out.push(...res.items.map(adaptTask));
      if (res.nextCursor == null) return out;
      cursor = res.nextCursor;
    }
    return out;
  },

  async listToday(): Promise<Task[]> {
    const all = await this.listTasks();
    return all.filter((t) => t.today && !t.completed);
  },

  async listCompletedToday(): Promise<CompletedEntry[]> {
    const d = new Date();
    const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const rows = await req<any[]>("GET", `/completed?date=${date}`);
    return rows.map(adaptEntry);
  },

  /** One page of the completed history, newest first (keyset-paginated). */
  async listCompletedPage(
    cursor?: string,
    limit = 50,
    projectId?: string,
  ): Promise<{ entries: CompletedEntry[]; nextCursor: string | null }> {
    const qs = new URLSearchParams({ limit: String(limit) });
    if (cursor) qs.set("cursor", cursor);
    if (projectId) qs.set("project_id", projectId);
    const path = `/completed?${qs.toString()}`;
    const res = await req<{ items: any[]; nextCursor: string | null }>("GET", path);
    return { entries: res.items.map(adaptEntry), nextCursor: res.nextCursor ?? null };
  },

  async listAllCompleted(): Promise<CompletedEntry[]> {
    // The no-date /completed is keyset-paginated; page through the whole history
    // so all-time stats (streaks/totals/wrapped) are computed over everything,
    // not just the first page. Bounded by a sane page cap to avoid a runaway loop.
    const all: CompletedEntry[] = [];
    let cursor: string | null = null;
    for (let pages = 0; pages < 200; pages++) {
      const path: string = cursor
        ? `/completed?limit=200&cursor=${encodeURIComponent(cursor)}`
        : "/completed?limit=200";
      const res: { items: any[]; nextCursor: string | null } =
        await req("GET", path);
      all.push(...res.items.map(adaptEntry));
      if (!res.nextCursor) break;
      cursor = res.nextCursor;
    }
    return all;
  },

  async parseTask(text: string, locale?: string): Promise<{
    title: string;
    quadrant: string;
    due: string | null;
    duration: number | null;
    confidence: number;
  }> {
    return req("POST", "/ai/parse", { text, locale });
  },

  async breakdownSubtasks(taskId: string, locale?: string): Promise<BreakdownResponse> {
    return req("POST", "/ai/breakdown", { taskId, locale });
  },

  async createTask(input: TaskCreateInput, id?: string): Promise<Task> {
    const raw = await req<any>("POST", "/tasks", buildTaskCreateBody(input, id));
    return adaptTask(raw);
  },

  /** One task by id — including a completed one (its row is kept when it's closed). */
  async getTask(id: string): Promise<Task> {
    const raw = await req<unknown>("GET", `/tasks/${encodeURIComponent(id)}`);
    return adaptTask(raw);
  },

  async updateTask(id: string, patch: TaskUpdateInput): Promise<Task> {
    const raw = await req<any>("PATCH", `/tasks/${id}`, buildTaskUpdateBody(patch));
    return adaptTask(raw);
  },

  // Progress notes (进展记录) are written one at a time through their own
  // endpoints — never as a list inside a task update — so editing a task can
  // never replace or clear them.
  async addProgressNote(taskId: string, note: { id: string; date: string; text: string }): Promise<Task> {
    const raw = await req<unknown>("POST", `/tasks/${encodeURIComponent(taskId)}/progress-notes`, note);
    return adaptTask(raw);
  },

  async editProgressNote(taskId: string, noteId: string, change: { date: string; text: string }): Promise<Task> {
    const raw = await req<unknown>(
      "PATCH",
      `/tasks/${encodeURIComponent(taskId)}/progress-notes/${encodeURIComponent(noteId)}`,
      change,
    );
    return adaptTask(raw);
  },

  async deleteProgressNote(taskId: string, noteId: string): Promise<Task> {
    const raw = await req<unknown>("DELETE", `/tasks/${encodeURIComponent(taskId)}/progress-notes/${encodeURIComponent(noteId)}`);
    return adaptTask(raw);
  },

  async completeTask(id: string): Promise<TaskCompleteResponse> {
    return req<TaskCompleteResponse>("POST", `/tasks/${id}/complete`);
  },

  async uncompleteTask(logId: string): Promise<void> {
    await req("POST", `/completed/${logId}/reopen`);
  },

  async deleteTask(id: string): Promise<void> {
    await req("DELETE", `/tasks/${id}`);
  },

  // GET /people is keyset-paginated ({ items, nextCursor }); page through
  // transparently so callers keep their full-list semantics. Each request stays
  // bounded; a hard page cap guards against a pathological loop.
  async listPeople(): Promise<Person[]> {
    const out: Person[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 1000; page++) {
      const path: string = cursor
        ? `/people?limit=200&cursor=${encodeURIComponent(cursor)}`
        : "/people?limit=200";
      const res: { items: any[]; nextCursor: string | null } = await req("GET", path);
      out.push(...res.items.map(adaptPerson));
      if (res.nextCursor == null) return out;
      cursor = res.nextCursor;
    }
    return out;
  },

  async createPerson(input: Omit<Person, "id">, id?: string): Promise<Person> {
    const raw = await req<any>("POST", "/people", { ...input, ...(id ? { id } : {}) });
    return adaptPerson(raw);
  },

  async updatePerson(id: string, patch: Partial<Omit<Person, "id">>): Promise<Person> {
    const raw = await req<any>("PATCH", `/people/${id}`, patch);
    return adaptPerson(raw);
  },

  async deletePerson(id: string): Promise<void> {
    await req("DELETE", `/people/${id}`);
  },

  async getSettings(): Promise<AppSettings> {
    return req<AppSettings>("GET", "/settings");
  },

  // ── Feedback (#473 follow-up) ───────────────────────────────────────────────
  /** The caller's own feedback (newest first) + whether they may administer. */
  async listFeedback(): Promise<FeedbackListResponse> {
    return req<FeedbackListResponse>("GET", "/feedback");
  },

  /** Submit new feedback; returns the created item. */
  async submitFeedback(input: CreateFeedbackInput): Promise<FeedbackWire> {
    const r = await req<CreateFeedbackResponse>("POST", "/feedback", input);
    return r.feedback;
  },

  /** Admin: every user's feedback with submitter identity (newest first). */
  async adminListFeedback(): Promise<AdminFeedbackWire[]> {
    const r = await req<AdminFeedbackListResponse>("GET", "/admin/feedback");
    return r.feedback;
  },

  /** Admin: set an item's status and/or write a reply the submitter sees. */
  async adminUpdateFeedback(id: string, patch: UpdateFeedbackInput): Promise<AdminFeedbackWire> {
    const r = await req<AdminFeedbackUpdateResponse>(
      "PATCH",
      `/admin/feedback/${encodeURIComponent(id)}`,
      patch,
    );
    return r.feedback;
  },

  async patchSettings(patch: {
    locale?: string;
    accent?: string;
    ai_enabled?: boolean;
    onboarding_complete?: boolean;
    ai_provider?: "lumo" | "openai" | "deepseek" | "claude" | "custom";
    ai_configs_update?: {
      provider: "openai" | "deepseek" | "claude" | "custom";
      key?: string | null;
      model?: string | null;
      baseUrl?: string | null;
    };
  }): Promise<AppSettings> {
    return req<AppSettings>("PATCH", "/settings", patch);
  },

  async petChat(body: {
    messages: Pick<PetChatMessage, "role" | "content">[];
    context: {
      page?: string;
      todayTasks?: { id: string; title: string; quadrant: string }[];
      q1Count?: number;
      recentCompleted?: { title: string; completedAt: string }[];
      locale?: string;
      userName?: string;
    };
  }): Promise<{ reply: string; mood: "idle" | "happy" | "excited"; fallback: boolean; toolsUsed?: string[]; quotaExhausted?: "user" | "global" | "user_day" | "global_day" }> {
    return req("POST", "/ai/chat", body, { timeoutMs: AI_CHAT_TIMEOUT_MS });
  },

  /** GET /ai/quota → which AI source this account uses and its public-AI quota this month. */
  async aiQuota(): Promise<AiQuota> {
    return req<AiQuota>("GET", "/ai/quota");
  },

  /** Admin: everyone's shared-AI usage this month (or `q` to find an account). */
  async adminAiUsage(q?: string): Promise<AdminAiUsageResponse> {
    const qs = q ? `?q=${encodeURIComponent(q)}` : "";
    return req<AdminAiUsageResponse>("GET", `/admin/ai-usage${qs}`);
  },

  /** Admin: set an account's monthly limit (`null` = unlimited). */
  async adminSetAiLimit(userId: string, monthlyTokens: number | null): Promise<AdminAiUserUsage> {
    const r = await req<{ user: AdminAiUserUsage }>(
      "PUT",
      `/admin/ai-quota/${encodeURIComponent(userId)}`,
      { monthly_tokens: monthlyTokens },
    );
    return r.user;
  },

  /** Admin: put an account back on the default limit. */
  async adminResetAiLimit(userId: string): Promise<AdminAiUserUsage> {
    const r = await req<{ user: AdminAiUserUsage }>("DELETE", `/admin/ai-quota/${encodeURIComponent(userId)}`);
    return r.user;
  },

  /** Admin: extra tokens for this month only. */
  async adminGrantAiTokens(userId: string, tokens: number): Promise<AdminAiUserUsage> {
    const r = await req<{ user: AdminAiUserUsage }>(
      "POST",
      `/admin/ai-quota/${encodeURIComponent(userId)}/grants`,
      { tokens },
    );
    return r.user;
  },

  /** Admin: the operations overview (accounts, AI calls and quota, security events). */
  async adminOpsOverview(): Promise<AdminOpsOverview> {
    return req<AdminOpsOverview>("GET", "/admin/ops/overview");
  },

  /** Admin: one page of the audit log, newest first (`before` = previous page's cursor). */
  async adminAudit(query: AdminAuditQuery = {}): Promise<AdminAuditResponse> {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== "") params.set(k, String(v));
    }
    const qs = params.toString();
    return req<AdminAuditResponse>("GET", `/admin/audit${qs ? `?${qs}` : ""}`);
  },

  async storageInfo(): Promise<{ dbPath: string; dbDir: string; dbSize: number; dbName: string }> {
    return req("GET", "/storage/info");
  },

  // ── Cloud sync (in-backend sync client; talks to the LOCAL backend) ─────────
  // All four require the local JWT (user already signed into the local backend).
  // The token is never returned by the backend in the status shape.

  /** GET /sync/status → current binding status (never the cloud token). */
  async syncStatus(): Promise<SyncStatusResponse> {
    return req<SyncStatusResponse>("GET", "/sync/status");
  },

  /** POST /sync/enable → signs into the cloud account + first reconcile. */
  async syncEnable(email: string, password: string): Promise<SyncStatusResponse> {
    return req<SyncStatusResponse>("POST", "/sync/enable", { email, password });
  },

  /** POST /sync/disable → clears cloud creds; local data stays. */
  async syncDisable(): Promise<SyncStatusResponse> {
    return req<SyncStatusResponse>("POST", "/sync/disable");
  },

  /** POST /sync/now → runs one push-then-pull cycle on demand. */
  async syncNow(): Promise<SyncCycleResponse> {
    return req<SyncCycleResponse>("POST", "/sync/now");
  },
};

export type ApiClient = typeof api;

// ── Adapter helpers ───────────────────────────────────────────────────────────

function adaptHabit(raw: any): Habit {
  return {
    id: raw.id,
    title: raw.title,
    emoji: raw.emoji ?? undefined,
    color: raw.color,
    frequency: raw.frequency,
    frequencyDays: raw.frequencyDays ?? undefined,
    frequencyTimes: raw.frequencyTimes ?? undefined,
    frequencyInterval: raw.frequencyInterval ?? undefined,
    note: raw.note ?? undefined,
    createdAt: raw.createdAt,
  };
}

function adaptHabitLog(raw: any): HabitLog {
  return {
    habitId: raw.habitId,
    date: raw.date,
    completedAt: raw.completedAt,
  };
}

function adaptCountdownEvent(raw: any): CountdownEvent {
  return {
    id: raw.id,
    title: raw.title,
    date: raw.date,
    emoji: raw.emoji ?? undefined,
    color: raw.color,
    repeat: raw.repeat,
    note: raw.note ?? undefined,
    calendar: raw.calendar ?? "solar",
    createdAt: raw.createdAt,
  };
}

// ── Habits REST API ───────────────────────────────────────────────────────────

export const habitApi = {
  async listHabits(_userId: string): Promise<Habit[]> {
    // GET /habits is keyset-paginated ({ items, nextCursor }); page through
    // transparently so the store still receives the full Habit[].
    const out: Habit[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 1000; page++) {
      const path: string = cursor
        ? `/habits?limit=200&cursor=${encodeURIComponent(cursor)}`
        : "/habits?limit=200";
      const res: { items: any[]; nextCursor: string | null } = await req("GET", path);
      out.push(...res.items.map(adaptHabit));
      if (res.nextCursor == null) return out;
      cursor = res.nextCursor;
    }
    return out;
  },

  async listLogs(_userId: string): Promise<HabitLog[]> {
    const rows = await req<any[]>("GET", "/habits/logs");
    return rows.map(adaptHabitLog);
  },

  async createHabit(_userId: string, input: Omit<Habit, "id" | "createdAt">, id?: string): Promise<Habit> {
    const raw = await req<any>("POST", "/habits", {
      ...(id ? { id } : {}),
      title: input.title,
      emoji: input.emoji ?? null,
      color: input.color,
      frequency: input.frequency,
      frequencyDays: input.frequencyDays ?? null,
      frequencyTimes: input.frequencyTimes ?? null,
      frequencyInterval: input.frequencyInterval ?? null,
      note: input.note ?? null,
    });
    return adaptHabit(raw);
  },

  async updateHabit(_userId: string, id: string, patch: Partial<Omit<Habit, "id" | "createdAt">>): Promise<Habit> {
    const raw = await req<any>("PATCH", `/habits/${id}`, buildHabitUpdateBody(patch));
    return adaptHabit(raw);
  },

  async deleteHabit(_userId: string, id: string): Promise<void> {
    await req<void>("DELETE", `/habits/${id}`);
  },

  async logHabit(_userId: string, habitId: string, date: string): Promise<HabitLog> {
    const raw = await req<any>("POST", `/habits/${habitId}/log`, { date });
    return adaptHabitLog(raw);
  },

  async unlogHabit(_userId: string, habitId: string, date: string): Promise<void> {
    await req<void>("DELETE", `/habits/${habitId}/log/${date}`);
  },

  async migrate(_userId: string, habits: Habit[], logs: HabitLog[]): Promise<void> {
    await req<void>("POST", "/habits/migrate", {
      habits: habits.map((h) => ({
        id: h.id,
        title: h.title,
        emoji: h.emoji ?? null,
        color: h.color,
        frequency: h.frequency,
        frequencyDays: h.frequencyDays ?? null,
        frequencyTimes: h.frequencyTimes ?? null,
        frequencyInterval: h.frequencyInterval ?? null,
        note: h.note ?? null,
        createdAt: h.createdAt,
      })),
      logs: logs.map((l) => ({
        habitId: l.habitId,
        date: l.date,
        completedAt: l.completedAt,
      })),
    });
  },
};

// ── Countdown REST API ────────────────────────────────────────────────────────

export const countdownApi = {
  async list(_userId: string): Promise<CountdownEvent[]> {
    // GET /countdowns is keyset-paginated ({ items, nextCursor }); page through
    // transparently so the store still receives the full CountdownEvent[].
    const out: CountdownEvent[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 1000; page++) {
      const path: string = cursor
        ? `/countdowns?limit=200&cursor=${encodeURIComponent(cursor)}`
        : "/countdowns?limit=200";
      const res: { items: any[]; nextCursor: string | null } = await req("GET", path);
      out.push(...res.items.map(adaptCountdownEvent));
      if (res.nextCursor == null) return out;
      cursor = res.nextCursor;
    }
    return out;
  },

  async create(_userId: string, input: Omit<CountdownEvent, "id" | "createdAt">, id?: string): Promise<CountdownEvent> {
    const raw = await req<any>("POST", "/countdowns", {
      ...(id ? { id } : {}),
      title: input.title,
      date: input.date,
      emoji: input.emoji ?? null,
      color: input.color,
      repeat: input.repeat,
      note: input.note ?? null,
      calendar: input.calendar,
    });
    return adaptCountdownEvent(raw);
  },

  async update(_userId: string, id: string, patch: Partial<Omit<CountdownEvent, "id" | "createdAt">>): Promise<CountdownEvent> {
    const raw = await req<any>("PATCH", `/countdowns/${id}`, buildCountdownUpdateBody(patch));
    return adaptCountdownEvent(raw);
  },

  async delete(_userId: string, id: string): Promise<void> {
    await req<void>("DELETE", `/countdowns/${id}`);
  },

  async migrate(_userId: string, events: CountdownEvent[]): Promise<void> {
    await req<void>("POST", "/countdowns/migrate", {
      events: events.map((e) => ({
        id: e.id,
        title: e.title,
        date: e.date,
        emoji: e.emoji ?? null,
        color: e.color,
        repeat: e.repeat,
        note: e.note ?? null,
        calendar: e.calendar ?? "solar",
        createdAt: e.createdAt,
      })),
    });
  },
};

// ── Project REST API (#211) ───────────────────────────────────────────────────

function adaptProject(raw: any): Project {
  return {
    id: raw.id,
    name: raw.name,
    category: raw.category ?? undefined,
    color: raw.color,
    emoji: raw.emoji ?? undefined,
    goals: Array.isArray(raw.goals) ? raw.goals : [],
    content: raw.content ?? undefined,
    status: raw.status ?? "active",
    pinned: raw.pinned ?? false,
    sections: Array.isArray(raw.sections) ? raw.sections : [],
    stages: Array.isArray(raw.stages) ? raw.stages : [],
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
  };
}

// `pinned` is optional on create (defaults false server-side), so existing
// create call sites need not pass it.
export type ProjectCreateInput = Omit<Project, "id" | "createdAt" | "updatedAt" | "pinned" | "sections" | "stages"> & {
  pinned?: boolean;
  sections?: Project["sections"];
  stages?: Project["stages"];
};
export type ProjectUpdateInput = Partial<Omit<Project, "id" | "createdAt" | "updatedAt">>;

export const projectApi = {
  // GET /projects is keyset-paginated ({ items, nextCursor }); page through
  // transparently so callers keep their full-list semantics. Each request stays
  // bounded (projects can be content-heavy); a hard page cap guards a loop.
  async list(): Promise<Project[]> {
    const out: Project[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 1000; page++) {
      const path: string = cursor
        ? `/projects?limit=100&cursor=${encodeURIComponent(cursor)}`
        : "/projects?limit=100";
      const res: { items: any[]; nextCursor: string | null } = await req("GET", path);
      out.push(...res.items.map(adaptProject));
      if (res.nextCursor == null) return out;
      cursor = res.nextCursor;
    }
    return out;
  },

  async create(input: ProjectCreateInput, id?: string): Promise<Project> {
    const raw = await req<any>("POST", "/projects", {
      ...(id ? { id } : {}),
      name: input.name,
      category: input.category ?? null,
      color: input.color,
      emoji: input.emoji ?? null,
      goals: input.goals ?? [],
      content: input.content ?? null,
      status: input.status ?? "active",
      pinned: input.pinned ?? false,
      sections: input.sections ?? [],
      stages: input.stages ?? [],
    });
    return adaptProject(raw);
  },

  async update(id: string, patch: ProjectUpdateInput): Promise<Project> {
    const raw = await req<any>("PATCH", `/projects/${id}`, {
      ...(patch.name !== undefined && { name: patch.name }),
      ...("category" in patch && { category: patch.category ?? null }),
      ...(patch.color !== undefined && { color: patch.color }),
      ...("emoji" in patch && { emoji: patch.emoji ?? null }),
      ...(patch.goals !== undefined && { goals: patch.goals }),
      ...("content" in patch && { content: patch.content ?? null }),
      ...(patch.status !== undefined && { status: patch.status }),
      ...(patch.pinned !== undefined && { pinned: patch.pinned }),
      ...(patch.sections !== undefined && { sections: patch.sections }),
      ...(patch.stages !== undefined && { stages: patch.stages }),
    });
    return adaptProject(raw);
  },

  async delete(id: string): Promise<void> {
    await req<void>("DELETE", `/projects/${id}`);
  },
};
