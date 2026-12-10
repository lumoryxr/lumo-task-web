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
import { goalPct } from "@/utils/goalKpi";
import { valueTotals, type ValueTotal } from "@/lib/taskValue";
import type { CompletedEntry, GoalConfidence, LocalizedString, ProjectGoal, ProjectStage, Task } from "@/types/task";

export type BriefHealth = "on_track" | "at_risk" | "off_track";
export type BriefReason = "overdue" | "high_risk" | "low_success";

/** Below this estimated success rate a task is flagged as unlikely to succeed. */
export const LOW_SUCCESS_RATE = 50;
/** This many overdue tasks put the whole project off track. */
const OFF_TRACK_OVERDUE = 3;
/** "Coming up" looks this many days ahead, today included. */
const UPCOMING_DAYS = 7;

export interface BriefDone {
  id: string;
  title: LocalizedString;
  /** Local date it was closed (YYYY-MM-DD). */
  date: string;
}

export interface BriefUpdate {
  noteId: string;
  taskId: string;
  title: LocalizedString;
  date: string;
  text: string;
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

export interface BriefUpcoming {
  taskId: string;
  title: LocalizedString;
  due: string;
  assigneeId: string | null;
}

export interface BriefGoal {
  text: string;
  pct: number;
  done: boolean;
  confidence: GoalConfidence | undefined;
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
  updates: BriefUpdate[];
  attention: BriefRisk[];
  upcoming: BriefUpcoming[];
  openValue: ValueTotal[];
  /** Open tasks per stage, in track order (empty when the project has no stages). */
  stages: Array<{ id: string; name: string; count: number }>;
  /** Open tasks in no (known) stage. */
  unstaged: number;
  goals: BriefGoal[];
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

const primaryAssignee = (t: Task): string | null => t.assignee_ids?.[0] ?? null;

export function computeProjectBrief({
  project,
  tasks,
  completed,
  today,
}: {
  project: { goals: ProjectGoal[]; stages?: ProjectStage[] };
  /** The project's tasks in the store (open, and any closed ones still loaded). */
  tasks: Task[];
  /** The project's completion history (all time). */
  completed: CompletedEntry[];
  today: Date;
}): ProjectBrief {
  const { start: weekStart, end: weekEnd } = weekRange(today);
  const todayStr = localDate(today);
  const horizon = localDate(addDays(today, UPCOMING_DAYS));
  const inWeek = (date: string) => date >= weekStart && date <= weekEnd;
  const open = tasks.filter((t) => !t.completed);

  const doneTotal = completed.length;
  const total = doneTotal + open.length;

  const doneThisWeek: BriefDone[] = completed
    .filter((e) => e.completedAt)
    .map((e) => ({ id: e.id, title: e.title, at: e.completedAt as string, date: localDate(new Date(e.completedAt as string)) }))
    .filter((e) => inWeek(e.date))
    .sort((a, b) => b.at.localeCompare(a.at))
    .map(({ id, title, date }) => ({ id, title, date }));

  const updates: BriefUpdate[] = tasks
    .flatMap((t) =>
      (t.progress_log ?? []).map((n) => ({ noteId: n.id, taskId: t.id, title: t.title, date: n.date, text: n.text, created: n.created_at })),
    )
    .filter((u) => inWeek(u.date))
    .sort((a, b) => b.date.localeCompare(a.date) || b.created.localeCompare(a.created))
    .map(({ created: _created, ...u }) => u);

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

  const flagged = new Set(attention.map((r) => r.taskId));
  const upcoming: BriefUpcoming[] = open
    .filter((t) => t.due && t.due >= todayStr && t.due <= horizon && !flagged.has(t.id))
    .map((t) => ({ taskId: t.id, title: t.title, due: t.due as string, assigneeId: primaryAssignee(t) }))
    .sort((a, b) => a.due.localeCompare(b.due));

  const goals: BriefGoal[] = project.goals.map((g) => ({ text: g.text, pct: goalPct(g), done: g.done, confidence: g.confidence }));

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

  return {
    weekStart,
    weekEnd,
    health,
    progressPct: total > 0 ? Math.round((doneTotal / total) * 100) : 0,
    doneTotal,
    openCount: open.length,
    total,
    doneThisWeek,
    updates,
    attention,
    upcoming,
    openValue: valueTotals(open),
    stages,
    unstaged,
    goals,
  };
}
