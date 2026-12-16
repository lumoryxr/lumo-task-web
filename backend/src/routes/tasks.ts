import { Hono } from "hono";
import { validate } from "../lib/validate.js";
import { z } from "zod";
import {
  TaskCreateBodySchema,
  TaskUpdateBodySchema,
  TaskListQuerySchema,
  TaskWireSchema,
  TaskProgressNoteCreateBodySchema,
  TaskProgressNoteUpdateBodySchema,
  MAX_PROGRESS_NOTES,
  RISK_LEVELS,
  type TaskRiskLevel,
  TASK_VALUE_CURRENCIES,
  MAX_TASK_VALUE,
  type TaskValueCurrency,
  type TaskWire,
  type TaskCompleteResponse,
  type TaskProgressNote,
  type ErrorCode,
} from "@lumo/contracts";
import { nanoid } from "nanoid";
import { query, queryOne, execute, batch } from "../db/client.js";
import { authMiddleware } from "../middleware/auth.js";
import { httpError } from "../lib/errors.js";
import { createRateLimiter } from "../lib/rateLimit.js";
import { hlcNow } from "../lib/hlc.js";
import { decodeCursor, encodeCursor, type CursorPos } from "../lib/cursor.js";
import type { Variables } from "../env.js";
import type { ProjectRow, TaskRow } from "../db/rows.js";
import { parseSections, parseStages } from "./projects.js";
import { claimClientId, idTaken } from "../lib/clientId.js";

const app = new Hono<{ Variables: Variables }>();
app.use("/*", authMiddleware);

// 60 task mutations per minute per user
const taskMutateLimit = createRateLimiter<{ Variables: Variables }>(60, 60_000, (c) => c.get("userId") as string);

function calcNextDue(currentDue: string | null, recurrence: string): string | null {
  const base = currentDue ? new Date(currentDue) : new Date();
  const d = new Date(base);
  if (recurrence === "daily") {
    d.setDate(d.getDate() + 1);
  } else if (recurrence === "weekdays") {
    d.setDate(d.getDate() + 1);
    while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1);
  } else if (recurrence === "weekly") {
    d.setDate(d.getDate() + 7);
  } else if (recurrence === "monthly") {
    d.setMonth(d.getMonth() + 1);
  } else {
    return null;
  }
  return d.toISOString().slice(0, 10);
}

const IdParam = z.object({ id: z.string().min(1).max(50) });

function safeParse<T>(raw: string | null | undefined, fallback: T): T {
  try { return raw ? JSON.parse(raw) as T : fallback; } catch { return fallback; }
}

// Validate the DB row → wire mapping against the contract on every read, so the
// response is guaranteed conformant (writes always pass through the contract, so
// this never throws for clean data; it surfaces drift instead of leaking it).
export function rowToTask(row: TaskRow): TaskWire {
  return TaskWireSchema.parse({
    id: row.id,
    assignee_ids: safeParse<string[]>(row.assignee_ids, []),
    title: { en: row.title_en, ...(row.title_zh ? { zh: row.title_zh } : {}) },
    desc: row.desc_en ? { en: row.desc_en, ...(row.desc_zh ? { zh: row.desc_zh } : {}) } : null,
    quadrant: row.quadrant,
    today: Boolean(row.today),
    week_focus: Boolean(row.week_focus),
    due: row.due ?? null,
    duration: row.duration,
    pomos_done: row.pomos_done,
    pomos_total: row.pomos_total,
    conviction: row.conviction ?? null,
    next_step: row.next_step_en ? { en: row.next_step_en, ...(row.next_step_zh ? { zh: row.next_step_zh } : {}) } : null,
    reason: row.reason_en ? { en: row.reason_en, ...(row.reason_zh ? { zh: row.reason_zh } : {}) } : null,
    ai_suggest: row.ai_suggest ?? null,
    completed: Boolean(row.completed),
    not_now: safeParse<unknown[]>(row.not_now_json, []),
    recurrence: row.recurrence ?? "none",
    subtasks: safeParse<unknown[]>(row.subtasks_json, []),
    tags: safeParse<string[]>(row.tags_json, []),
    project_id: row.project_id ?? null,
    scheduled_start: row.scheduled_start ?? null,
    progress: row.progress ?? 0,
    progress_log: safeParse<unknown[]>(row.progress_log_json, []),
    section_id: row.section_id ?? null,
    stage_id: row.stage_id ?? null,
    success_rate: cleanSuccessRate(row.success_rate),
    risk_level: cleanRiskLevel(row.risk_level),
    value_amount: cleanValueAmount(row.value_amount),
    value_currency: cleanValueCurrency(row.value_currency),
    created_at: row.created_at,
    updated_at: row.updated_at,
  });
}

// Stored values reach here from REST (validated) and sync (validated by the
// manifest); anything else (a hand-edited DB) reads as "not set" rather than
// failing the whole response.
function cleanSuccessRate(v: number | null | undefined): number | null {
  return typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 100 ? v : null;
}
function cleanRiskLevel(v: string | null | undefined): TaskRiskLevel | null {
  return (RISK_LEVELS as readonly string[]).includes(v ?? "") ? (v as TaskRiskLevel) : null;
}

function cleanValueAmount(v: number | null | undefined): number | null {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= MAX_TASK_VALUE ? v : null;
}
function cleanValueCurrency(v: string | null | undefined): TaskValueCurrency | null {
  return (TASK_VALUE_CURRENCIES as readonly string[]).includes(v ?? "") ? (v as TaskValueCurrency) : null;
}

// A task may only reference a project the caller owns. Returns true when the
// project_id is null/undefined (unfiled — always allowed) or when it resolves to
// a live project owned by `userId`. Prevents cross-tenant project references
// (an IDOR vector) at the write boundary.
async function projectIsOwned(userId: string, projectId: string | null | undefined): Promise<boolean> {
  if (projectId == null) return true;
  const owned = await queryOne<{ id: string }>(
    "SELECT id FROM projects WHERE id = :pid AND user_id = :uid AND deleted_at IS NULL",
    { pid: projectId, uid: userId }
  );
  return Boolean(owned);
}

// A task's group must be one of its own project's sections. Null (ungrouped)
// is always allowed; a group without a project, or a group the caller's project
// does not define, is not. The project lookup is tenant-scoped.
async function sectionBelongsToProject(
  userId: string,
  projectId: string | null | undefined,
  sectionId: string | null | undefined,
): Promise<boolean> {
  if (sectionId == null) return true;
  if (projectId == null) return false;
  const project = await queryOne<Pick<ProjectRow, "sections_json">>(
    "SELECT sections_json FROM projects WHERE id = :pid AND user_id = :uid AND deleted_at IS NULL",
    { pid: projectId, uid: userId }
  );
  return Boolean(project) && parseSections(project!.sections_json).some((s) => s.id === sectionId);
}

// A task's stage must be one of its own project's stages. Null (unstaged) is
// always allowed; a stage without a project, or one the caller's project does
// not define, is not. The project lookup is tenant-scoped.
async function stageBelongsToProject(
  userId: string,
  projectId: string | null | undefined,
  stageId: string | null | undefined,
): Promise<boolean> {
  if (stageId == null) return true;
  if (projectId == null) return false;
  const project = await queryOne<Pick<ProjectRow, "stages_json">>(
    "SELECT stages_json FROM projects WHERE id = :pid AND user_id = :uid AND deleted_at IS NULL",
    { pid: projectId, uid: userId }
  );
  return Boolean(project) && parseStages(project!.stages_json).some((s) => s.id === stageId);
}

// GET /tasks?q=<keyword>
// Without `q`: returns the user's incomplete tasks (unchanged behaviour).
// With `q`: case-insensitive keyword match over title/description in both
// locales. LIKE wildcards in the user input are escaped so they are treated as
// literals, not patterns. All values are bound parameters (no SQLi surface).
// Keyset (cursor) paginated. limit is always applied (default 50, max 200 via
// the contract) so the response is bounded; the cursor seeks via the
// (user_id, completed, created_at) index, tie-broken by id for a stable total
// order. Always re-scoped to the authenticated user — the cursor is just a
// position, never an authorization token.
app.get("/", validate("query", TaskListQuerySchema), async (c) => {
  const userId = c.get("userId") as string;
  const { q, limit, cursor } = c.req.valid("query");

  let after: CursorPos | null = null;
  if (cursor) {
    try {
      after = decodeCursor(cursor);
    } catch {
      return httpError(c, 400, "INVALID_CURSOR", "Invalid cursor");
    }
  }

  // Base read keeps the always-present filters — including `deleted_at IS NULL`
  // — inside this literal, so the soft-delete-filter standards scan can verify
  // it statically. Optional clauses (search, keyset cursor) are appended below.
  let sql = "SELECT * FROM tasks WHERE user_id = :uid AND completed = 0 AND deleted_at IS NULL";
  const params: Record<string, string | number> = { uid: userId };

  if (q) {
    params.q = `%${q.replace(/[\\%_]/g, (ch) => "\\" + ch)}%`;
    sql +=
      " AND (title_en LIKE :q ESCAPE '\\' OR title_zh LIKE :q ESCAPE '\\'" +
      " OR desc_en LIKE :q ESCAPE '\\' OR desc_zh LIKE :q ESCAPE '\\')";
  }
  if (after) {
    params.ca = after.createdAt;
    params.cid = after.id;
    sql += " AND (created_at > :ca OR (created_at = :ca AND id > :cid))";
  }

  // Fetch one extra row to know whether a further page exists.
  params.lim = limit + 1;
  sql += " ORDER BY created_at ASC, id ASC LIMIT :lim";
  const rows = await query<TaskRow>(sql, params);

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const last = page[page.length - 1];
  const nextCursor = hasMore && last
    ? encodeCursor({ createdAt: last.created_at, id: last.id })
    : null;

  return c.json({ items: page.map(rowToTask), nextCursor });
});

// POST /tasks
app.post("/", taskMutateLimit, validate("json", TaskCreateBodySchema), async (c) => {
  const userId = c.get("userId") as string;
  const body = c.req.valid("json");
  const id = body.id ?? ("t_" + nanoid(10));
  // A client id may be a replay of this account's own create, or clash with
  // someone else's record (ids are global primary keys).
  const claim = await claimClientId<TaskRow>("tasks", body.id, userId);
  if (claim.kind === "replay") return c.json(rowToTask(claim.row), 201);
  if (claim.kind === "taken") return idTaken(c);
  const now = new Date().toISOString();
  // `updated_at` is the LWW/cursor key — it MUST be an HLC, never a plain ISO
  // string (3 fractional digits would sort before synced 6-digit values).
  const syncTs = hlcNow();

  if (!(await projectIsOwned(userId, body.project_id))) {
    return httpError(c, 400, "INVALID_PROJECT", "Project not found");
  }
  if (!(await sectionBelongsToProject(userId, body.project_id, body.section_id))) {
    return httpError(c, 400, "INVALID_SECTION", "Group not found in this project");
  }
  if (!(await stageBelongsToProject(userId, body.project_id, body.stage_id))) {
    return httpError(c, 400, "INVALID_STAGE", "Stage not found in this project");
  }

  await execute(`
    INSERT INTO tasks (
      id, user_id, assignee_ids, title_en, title_zh, desc_en, desc_zh,
      quadrant, today, week_focus, due, duration, pomos_done, pomos_total, conviction,
      next_step_en, next_step_zh, reason_en, reason_zh, ai_suggest, not_now_json,
      recurrence, subtasks_json, tags_json, project_id, section_id, stage_id, scheduled_start, progress, success_rate, risk_level, value_amount, value_currency, progress_log_json, created_at, updated_at
    ) VALUES (
      :id, :user_id, :assignee_ids, :title_en, :title_zh, :desc_en, :desc_zh,
      :quadrant, :today, :week_focus, :due, :duration, 0, :pomos_total, :conviction,
      :next_step_en, :next_step_zh, :reason_en, :reason_zh, :ai_suggest, :not_now_json,
      :recurrence, :subtasks_json, :tags_json, :project_id, :section_id, :stage_id, :scheduled_start, :progress, :success_rate, :risk_level, :value_amount, :value_currency, :progress_log_json, :now, :sync_ts
    )
  `, {
    id, user_id: userId,
    assignee_ids: JSON.stringify(body.assignee_ids ?? []),
    title_en: body.title.en, title_zh: body.title.zh ?? null,
    desc_en: body.desc?.en ?? null, desc_zh: body.desc?.zh ?? null,
    quadrant: body.quadrant ?? "unclassified",
    today: body.today ? 1 : 0,
    week_focus: body.week_focus ? 1 : 0,
    due: body.due ?? null,
    duration: body.duration ?? 0,
    pomos_total: body.pomos_total ?? 0,
    conviction: body.conviction ?? null,
    next_step_en: body.next_step?.en ?? null, next_step_zh: body.next_step?.zh ?? null,
    reason_en: body.reason?.en ?? null, reason_zh: body.reason?.zh ?? null,
    recurrence: body.recurrence ?? "none",
    ai_suggest: body.ai_suggest ?? null,
    not_now_json: JSON.stringify(body.not_now ?? []),
    subtasks_json: JSON.stringify(body.subtasks ?? []),
    // Notes are added through /progress-notes only; a new task starts empty.
    progress_log_json: "[]",
    tags_json: JSON.stringify(body.tags ?? []),
    project_id: body.project_id ?? null,
    section_id: body.section_id ?? null,
    stage_id: body.stage_id ?? null,
    scheduled_start: body.scheduled_start ?? null,
    progress: body.progress ?? 0,
    success_rate: body.success_rate ?? null,
    risk_level: body.risk_level ?? null,
    value_amount: body.value_amount ?? null,
    value_currency: body.value_currency ?? null,
    now, sync_ts: syncTs,
  });

  const row = await queryOne<TaskRow>("SELECT * FROM tasks WHERE id = :id AND deleted_at IS NULL", { id });
  return c.json(rowToTask(row!), 201);
});

// GET /tasks/:id
app.get("/:id", validate("param", IdParam), async (c) => {
  const userId = c.get("userId") as string;
  const row = await queryOne<TaskRow>(
    "SELECT * FROM tasks WHERE id = :id AND user_id = :uid AND deleted_at IS NULL",
    { id: c.req.param("id"), uid: userId }
  );
  if (!row) return httpError(c, 404, "NOT_FOUND", "Not found");
  return c.json(rowToTask(row));
});

// PATCH /tasks/:id
app.patch("/:id", taskMutateLimit, validate("param", IdParam), validate("json", TaskUpdateBodySchema), async (c) => {
  const userId = c.get("userId") as string;
  const taskId = c.req.param("id");
  const body = c.req.valid("json");
  // `:now` here only feeds `updated_at` (the LWW/cursor key) → must be an HLC.
  const now = hlcNow();

  const existing = await queryOne<TaskRow>(
    "SELECT * FROM tasks WHERE id = :id AND user_id = :uid AND deleted_at IS NULL",
    { id: taskId, uid: userId }
  );
  if (!existing) return httpError(c, 404, "NOT_FOUND", "Not found");

  if ("project_id" in body && !(await projectIsOwned(userId, body.project_id))) {
    return httpError(c, 400, "INVALID_PROJECT", "Project not found");
  }

  // Group follows the project: an explicit section_id wins; otherwise moving the
  // task to a different project drops its old group (it belongs to the old one).
  const nextProjectId = "project_id" in body ? (body.project_id ?? null) : existing.project_id;
  const nextSectionId =
    "section_id" in body
      ? (body.section_id ?? null)
      : nextProjectId === existing.project_id ? (existing.section_id ?? null) : null;
  if (!(await sectionBelongsToProject(userId, nextProjectId, nextSectionId))) {
    return httpError(c, 400, "INVALID_SECTION", "Group not found in this project");
  }
  // Stage follows the project the same way.
  const nextStageId =
    "stage_id" in body
      ? (body.stage_id ?? null)
      : nextProjectId === existing.project_id ? (existing.stage_id ?? null) : null;
  if (!(await stageBelongsToProject(userId, nextProjectId, nextStageId))) {
    return httpError(c, 400, "INVALID_STAGE", "Stage not found in this project");
  }

  const merged = {
    assignee_ids: "assignee_ids" in body ? JSON.stringify(body.assignee_ids ?? []) : existing.assignee_ids,
    title_en: body.title?.en ?? existing.title_en,
    title_zh: body.title?.zh ?? existing.title_zh ?? null,
    desc_en: "desc" in body ? (body.desc?.en ?? null) : existing.desc_en,
    desc_zh: "desc" in body ? (body.desc?.zh ?? null) : existing.desc_zh,
    quadrant: body.quadrant ?? existing.quadrant,
    today: "today" in body ? (body.today ? 1 : 0) : existing.today,
    week_focus: "week_focus" in body ? (body.week_focus ? 1 : 0) : existing.week_focus,
    due: "due" in body ? (body.due ?? null) : existing.due,
    duration: body.duration ?? existing.duration,
    pomos_total: body.pomos_total ?? existing.pomos_total,
    conviction: "conviction" in body ? (body.conviction ?? null) : existing.conviction,
    next_step_en: "next_step" in body ? (body.next_step?.en ?? null) : existing.next_step_en,
    next_step_zh: "next_step" in body ? (body.next_step?.zh ?? null) : existing.next_step_zh,
    reason_en: "reason" in body ? (body.reason?.en ?? null) : existing.reason_en,
    reason_zh: "reason" in body ? (body.reason?.zh ?? null) : existing.reason_zh,
    ai_suggest: "ai_suggest" in body ? (body.ai_suggest ?? null) : existing.ai_suggest,
    not_now_json: "not_now" in body ? JSON.stringify(body.not_now) : existing.not_now_json,
    recurrence: body.recurrence ?? existing.recurrence ?? "none",
    subtasks_json: "subtasks" in body ? JSON.stringify(body.subtasks) : (existing.subtasks_json ?? "[]"),
    tags_json: "tags" in body ? JSON.stringify(body.tags) : (existing.tags_json ?? "[]"),
    project_id: nextProjectId,
    section_id: nextSectionId,
    stage_id: nextStageId,
    scheduled_start: "scheduled_start" in body ? (body.scheduled_start ?? null) : existing.scheduled_start,
    progress: body.progress ?? existing.progress ?? 0,
    success_rate: "success_rate" in body ? (body.success_rate ?? null) : (existing.success_rate ?? null),
    risk_level: "risk_level" in body ? (body.risk_level ?? null) : (existing.risk_level ?? null),
    value_amount: "value_amount" in body ? (body.value_amount ?? null) : (existing.value_amount ?? null),
    value_currency: "value_currency" in body ? (body.value_currency ?? null) : (existing.value_currency ?? null),
  };

  await execute(`
    UPDATE tasks SET
      assignee_ids = :assignee_ids, title_en = :title_en, title_zh = :title_zh,
      desc_en = :desc_en, desc_zh = :desc_zh, quadrant = :quadrant,
      today = :today, week_focus = :week_focus, due = :due, duration = :duration, pomos_total = :pomos_total,
      conviction = :conviction, next_step_en = :next_step_en, next_step_zh = :next_step_zh,
      reason_en = :reason_en, reason_zh = :reason_zh, ai_suggest = :ai_suggest,
      not_now_json = :not_now_json, recurrence = :recurrence,
      subtasks_json = :subtasks_json, tags_json = :tags_json, project_id = :project_id, section_id = :section_id, stage_id = :stage_id, scheduled_start = :scheduled_start, progress = :progress, success_rate = :success_rate, risk_level = :risk_level, value_amount = :value_amount, value_currency = :value_currency, updated_at = :now
    WHERE id = :id AND user_id = :uid
  `, { ...merged, id: taskId, uid: userId, now });

  const row = await queryOne<TaskRow>("SELECT * FROM tasks WHERE id = :id AND deleted_at IS NULL", { id: taskId });
  return c.json(rowToTask(row!));
});

// DELETE /tasks/:id
app.delete("/:id", validate("param", IdParam), async (c) => {
  const userId = c.get("userId") as string;
  // Tombstone: both `deleted_at` and `updated_at` are LWW-ordered → HLC.
  const now = hlcNow();
  // Soft delete (tombstone) so the deletion propagates on sync instead of
  // resurrecting. `deleted_at IS NULL` guard makes a repeat delete a 404, as
  // before. The row stays; every read filters `deleted_at IS NULL`.
  const result = await execute(
    "UPDATE tasks SET deleted_at = :now, updated_at = :now WHERE id = :id AND user_id = :uid AND deleted_at IS NULL",
    { id: c.req.param("id"), uid: userId, now }
  );
  if (result.changes === 0) return httpError(c, 404, "NOT_FOUND", "Not found");
  return new Response(null, { status: 204 });
});

// POST /tasks/:id/complete
app.post("/:id/complete", validate("param", IdParam), async (c) => {
  const userId = c.get("userId") as string;
  const taskId = c.req.param("id");

  const task = await queryOne<TaskRow>(
    "SELECT * FROM tasks WHERE id = :id AND user_id = :uid AND deleted_at IS NULL",
    { id: taskId, uid: userId }
  );
  if (!task) return httpError(c, 404, "NOT_FOUND", "Not found");

  const now = new Date().toISOString();
  // `completed_at`/`created_at` are plain wall-clock; `updated_at` on every
  // syncable row (the completed_entry, the task, the spawned next task) is the
  // LWW/cursor key → HLC.
  const syncTs = hlcNow();
  const entryId = "c_" + nanoid(10);
  const recurrence = task.recurrence ?? "none";

  const stmts: Parameters<typeof batch>[0] = [
    {
      sql: `INSERT INTO completed_entries (id, user_id, task_id, title_en, title_zh, duration, quadrant, started_at, completed_at, updated_at, project_id, tags_json, subtasks_json)
            VALUES (:id, :user_id, :task_id, :title_en, :title_zh, :duration, :quadrant, :started_at, :completed_at, :sync_ts, :project_id, :tags_json, :subtasks_json)`,
      args: {
        id: entryId, user_id: userId, task_id: taskId,
        title_en: task.title_en, title_zh: task.title_zh ?? null,
        duration: task.duration, quadrant: task.quadrant,
        started_at: null, completed_at: now, sync_ts: syncTs,
        project_id: task.project_id ?? null,
        tags_json: task.tags_json ?? "[]",
        subtasks_json: task.subtasks_json ?? "[]",
      },
    },
    {
      sql: "UPDATE tasks SET completed = 1, updated_at = :sync_ts WHERE id = :id AND user_id = :uid",
      args: { id: taskId, uid: userId, sync_ts: syncTs },
    },
  ];

  // Auto-spawn next recurrence
  if (recurrence !== "none") {
    const nextDue = calcNextDue(task.due ?? null, recurrence);
    const nextId = "t_" + nanoid(10);
    stmts.push({
      sql: `INSERT INTO tasks (
              id, user_id, assignee_ids, title_en, title_zh, desc_en, desc_zh,
              quadrant, today, due, duration, pomos_done, pomos_total, conviction,
              next_step_en, next_step_zh, reason_en, reason_zh, ai_suggest, not_now_json,
              recurrence, tags_json, project_id, section_id, created_at, updated_at
            ) VALUES (
              :id, :user_id, :assignee_ids, :title_en, :title_zh, :desc_en, :desc_zh,
              :quadrant, 0, :due, :duration, 0, :pomos_total, NULL,
              NULL, NULL, NULL, NULL, NULL, '[]',
              :recurrence, :tags_json, :project_id, :section_id, :now, :sync_ts
            )`,
      args: {
        id: nextId, user_id: userId,
        assignee_ids: task.assignee_ids ?? "[]",
        title_en: task.title_en, title_zh: task.title_zh ?? null,
        desc_en: task.desc_en ?? null, desc_zh: task.desc_zh ?? null,
        quadrant: task.quadrant,
        due: nextDue,
        duration: task.duration, pomos_total: task.pomos_total,
        recurrence,
        // Tags and project are organizing labels, not per-instance progress —
        // carry them to the next occurrence (subtasks intentionally reset).
        tags_json: task.tags_json ?? "[]",
        project_id: task.project_id ?? null,
        section_id: task.section_id ?? null,
        now, sync_ts: syncTs,
      },
    });
  }

  await batch(stmts);
  const body: TaskCompleteResponse = { ok: true, entry_id: entryId };
  return c.json(body);
});

// POST /tasks/:id/uncomplete
app.post("/:id/uncomplete", validate("param", IdParam), async (c) => {
  const userId = c.get("userId") as string;
  const taskId = c.req.param("id");

  const task = await queryOne(
    "SELECT * FROM tasks WHERE id = :id AND user_id = :uid AND completed = 1 AND deleted_at IS NULL",
    { id: taskId, uid: userId }
  );
  if (!task) return httpError(c, 404, "NOT_FOUND", "Not found");

  // Both writes touch the LWW/cursor key (`updated_at` / tombstone `deleted_at`)
  // on syncable rows → HLC.
  const now = hlcNow();

  await batch([
    {
      sql: "UPDATE tasks SET completed = 0, updated_at = :now WHERE id = :id AND user_id = :uid",
      args: { id: taskId, uid: userId, now },
    },
    {
      // Soft-delete the completed-log rows so the removal propagates on sync.
      // Bump updated_at too so the tombstone advances the LWW key / cursor.
      sql: "UPDATE completed_entries SET deleted_at = :now, updated_at = :now WHERE task_id = :task_id AND user_id = :uid AND deleted_at IS NULL",
      args: { task_id: taskId, uid: userId, now },
    },
  ]);

  const row = await queryOne<TaskRow>("SELECT * FROM tasks WHERE id = :id AND deleted_at IS NULL", { id: taskId });
  return c.json(rowToTask(row!));
});

// ── Progress notes (进展记录) ──────────────────────────────────────────────────
// Notes are written one at a time here and nowhere else: the task PATCH above
// never touches `progress_log_json`, so editing a task cannot clear them.
// Each write is a compare-and-swap on the stored list (retried on a concurrent
// change), so two notes added at the same moment are both kept.

const NoteParam = z.object({ id: z.string().min(1).max(50), noteId: z.string().min(1).max(64) });

type NoteFailure = { status: 400 | 404 | 409; code: ErrorCode; message: string };
type NoteChange = { ok: true; log: TaskProgressNote[] } | ({ ok: false } & NoteFailure);

async function changeProgressLog(
  userId: string,
  taskId: string,
  change: (log: TaskProgressNote[]) => NoteChange,
): Promise<{ row: TaskRow } | NoteFailure> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const row = await queryOne<TaskRow>(
      "SELECT * FROM tasks WHERE id = :id AND user_id = :uid AND deleted_at IS NULL",
      { id: taskId, uid: userId },
    );
    if (!row) return { status: 404, code: "NOT_FOUND", message: "Not found" };
    const stored = row.progress_log_json ?? "[]";
    const result = change(safeParse<TaskProgressNote[]>(stored, []));
    if (!result.ok) return result;
    const next = JSON.stringify(result.log);
    if (next === stored) return { row };
    const res = await execute(
      `UPDATE tasks SET progress_log_json = :next, updated_at = :now
       WHERE id = :id AND user_id = :uid AND deleted_at IS NULL AND COALESCE(progress_log_json, '[]') = :stored`,
      { next, now: hlcNow(), id: taskId, uid: userId, stored },
    );
    if (res.changes > 0) {
      const updated = await queryOne<TaskRow>("SELECT * FROM tasks WHERE id = :id AND deleted_at IS NULL", { id: taskId });
      if (!updated) return { status: 404, code: "NOT_FOUND", message: "Not found" };
      return { row: updated };
    }
  }
  return { status: 409, code: "WRITE_CONFLICT", message: "The task kept changing while saving — please retry" };
}

// POST /tasks/:id/progress-notes — add one note
app.post(
  "/:id/progress-notes",
  taskMutateLimit,
  validate("param", IdParam),
  validate("json", TaskProgressNoteCreateBodySchema),
  async (c) => {
    const userId = c.get("userId") as string;
    const body = c.req.valid("json");
    const note: TaskProgressNote = {
      id: body.id ?? `pn_${nanoid(12)}`,
      date: body.date,
      text: body.text,
      created_at: new Date().toISOString(),
    };
    const out = await changeProgressLog(userId, c.req.param("id"), (log) => {
      // A retried add (same client id) is a no-op, never a duplicate.
      if (log.some((n) => n.id === note.id)) return { ok: true, log };
      if (log.length >= MAX_PROGRESS_NOTES) {
        return { ok: false, status: 400, code: "PROGRESS_LOG_FULL", message: `A task keeps at most ${MAX_PROGRESS_NOTES} progress notes` };
      }
      return { ok: true, log: [...log, note] };
    });
    if (!("row" in out)) return httpError(c, out.status, out.code, out.message);
    return c.json(rowToTask(out.row), 201);
  },
);

// PATCH /tasks/:id/progress-notes/:noteId — edit one note
app.patch(
  "/:id/progress-notes/:noteId",
  taskMutateLimit,
  validate("param", NoteParam),
  validate("json", TaskProgressNoteUpdateBodySchema),
  async (c) => {
    const userId = c.get("userId") as string;
    const { id, noteId } = c.req.valid("param");
    const body = c.req.valid("json");
    const out = await changeProgressLog(userId, id, (log) => {
      if (!log.some((n) => n.id === noteId)) return { ok: false, status: 404, code: "NOT_FOUND", message: "Progress note not found" };
      const editedAt = new Date().toISOString();
      return {
        ok: true,
        log: log.map((n) =>
          n.id === noteId ? { ...n, ...(body.date && { date: body.date }), ...(body.text && { text: body.text }), edited_at: editedAt } : n,
        ),
      };
    });
    if (!("row" in out)) return httpError(c, out.status, out.code, out.message);
    return c.json(rowToTask(out.row));
  },
);

// DELETE /tasks/:id/progress-notes/:noteId — the user deletes one note explicitly
app.delete("/:id/progress-notes/:noteId", taskMutateLimit, validate("param", NoteParam), async (c) => {
  const userId = c.get("userId") as string;
  const { id, noteId } = c.req.valid("param");
  const out = await changeProgressLog(userId, id, (log) =>
    log.some((n) => n.id === noteId)
      ? { ok: true, log: log.filter((n) => n.id !== noteId) }
      : { ok: false, status: 404, code: "NOT_FOUND", message: "Progress note not found" },
  );
  if (!("row" in out)) return httpError(c, out.status, out.code, out.message);
  return c.json(rowToTask(out.row));
});

export default app;
