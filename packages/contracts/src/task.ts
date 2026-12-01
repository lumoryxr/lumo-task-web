import { z } from "zod";
import {
  LocalizedStringSchema,
  LongLocalizedStringSchema,
  QuadrantSchema,
  RecurrenceSchema,
  type LocalizedString,
  type LongLocalizedString,
  type Quadrant,
  type TaskRecurrence,
  patchBodyOf,
} from "./primitives.js";

/**
 * Task contract — the single source of truth for the `/v1/tasks` protocol.
 *
 * Two shapes live here on purpose and must be reviewed together:
 *   • Request bodies  (`TaskCreateBodySchema`, `TaskUpdateBodySchema`) — what
 *     clients send; validated by the backend at the route boundary.
 *   • Wire response   (`TaskWireSchema`) — exactly what the backend returns
 *     (nullable fields, server timestamps). The backend response handler is
 *     typed against this, and an integration test parses every response with
 *     it so implementation drift fails CI.
 *
 * The frontend additionally re-exports the normalized client view (`Task`,
 * below): the adapter in `web-app/src/api/client.ts` converts the wire shape's
 * `null`s into `undefined`. Keeping the view type here co-located with the wire
 * schema is what prevents the two from drifting across packages.
 */

export const SubtaskSchema = z.object({
  id: z.string(),
  title: z.string().max(500),
  completed: z.boolean(),
  // Optional single owner of this step (a Person id). Null/absent = unassigned.
  assignee_id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).nullable().optional(),
});

/** Most progress notes kept on one task. */
export const MAX_PROGRESS_NOTES = 200;
/** Longest progress note, in characters. */
export const MAX_PROGRESS_NOTE_LENGTH = 2000;

/**
 * One dated progress update on a task (进展): what happened on `date`, in the
 * user's words. Notes are kept newest-relevant by date in the UI; `created_at`
 * orders notes within a day and `edited_at` marks a note changed later.
 */
export const TaskProgressNoteSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  /** The day this progress is for (YYYY-MM-DD), in the user's calendar. */
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  text: z.string().trim().min(1).max(MAX_PROGRESS_NOTE_LENGTH),
  created_at: z.string().min(1).max(40),
  edited_at: z.string().min(1).max(40).optional(),
});
export type TaskProgressNote = z.infer<typeof TaskProgressNoteSchema>;

const NoteDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const NoteTextSchema = z.string().trim().min(1).max(MAX_PROGRESS_NOTE_LENGTH);

/**
 * Progress notes are written ONE AT A TIME through their own endpoints
 * (`/v1/tasks/:id/progress-notes`), never as a list inside a task body. A task
 * edit therefore cannot replace or clear them, and two devices adding notes at
 * the same time both keep theirs.
 */
/** `POST /v1/tasks/:id/progress-notes` — add one note. A client id makes a retry idempotent. */
export const TaskProgressNoteCreateBodySchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional(),
  date: NoteDateSchema,
  text: NoteTextSchema,
});
export type TaskProgressNoteCreateBody = z.infer<typeof TaskProgressNoteCreateBodySchema>;

/** `PATCH /v1/tasks/:id/progress-notes/:noteId` — change one note's day and/or text. */
export const TaskProgressNoteUpdateBodySchema = z
  .object({ date: NoteDateSchema.optional(), text: NoteTextSchema.optional() })
  .refine((b) => b.date !== undefined || b.text !== undefined, { message: "Nothing to change" });
export type TaskProgressNoteUpdateBody = z.infer<typeof TaskProgressNoteUpdateBodySchema>;

const NotNowItemSchema = z.object({
  id: z.string(),
  reason: LocalizedStringSchema,
});

// A single task label: trimmed, non-empty, capped at 30 chars.
const TagSchema = z.string().trim().min(1).max(30);

// Case-insensitive de-duplication, preserving first-seen order and the caller's
// original casing. The client (TagInput) already blocks duplicate entry; doing
// it here too means the API boundary — the real source of truth — guarantees a
// task's stored tags never fragment into "Work"/"work" duplicates, regardless
// of which client (or direct API caller) wrote them.
function dedupeTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const tag of tags) {
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
  }
  return out;
}

// Free-form labels, a second organizing axis orthogonal to the quadrant.
// Trimmed 1..30 chars each, at most 20 per task (keeps rows/sync bounded), and
// de-duplicated case-insensitively at the boundary.
const TagsFieldSchema = z.array(TagSchema).max(20).default([]).transform(dedupeTags);

// Who the task is assigned to, in order. The FIRST id is the primary assignee
// (主责任人) — the one owner shown on rows and cards; the rest are supporting
// assignees shown in the task's details. Keeping the primary as list position
// (not a separate field) means a task with assignees always has exactly one
// primary, and removing it promotes the next person. A person may appear once.
const AssigneeIdsSchema = z
  .array(z.string())
  .refine((ids) => new Set(ids).size === ids.length, {
    message: "assignee_ids must not list the same person twice",
  });

/** The primary assignee of a task: the first of its `assignee_ids`, or null. */
export function primaryAssigneeId(ids: readonly string[] | null | undefined): string | null {
  return ids && ids.length > 0 ? ids[0] : null;
}

// Completion percentage set by the user: a whole number from 0 (not started)
// to 100 (done). Independent of `completed`, which still marks the task done.
const ProgressSchema = z.number().int().min(0).max(100);

// Success rate (成功率): the owner's estimate, as a whole-number percentage, of
// how likely the task is to succeed. Optional — null/absent means "not judged".
const SuccessRateSchema = z.number().int().min(0).max(100);

/** Risk levels (风险等级), lowest first. */
export const RISK_LEVELS = ["low", "medium", "high"] as const;
/** How risky a task is. Optional on a task — null/absent means "not assessed". */
export const TaskRiskLevelSchema = z.enum(RISK_LEVELS);
export type TaskRiskLevel = z.infer<typeof TaskRiskLevelSchema>;

// Value (价值 / 空间): what finishing the task is worth in money — or the size
// of the opportunity it opens. A non-negative amount (decimals allowed) and its
// currency. Both optional; null/absent means "not estimated".
/** Largest accepted value amount (a quadrillion — far beyond any real task). */
export const MAX_TASK_VALUE = 1e15;
const TaskValueAmountSchema = z.number().finite().min(0).max(MAX_TASK_VALUE);
/** Currencies a task value can be given in. */
export const TASK_VALUE_CURRENCIES = ["CNY", "USD", "EUR", "JPY", "GBP", "HKD"] as const;
export const TaskValueCurrencySchema = z.enum(TASK_VALUE_CURRENCIES);
export type TaskValueCurrency = z.infer<typeof TaskValueCurrencySchema>;

// ── Request bodies ────────────────────────────────────────────────────────────

export const TaskCreateBodySchema = z.object({
  // Optional client-generated id (offline-first, ADR-0003 Phase 4): lets a client
  // create an entity offline with a stable id and replay the create idempotently.
  // Server-generated when absent.
  id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional(),
  title: LocalizedStringSchema,
  desc: LongLocalizedStringSchema.optional().nullable(),
  quadrant: QuadrantSchema.default("unclassified"),
  today: z.boolean().default(false),
  week_focus: z.boolean().default(false),
  due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  duration: z.number().int().min(0).max(1440).default(0),
  pomos_total: z.number().int().default(0),
  assignee_ids: AssigneeIdsSchema.default([]),
  conviction: z.number().nullable().optional(),
  next_step: LongLocalizedStringSchema.optional().nullable(),
  recurrence: RecurrenceSchema.default("none"),
  reason: LongLocalizedStringSchema.optional().nullable(),
  ai_suggest: QuadrantSchema.nullable().optional(),
  not_now: z.array(NotNowItemSchema).default([]),
  subtasks: z.array(SubtaskSchema).default([]),
  progress: ProgressSchema.default(0),
  success_rate: SuccessRateSchema.nullable().optional(),
  risk_level: TaskRiskLevelSchema.nullable().optional(),
  value_amount: TaskValueAmountSchema.nullable().optional(),
  value_currency: TaskValueCurrencySchema.nullable().optional(),
  // Note: progress notes (进展记录) are deliberately NOT a body field — they
  // have their own endpoints, so editing a task can never wipe them.
  tags: TagsFieldSchema,
  // Optional owning project (#211). Null/absent = unfiled. The backend verifies
  // the referenced project belongs to the same user before persisting.
  project_id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).nullable().optional(),
  // Optional custom group inside the owning project (a ProjectSection id).
  // Null/absent = ungrouped. The backend verifies it exists in the project.
  section_id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).nullable().optional(),
  // Optional current stage within the owning project's stage track (a
  // ProjectStage id). Null/absent = not staged. Verified against the project.
  stage_id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).nullable().optional(),
  scheduled_start: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/)
    .nullable()
    .optional(),
});

export const TaskUpdateBodySchema = patchBodyOf(TaskCreateBodySchema);

// ── List query params ─────────────────────────────────────────────────────────
// GET /tasks query string. `q` is an optional case-insensitive keyword that the
// backend matches against task title/description (both locales). Bounded length
// keeps the LIKE scan cheap and rejects abusive input at the route boundary.

export const TaskListQuerySchema = z.object({
  q: z.string().trim().min(1).max(200).optional(),
  // Pagination (keyset). limit is always applied (default 50, max 200) so an
  // unbounded response is impossible. cursor is an opaque keyset token.
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().min(1).max(256).optional(),
});

// ── Wire response ─────────────────────────────────────────────────────────────

export const TaskWireSchema = z.object({
  id: z.string(),
  assignee_ids: z.array(z.string()),
  title: LocalizedStringSchema,
  desc: LongLocalizedStringSchema.nullable(),
  quadrant: QuadrantSchema,
  today: z.boolean(),
  week_focus: z.boolean(),
  due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().catch(null),
  duration: z.number(),
  pomos_done: z.number(),
  pomos_total: z.number(),
  conviction: z.number().nullable(),
  next_step: LongLocalizedStringSchema.nullable(),
  reason: LongLocalizedStringSchema.nullable(),
  ai_suggest: QuadrantSchema.nullable().catch(null),
  completed: z.boolean(),
  not_now: z.array(NotNowItemSchema),
  recurrence: RecurrenceSchema,
  subtasks: z.array(SubtaskSchema),
  tags: z.array(z.string()).catch([]),
  project_id: z.string().nullable().catch(null),
  scheduled_start: z.string().nullable(),
  progress: ProgressSchema,
  progress_log: z.array(TaskProgressNoteSchema).default([]),
  section_id: z.string().nullable(),
  stage_id: z.string().nullable(),
  success_rate: SuccessRateSchema.nullable(),
  risk_level: TaskRiskLevelSchema.nullable(),
  value_amount: TaskValueAmountSchema.nullable(),
  value_currency: TaskValueCurrencySchema.nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});

// ── Paginated list response ───────────────────────────────────────────────────
// GET /tasks returns a keyset-paginated envelope: a page of items plus the
// cursor to fetch the next page (null on the last page).

export const TaskListResponseSchema = z.object({
  items: z.array(TaskWireSchema),
  nextCursor: z.string().nullable(),
});

// ── Complete-task response ────────────────────────────────────────────────────
// POST /tasks/:id/complete does not return a Task; it acknowledges the write and
// returns the id of the created completed-log entry.

export const TaskCompleteResponseSchema = z.object({
  ok: z.literal(true),
  entry_id: z.string(),
});

// ── Inferred request/wire types ───────────────────────────────────────────────
// Request payload types use z.input so fields with a Zod default (quadrant,
// today, duration, …) are optional in what the client sends. The wire/response
// types use z.infer (defaults already applied by the server).

export type TaskCreateInput = z.input<typeof TaskCreateBodySchema>;
export type TaskUpdateInput = z.input<typeof TaskUpdateBodySchema>;
export type TaskListQuery = z.input<typeof TaskListQuerySchema>;
export type TaskWire = z.infer<typeof TaskWireSchema>;
export type TaskListResponse = z.infer<typeof TaskListResponseSchema>;
export type TaskCompleteResponse = z.infer<typeof TaskCompleteResponseSchema>;

// ── Normalized client view (re-exported by web-app/src/types/task.ts) ─────────
// Re-export shared primitive view types so consumers import them from one place.
export type { LocalizedString, Quadrant, TaskRecurrence };

export interface Subtask {
  id: string;
  title: string;
  completed: boolean;
  /** Person responsible for this step, or null/undefined when unassigned. */
  assignee_id?: string | null;
}

export interface Task {
  id: string;
  /** Person IDs — references People in the people list. Multiple allowed. */
  assignee_ids?: string[];
  title: LocalizedString;
  desc?: LongLocalizedString | null;
  quadrant: Quadrant;
  /** Whether the task is included in today's plan. */
  today: boolean;
  /** Whether the task is a weekly focus item. */
  week_focus: boolean;
  /** Strict ISO date (YYYY-MM-DD) or null when no due date is set. */
  due: string | null;
  /** Estimated minutes. */
  duration: number;
  pomos_done: number;
  pomos_total: number;
  /** Conviction score 0..1, used by the Today recommendation card. */
  conviction?: number;
  /** Lumo's suggested next step. */
  next_step?: LongLocalizedString;
  /** Why Lumo deprioritized other items in favor of this one. */
  reason?: LongLocalizedString;
  /** AI suggested quadrant (used when `quadrant === "unclassified"`). */
  ai_suggest?: Quadrant;
  /** Done-state. */
  completed?: boolean;
  /** Counter-recommendations to be transparent about what's NOT being shown. */
  not_now?: Array<{ id: string; reason: LocalizedString }>;
  /** Recurrence rule — when task is completed, a copy is spawned for the next occurrence. */
  recurrence?: TaskRecurrence;
  /** Inline sub-tasks for breaking a task into smaller steps. */
  subtasks?: Subtask[];
  /** Free-form labels — a second organizing axis orthogonal to the quadrant. */
  tags?: string[];
  /** Owning project id (#211), or null/undefined when the task is unfiled. */
  project_id?: string | null;
  /** ISO datetime (YYYY-MM-DDTHH:MM:SS) for a specific time block on the calendar. */
  scheduled_start?: string | null;
  /** Completion percentage, a whole number 0..100 set by the user. */
  progress?: number;
  /** Estimated chance of success (成功率), a whole number 0..100, or null when not judged. */
  success_rate?: number | null;
  /** Risk level (风险等级), or null when not assessed. */
  risk_level?: TaskRiskLevel | null;
  /** Value (价值 / 空间): what the task is worth, in `value_currency`; null when not estimated. */
  value_amount?: number | null;
  /** Currency of `value_amount`, or null. */
  value_currency?: TaskValueCurrency | null;
  /** Dated progress notes (进展记录), in no particular order. */
  progress_log?: TaskProgressNote[];
  /** Custom group inside the owning project (ProjectSection id), or null when ungrouped. */
  section_id?: string | null;
  /** Current stage in the owning project's stage track (ProjectStage id), or null. */
  stage_id?: string | null;
  /** ISO 8601 server timestamp — when the task was created. Read-only. */
  created_at?: string;
  /** ISO 8601 server timestamp — last write (edit, AI classify, focus). Read-only. Powers Q2 stagnation. */
  updated_at?: string;
}
