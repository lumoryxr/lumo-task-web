/**
 * The numbers behind a project's weekly brief (项目周报): the image a project
 * owner exports from the project page to share with leadership.
 *
 * Leads with what an executive asks first — is it on track, how far along,
 * what moved this week, what is at risk, what lands next — and keeps every
 * list complete here so the card decides how much to show.
 *
 * Pure (no React, no store) so every rule is unit-tested.
 */
import { goalPct, isKpiGoal } from "@/utils/goalKpi";
import { valueTotals, type ValueTotal } from "@/lib/taskValue";
import type {
  CompletedEntry,
  GoalConfidence,
  LocalizedString,
  ProjectGoal,
  ProjectSection,
  ProjectStage,
  Subtask,
  Task,
} from "@/types/task";

export type BriefHealth = "on_track" | "at_risk" | "off_track";
export type BriefReason = "overdue" | "high_risk" | "low_success";

/** Below this estimated success rate a task is flagged as unlikely to succeed. */
export const LOW_SUCCESS_RATE = 50;
/** This many overdue tasks put the whole project off track. */
const OFF_TRACK_OVERDUE = 3;
/** "Next" looks this many days ahead, today included. */
const NEXT_DAYS = 7;

export interface BriefDone {
  id: string;
  /** The closed task's id (null for history entries that never had one). */
  taskId: string | null;
  title: LocalizedString;
  /** Local date it was closed (YYYY-MM-DD). */
  date: string;
  /** Primary owner, when known. */
  assigneeId: string | null;
  /** Its checklist as it stood when closed: done and not done. */
  subtasks: Subtask[];
}

/** One open task as a brief row: the facts a reader needs, no more. */
export interface BriefTaskRow {
  taskId: string;
  title: LocalizedString;
  assigneeIds: string[];
  /** Stage name (null when not staged). */
  stage: string | null;
  /** Its position in the project's stage track, 0-based (null when not staged). */
  stageIndex: number | null;
  due: string | null;
  overdueDays: number;
  progress: number;
  riskLevel: Task["risk_level"] | null;
  successRate: number | null;
  value: { amount: number; currency: NonNullable<Task["value_currency"]> } | null;
  subtasksDone: number;
  subtasksTotal: number;
  /** The newest progress note, whatever week it was written. */
  latestNote: { text: string; date: string } | null;
}

/** A project group (section) with its open tasks; id/name null = ungrouped. */
export interface BriefGroup {
  id: string | null;
  name: string | null;
  tasks: BriefTaskRow[];
}

/** Workload per person; id null = nobody assigned. */
export interface BriefPerson {
  id: string | null;
  /** Tasks closed this week. */
  done: number;
  /** Subtasks ticked off in the tasks closed this week. */
  subtasksDone: number;
  /** Open tasks they are on. */
  open: number;
  /** Open tasks due or scheduled in the coming week. */
  next: number;
}

export interface BriefRisk {
  taskId: string;
  title: LocalizedString;
  reasons: BriefReason[];
  due: string | null;
  /** Days past due (0 when not overdue). */
  overdueDays: number;
  successRate: number | null;
  assigneeId: string | null;
}

export interface BriefGoal {
  text: string;
  pct: number;
  done: boolean;
  confidence: GoalConfidence | undefined;
  /** A KPI goal (has a target) — current/target/start/unit apply. */
  kpi: boolean;
  current: number | undefined;
  target: number | undefined;
  start: number | undefined;
  unit: string | undefined;
}

export interface ProjectBrief {
  weekStart: string;
  weekEnd: string;
  health: BriefHealth;
  progressPct: number;
  doneTotal: number;
  openCount: number;
  total: number;
  doneThisWeek: BriefDone[];
  attention: BriefRisk[];
  openValue: ValueTotal[];
  /** Open tasks per stage, in track order (empty when the project has no stages). */
  stages: Array<{ id: string; name: string; count: number }>;
  /** Open tasks in no (known) stage. */
  unstaged: number;
  goals: BriefGoal[];
  /** Tasks closed per day, Monday to Sunday. */
  daily: Array<{ date: string; count: number }>;
  /** Open tasks by group, in the project's group order (ungrouped last, empty groups left out). */
  groups: BriefGroup[];
  /** Workload per person, busiest this week first; unassigned last. */
  people: BriefPerson[];
  /** Open tasks due or scheduled in the coming week. */
  nextCount: number;
}

/** A Date as the local calendar day, YYYY-MM-DD. */
export function localDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function addDays(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
}

/** Whole days from `from` to `to` (both YYYY-MM-DD). */
function daysBetween(from: string, to: string): number {
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86_400_000);
}

/** The Monday–Sunday week around `day`, as local dates. */
export function weekRange(day: Date): { start: string; end: string } {
  const monday = addDays(day, -((day.getDay() + 6) % 7));
  return { start: localDate(monday), end: localDate(addDays(monday, 6)) };
}

/** Ids of the tasks closed in `today`'s week — the ones the brief fetches in full. */
export function closedThisWeekTaskIds(completed: CompletedEntry[], today: Date): string[] {
  const { start, end } = weekRange(today);
  return completed.flatMap((e) => {
    if (!e.taskId || !e.completedAt) return [];
    const date = localDate(new Date(e.completedAt));
    return date >= start && date <= end ? [e.taskId] : [];
  });
}

const primaryAssignee = (t: Task): string | null => t.assignee_ids?.[0] ?? null;

/** Open tasks: overdue first, then by due date, undated last. */
function byUrgency(a: BriefTaskRow, b: BriefTaskRow): number {
  return b.overdueDays - a.overdueDays || (a.due ?? "9999").localeCompare(b.due ?? "9999");
}

export function computeProjectBrief({
  project,
  tasks,
  completed,
  completedTasks = [],
  today,
}: {
  project: { goals: ProjectGoal[]; stages?: ProjectStage[]; sections?: ProjectSection[] };
  /** The project's tasks in the store (open, and any closed ones still loaded). */
  tasks: Task[];
  /** The project's completion history (all time). */
  completed: CompletedEntry[];
  /** This week's closed tasks fetched in full (owner, checklist), when available. */
  completedTasks?: Task[];
  today: Date;
}): ProjectBrief {
  const { start: weekStart, end: weekEnd } = weekRange(today);
  const todayStr = localDate(today);
  const horizon = localDate(addDays(today, NEXT_DAYS));
  const inWeek = (date: string) => date >= weekStart && date <= weekEnd;
  const open = tasks.filter((t) => !t.completed);

  const doneTotal = completed.length;
  const total = doneTotal + open.length;

  const detail = new Map<string, Task>();
  for (const t of tasks) if (t.completed) detail.set(t.id, t);
  for (const t of completedTasks) detail.set(t.id, t);

  const doneThisWeek: BriefDone[] = completed
    .filter((e) => e.completedAt)
    .map((e) => ({ e, at: e.completedAt as string, date: localDate(new Date(e.completedAt as string)) }))
    .filter((x) => inWeek(x.date))
    .sort((a, b) => b.at.localeCompare(a.at))
    .map(({ e, date }) => {
      const full = e.taskId ? detail.get(e.taskId) : undefined;
      return {
        id: e.id,
        taskId: e.taskId ?? null,
        title: e.title,
        date,
        assigneeId: full ? primaryAssignee(full) : null,
        subtasks: full?.subtasks ?? e.subtasks ?? [],
      };
    });

  const attention: BriefRisk[] = open
    .map((t) => {
      const overdueDays = t.due && t.due < todayStr ? daysBetween(t.due, todayStr) : 0;
      const successRate = typeof t.success_rate === "number" ? t.success_rate : null;
      const reasons: BriefReason[] = [];
      if (overdueDays > 0) reasons.push("overdue");
      if (t.risk_level === "high") reasons.push("high_risk");
      if (successRate !== null && successRate < LOW_SUCCESS_RATE) reasons.push("low_success");
      return { taskId: t.id, title: t.title, reasons, due: t.due ?? null, overdueDays, successRate, assigneeId: primaryAssignee(t) };
    })
    .filter((r) => r.reasons.length > 0)
    // Most overdue first, then high risk, then the least likely to succeed.
    .sort(
      (a, b) =>
        b.overdueDays - a.overdueDays ||
        Number(b.reasons.includes("high_risk")) - Number(a.reasons.includes("high_risk")) ||
        (a.successRate ?? 101) - (b.successRate ?? 101),
    );

  const goals: BriefGoal[] = project.goals.map((g) => {
    const kpi = isKpiGoal(g);
    return {
      text: g.text,
      pct: goalPct(g),
      done: g.done,
      confidence: g.confidence,
      kpi,
      current: kpi ? g.current ?? g.start ?? 0 : undefined,
      target: kpi ? g.target : undefined,
      start: kpi ? g.start : undefined,
      unit: kpi ? g.unit : undefined,
    };
  });

  const overdue = attention.filter((r) => r.overdueDays > 0);
  const health: BriefHealth =
    goals.some((g) => g.confidence === "off_track") ||
    overdue.some((r) => r.reasons.includes("high_risk")) ||
    overdue.length >= OFF_TRACK_OVERDUE
      ? "off_track"
      : goals.some((g) => g.confidence === "at_risk") || attention.length > 0
        ? "at_risk"
        : "on_track";

  const stageList = project.stages ?? [];
  const stages = stageList.map((s) => ({ id: s.id, name: s.name, count: open.filter((t) => t.stage_id === s.id).length }));
  const known = new Set(stageList.map((s) => s.id));
  const unstaged = open.filter((t) => !t.stage_id || !known.has(t.stage_id)).length;
  const stageName = new Map(stageList.map((s) => [s.id, s.name]));
  const stagePos = new Map(stageList.map((s, i) => [s.id, i]));

  const row = (t: Task): BriefTaskRow => {
    const subtasks = t.subtasks ?? [];
    const latest = [...(t.progress_log ?? [])].sort(
      (a, b) => b.date.localeCompare(a.date) || b.created_at.localeCompare(a.created_at),
    )[0];
    return {
      taskId: t.id,
      title: t.title,
      assigneeIds: t.assignee_ids ?? [],
      stage: (t.stage_id && stageName.get(t.stage_id)) || null,
      stageIndex: t.stage_id ? stagePos.get(t.stage_id) ?? null : null,
      due: t.due ?? null,
      overdueDays: t.due && t.due < todayStr ? daysBetween(t.due, todayStr) : 0,
      progress: t.progress ?? 0,
      riskLevel: t.risk_level ?? null,
      successRate: typeof t.success_rate === "number" ? t.success_rate : null,
      value: typeof t.value_amount === "number" && t.value_currency ? { amount: t.value_amount, currency: t.value_currency } : null,
      subtasksDone: subtasks.filter((st) => st.completed).length,
      subtasksTotal: subtasks.length,
      latestNote: latest ? { text: latest.text, date: latest.date } : null,
    };
  };
  const sectionList = project.sections ?? [];
  const knownSection = new Set(sectionList.map((s) => s.id));
  const groups: BriefGroup[] = [
    ...sectionList.map((s) => ({ id: s.id as string | null, name: s.name as string | null, tasks: open.filter((t) => t.section_id === s.id) })),
    { id: null, name: null, tasks: open.filter((t) => !t.section_id || !knownSection.has(t.section_id)) },
  ]
    .filter((g) => g.tasks.length > 0)
    .map((g) => ({ ...g, tasks: g.tasks.map(row).sort(byUrgency) }));

  const daily = Array.from({ length: 7 }, (_, i) => {
    const date = localDate(addDays(new Date(`${weekStart}T00:00:00`), i));
    return { date, count: doneThisWeek.filter((d) => d.date === date).length };
  });

  // "Next" = open work due or scheduled from today through the coming week.
  const isNext = (t: Task) => {
    const when = t.scheduled_start ? t.scheduled_start.slice(0, 10) : null;
    return [t.due, when].some((d) => !!d && d >= todayStr && d <= horizon);
  };
  const tally = new Map<string | null, BriefPerson>();
  const person = (id: string | null) => {
    let p = tally.get(id);
    if (!p) tally.set(id, (p = { id, done: 0, subtasksDone: 0, open: 0, next: 0 }));
    return p;
  };
  const owners = (ids: string[] | undefined) => (ids && ids.length > 0 ? ids : [null]);
  for (const t of open) {
    const next = isNext(t);
    for (const id of owners(t.assignee_ids)) {
      const p = person(id);
      p.open += 1;
      if (next) p.next += 1;
    }
  }
  for (const d of doneThisWeek) {
    const full = d.taskId ? detail.get(d.taskId) : undefined;
    for (const id of owners(full?.assignee_ids)) person(id).done += 1;
    for (const st of d.subtasks) if (st.completed) person(st.assignee_id ?? d.assigneeId).subtasksDone += 1;
  }
  const people = [...tally.values()].sort(
    (a, b) =>
      Number(a.id === null) - Number(b.id === null) ||
      b.done - a.done ||
      b.subtasksDone - a.subtasksDone ||
      b.open - a.open,
  );

  return {
    weekStart,
    weekEnd,
    health,
    progressPct: total > 0 ? Math.round((doneTotal / total) * 100) : 0,
    doneTotal,
    openCount: open.length,
    total,
    doneThisWeek,
    attention,
    openValue: valueTotals(open),
    stages,
    unstaged,
    goals,
    daily,
    groups,
    people,
    nextCount: open.filter(isNext).length,
  };
}
