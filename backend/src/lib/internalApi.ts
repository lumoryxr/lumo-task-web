/**
 * In-process, typed client for the backend's own REST API.
 *
 * Agent tools (the built-in AI chat, and the MCP endpoint) act on a user's data
 * by calling the same REST routes the web app calls — never the database
 * directly — so validation, ownership checks, sync bookkeeping and audit stay
 * in one place (CLAUDE.md: "Pet/AI tools go through the REST API").
 *
 * They used to reach those routes over HTTP on 127.0.0.1:<port>, which tied the
 * tools to a listening socket and to whatever port the process happened to use,
 * and returned untyped JSON (one tool treated a paginated envelope as an array
 * and threw). This client dispatches the request straight into the Hono app
 * (`app.request`) and parses every response with its `@lumo/contracts` schema,
 * so a shape drift fails loudly here instead of producing a wrong answer.
 *
 * The app registers itself at startup (`registerInternalApp`) rather than being
 * imported, because app.ts → routes/ai.ts → ai-tools.ts → here would otherwise
 * be an import cycle.
 */
import type { z } from "zod";
import {
  TaskListResponseSchema,
  TaskWireSchema,
  TaskCompleteResponseSchema,
  CompletedListResponseSchema,
  CompletedDayResponseSchema,
  ReopenResponseSchema,
  PersonListResponseSchema,
  PersonWireSchema,
  ProjectListResponseSchema,
  ClassifyResponseSchema,
  type TaskWire,
  type TaskCreateInput,
  type TaskUpdateInput,
  type CompletedEntryWire,
} from "@lumo/contracts";

type Fetcher = { request: (path: string, init?: RequestInit) => Response | Promise<Response> };

let registered: Fetcher | null = null;

/** Called once by app.ts so agent tools can dispatch into the app in-process. */
export function registerInternalApp(app: Fetcher): void {
  registered = app;
}

/** A non-2xx answer from an internal call, carrying the route's error code. */
export class InternalApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "InternalApiError";
  }
}

/** Hard cap on pages read by the list-everything helpers (runaway-loop guard). */
const MAX_PAGES = 1000;

export type InternalClient = ReturnType<typeof createInternalClient>;

/**
 * A client that acts as the user the bearer token belongs to. The token is the
 * same access JWT the web app sends, so every route applies its usual checks.
 */
export function createInternalClient(bearer: string) {
  async function call<S extends z.ZodTypeAny>(
    method: string,
    path: string,
    schema: S | null,
    body?: unknown,
  ): Promise<z.infer<S>> {
    if (!registered) throw new Error("internalApi: app not registered");
    const headers: Record<string, string> = { Authorization: `Bearer ${bearer}` };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const res = await registered.request(`/v1${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) {
      let code = "HTTP_ERROR";
      let message = `${method} ${path} failed with ${res.status}`;
      try {
        const data = (await res.json()) as { error?: { code?: string; message?: string } };
        if (data?.error?.code) code = data.error.code;
        if (data?.error?.message) message = data.error.message;
      } catch {
        /* non-JSON error body: keep the generic message */
      }
      throw new InternalApiError(res.status, code, message);
    }
    if (schema === null || res.status === 204) return undefined as z.infer<S>;
    return schema.parse(await res.json());
  }

  /** Read every page of a keyset-paginated list endpoint. */
  async function readAll<T>(
    path: string,
    schema: z.ZodType<{ items: T[]; nextCursor: string | null }>,
  ): Promise<T[]> {
    const out: T[] = [];
    let cursor: string | null = null;
    const sep = path.includes("?") ? "&" : "?";
    for (let page = 0; page < MAX_PAGES; page++) {
      const p: string = cursor ? `${path}${sep}cursor=${encodeURIComponent(cursor)}` : path;
      const res: { items: T[]; nextCursor: string | null } = await call("GET", p, schema);
      out.push(...res.items);
      if (res.nextCursor == null) return out;
      cursor = res.nextCursor;
    }
    return out;
  }

  return {
    // ── Tasks ──────────────────────────────────────────────────────────────
    /** Every active task (paged through internally). */
    listAllTasks: (): Promise<TaskWire[]> => readAll("/tasks?limit=200", TaskListResponseSchema),
    /** One page of active tasks, optionally filtered by keyword. */
    listTasksPage: (opts: { q?: string; limit?: number; cursor?: string } = {}) => {
      const qs = new URLSearchParams();
      if (opts.q) qs.set("q", opts.q);
      qs.set("limit", String(opts.limit ?? 50));
      if (opts.cursor) qs.set("cursor", opts.cursor);
      return call("GET", `/tasks?${qs}`, TaskListResponseSchema);
    },
    getTask: (id: string) => call("GET", `/tasks/${encodeURIComponent(id)}`, TaskWireSchema),
    createTask: (body: TaskCreateInput) => call("POST", "/tasks", TaskWireSchema, body),
    updateTask: (id: string, patch: TaskUpdateInput) =>
      call("PATCH", `/tasks/${encodeURIComponent(id)}`, TaskWireSchema, patch),
    completeTask: (id: string) =>
      call("POST", `/tasks/${encodeURIComponent(id)}/complete`, TaskCompleteResponseSchema, {}),
    uncompleteTask: (id: string) =>
      call("POST", `/tasks/${encodeURIComponent(id)}/uncomplete`, TaskWireSchema, {}),
    deleteTask: (id: string) => call("DELETE", `/tasks/${encodeURIComponent(id)}`, null),
    addProgressNote: (id: string, note: { date: string; text: string }) =>
      call("POST", `/tasks/${encodeURIComponent(id)}/progress-notes`, TaskWireSchema, note),

    // ── Completion history ─────────────────────────────────────────────────
    /** One page of history, newest first. */
    listCompletedPage: (opts: { limit?: number; cursor?: string } = {}) => {
      const qs = new URLSearchParams();
      qs.set("limit", String(opts.limit ?? 50));
      if (opts.cursor) qs.set("cursor", opts.cursor);
      return call("GET", `/completed?${qs}`, CompletedListResponseSchema);
    },
    /** Everything completed on one day (YYYY-MM-DD). */
    listCompletedDay: (date: string) =>
      call("GET", `/completed?date=${encodeURIComponent(date)}`, CompletedDayResponseSchema),
    /**
     * History newest first, read page by page until an entry older than
     * `since` (or `max` entries) — so a "this week" question never reads years.
     */
    listCompletedSince: async (since: Date, max = 5000): Promise<CompletedEntryWire[]> => {
      const out: CompletedEntryWire[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < MAX_PAGES; page++) {
        const qs = new URLSearchParams({ limit: "200" });
        if (cursor) qs.set("cursor", cursor);
        const res = await call("GET", `/completed?${qs}`, CompletedListResponseSchema);
        for (const e of res.items) {
          if (new Date(e.completedAt) < since || out.length >= max) return out;
          out.push(e);
        }
        if (res.nextCursor == null) return out;
        cursor = res.nextCursor;
      }
      return out;
    },
    reopenCompleted: (entryId: string) =>
      call("POST", `/completed/${encodeURIComponent(entryId)}/reopen`, ReopenResponseSchema),

    // ── People ─────────────────────────────────────────────────────────────
    listAllPeople: () => readAll("/people?limit=200", PersonListResponseSchema),
    createPerson: (body: { name: string; initials: string; color: string; email: string | null }) =>
      call("POST", "/people", PersonWireSchema, body),
    updatePerson: (id: string, patch: Record<string, unknown>) =>
      call("PATCH", `/people/${encodeURIComponent(id)}`, PersonWireSchema, patch),
    deletePerson: (id: string) => call("DELETE", `/people/${encodeURIComponent(id)}`, null),

    // ── Projects ───────────────────────────────────────────────────────────
    listAllProjects: () => readAll("/projects?limit=200", ProjectListResponseSchema),

    // ── AI helpers ─────────────────────────────────────────────────────────
    classify: () => call("POST", "/ai/classify", ClassifyResponseSchema, {}),
  };
}
