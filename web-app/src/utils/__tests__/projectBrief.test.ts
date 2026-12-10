import { describe, it, expect } from "vitest";
import { closedThisWeekTaskIds, computeProjectBrief, weekRange } from "../projectBrief";
import type { CompletedEntry, Task } from "@/types/task";

// Thursday 10 Dec 2026, 09:00 local → the week is Mon 7 – Sun 13 Dec.
const TODAY = new Date(2026, 11, 10, 9, 0, 0);

let seq = 0;
function task(over: Partial<Task> = {}): Task {
  seq += 1;
  return {
    id: `t${seq}`,
    title: { en: `Task ${seq}`, zh: `任务 ${seq}` },
    quadrant: "Q2",
    today: false,
    week_focus: false,
    due: null,
    duration: 30,
    pomos_done: 0,
    pomos_total: 1,
    project_id: "p",
    ...over,
  } as Task;
}
const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).toISOString();
function done(id: string, completedAt: string): CompletedEntry {
  return { id, title: { en: id, zh: id }, duration: 0, completedAt, projectId: "p" };
}
const note = (id: string, date: string, text: string, created = `${date}T10:00:00Z`) => ({ id, date, text, created_at: created });
const project = (over: Record<string, unknown> = {}) => ({ goals: [], stages: [], ...over });

describe("weekRange", () => {
  it("is Monday to Sunday around the day, in local dates", () => {
    expect(weekRange(TODAY)).toEqual({ start: "2026-12-07", end: "2026-12-13" });
    // A Sunday belongs to the week that started the Monday before.
    expect(weekRange(new Date(2026, 11, 13, 23))).toEqual({ start: "2026-12-07", end: "2026-12-13" });
    expect(weekRange(new Date(2026, 11, 14, 0, 30))).toEqual({ start: "2026-12-14", end: "2026-12-20" });
  });
});

describe("closedThisWeekTaskIds", () => {
  it("is the task ids closed this week (entries without one are skipped)", () => {
    const ids = closedThisWeekTaskIds(
      [
        { ...done("a", at(2026, 12, 8)), taskId: "T1" },
        { ...done("b", at(2026, 12, 1)), taskId: "T0" },
        done("c", at(2026, 12, 9)),
      ],
      TODAY,
    );
    expect(ids).toEqual(["T1"]);
  });
});

describe("computeProjectBrief", () => {
  it("overall progress counts every closed task against closed + open", () => {
    const b = computeProjectBrief({
      project: project(),
      tasks: [task(), task(), task({ completed: true })],
      completed: [done("a", at(2026, 11, 2)), done("b", at(2026, 12, 8))],
      today: TODAY,
    });
    expect(b).toMatchObject({ doneTotal: 2, openCount: 2, total: 4, progressPct: 50 });
  });

  it("lists only this week's closed tasks, newest first", () => {
    const b = computeProjectBrief({
      project: project(),
      tasks: [],
      completed: [
        done("last-week", at(2026, 12, 6, 22)),
        done("mon", at(2026, 12, 7, 8)),
        done("wed", at(2026, 12, 9)),
      ],
      today: TODAY,
    });
    expect(b.doneThisWeek.map((d) => d.id)).toEqual(["wed", "mon"]);
    expect(b.doneThisWeek[0].date).toBe("2026-12-09");
  });

  it("flags open tasks that are overdue, high risk or unlikely to succeed — most urgent first", () => {
    const overdue = task({ due: "2026-12-07" });
    const veryOverdue = task({ due: "2026-12-01", risk_level: "medium" });
    const highRisk = task({ risk_level: "high", success_rate: 80 });
    const unlikely = task({ success_rate: 40 });
    const fine = task({ due: "2026-12-10", risk_level: "low", success_rate: 90 });
    const closed = task({ due: "2026-12-01", completed: true });
    const b = computeProjectBrief({
      project: project(),
      tasks: [unlikely, overdue, highRisk, fine, veryOverdue, closed],
      completed: [],
      today: TODAY,
    });
    expect(b.attention.map((x) => x.taskId)).toEqual([veryOverdue.id, overdue.id, highRisk.id, unlikely.id]);
    expect(b.attention[0]).toMatchObject({ overdueDays: 9, reasons: ["overdue"] });
    expect(b.attention[1]).toMatchObject({ overdueDays: 3 });
    expect(b.attention[2].reasons).toEqual(["high_risk"]);
    expect(b.attention[3]).toMatchObject({ reasons: ["low_success"], successRate: 40 });
  });

  it("health: on track with nothing flagged", () => {
    const b = computeProjectBrief({ project: project(), tasks: [task()], completed: [], today: TODAY });
    expect(b.health).toBe("on_track");
  });

  it("health: needs attention when anything is flagged or a goal is at risk", () => {
    expect(computeProjectBrief({ project: project(), tasks: [task({ risk_level: "high" })], completed: [], today: TODAY }).health).toBe("at_risk");
    expect(
      computeProjectBrief({ project: project({ goals: [{ text: "G", done: false, confidence: "at_risk" }] }), tasks: [], completed: [], today: TODAY }).health,
    ).toBe("at_risk");
  });

  it("health: off track when a high-risk task is overdue, 3+ tasks are overdue, or a goal is off track", () => {
    const off = (tasks: Task[], goals: unknown[] = []) =>
      computeProjectBrief({ project: project({ goals }), tasks, completed: [], today: TODAY }).health;
    expect(off([task({ due: "2026-12-09", risk_level: "high" })])).toBe("off_track");
    expect(off([task({ due: "2026-12-09" }), task({ due: "2026-12-08" }), task({ due: "2026-12-01" })])).toBe("off_track");
    expect(off([], [{ text: "G", done: false, confidence: "off_track" }])).toBe("off_track");
  });

  it("counts open tasks per stage in track order, plus the ones with no stage", () => {
    const stages = [{ id: "s1", name: "Plan" }, { id: "s2", name: "Build" }];
    const b = computeProjectBrief({
      project: project({ stages }),
      tasks: [task({ stage_id: "s2" }), task({ stage_id: "s2" }), task({ stage_id: "gone" }), task(), task({ stage_id: "s1", completed: true })],
      completed: [],
      today: TODAY,
    });
    expect(b.stages).toEqual([{ id: "s1", name: "Plan", count: 0 }, { id: "s2", name: "Build", count: 2 }]);
    expect(b.unstaged).toBe(2);
  });

  it("goals carry their progress and check-in", () => {
    const b = computeProjectBrief({
      project: project({ goals: [{ text: "MAU", done: false, target: 100, current: 25, confidence: "on_track" }, { text: "Launch", done: true }] }),
      tasks: [],
      completed: [],
      today: TODAY,
    });
    expect(b.goals).toEqual([
      { text: "MAU", pct: 25, done: false, confidence: "on_track", kpi: true, current: 25, target: 100, start: undefined, unit: undefined },
      { text: "Launch", pct: 100, done: true, confidence: undefined, kpi: false, current: undefined, target: undefined, start: undefined, unit: undefined },
    ]);
  });

  it("totals the value of open work per currency", () => {
    const b = computeProjectBrief({
      project: project(),
      tasks: [task({ value_amount: 1000, value_currency: "USD" }), task({ value_amount: 500, value_currency: "USD" }), task({ value_amount: 9, value_currency: "USD", completed: true })],
      completed: [],
      today: TODAY,
    });
    expect(b.openValue).toEqual([{ currency: "USD", amount: 1500, count: 2 }]);
  });

  it("an empty project is 0% and on track", () => {
    const b = computeProjectBrief({ project: project(), tasks: [], completed: [], today: TODAY });
    expect(b).toMatchObject({ progressPct: 0, total: 0, health: "on_track", attention: [], doneThisWeek: [], groups: [], people: [], nextCount: 0 });
  });

  it("counts what closed on each day of the week, Monday to Sunday", () => {
    const b = computeProjectBrief({
      project: project(),
      tasks: [],
      completed: [done("a", at(2026, 12, 7, 9)), done("b", at(2026, 12, 7, 15)), done("c", at(2026, 12, 9)), done("old", at(2026, 12, 1))],
      today: TODAY,
    });
    expect(b.daily).toEqual([
      { date: "2026-12-07", count: 2 },
      { date: "2026-12-08", count: 0 },
      { date: "2026-12-09", count: 1 },
      { date: "2026-12-10", count: 0 },
      { date: "2026-12-11", count: 0 },
      { date: "2026-12-12", count: 0 },
      { date: "2026-12-13", count: 0 },
    ]);
  });

  describe("open tasks by group", () => {
    const sections = [{ id: "g1", name: "Design" }, { id: "g2", name: "Build" }, { id: "g3", name: "Empty" }];
    const stages = [{ id: "s1", name: "Plan" }];

    it("follows the project's group order, ungrouped last, and skips empty groups", () => {
      const b = computeProjectBrief({
        project: project({ sections, stages }),
        tasks: [task({ section_id: "g2" }), task(), task({ section_id: "g1" }), task({ section_id: "gone" }), task({ section_id: "g1", completed: true })],
        completed: [],
        today: TODAY,
      });
      expect(b.groups.map((g) => [g.id, g.name, g.tasks.length])).toEqual([
        ["g1", "Design", 1],
        ["g2", "Build", 1],
        [null, null, 2],
      ]);
    });

    it("puts overdue work first, then by due date (no date last)", () => {
      const later = task({ due: "2026-12-20" });
      const none = task();
      const soon = task({ due: "2026-12-11" });
      const late = task({ due: "2026-12-08" });
      const b = computeProjectBrief({ project: project(), tasks: [later, none, soon, late], completed: [], today: TODAY });
      expect(b.groups[0].tasks.map((r) => r.taskId)).toEqual([late.id, soon.id, later.id, none.id]);
    });

    it("carries each task's key facts and its latest progress note", () => {
      const t1 = task({
        section_id: "g1",
        stage_id: "s1",
        assignee_ids: ["u1", "u2"],
        due: "2026-12-08",
        progress: 60,
        risk_level: "high",
        success_rate: 70,
        value_amount: 120000,
        value_currency: "CNY",
        subtasks: [
          { id: "a", title: "A", completed: true },
          { id: "b", title: "B", completed: false },
          { id: "c", title: "C", completed: true },
        ],
        progress_log: [
          note("n1", "2026-12-09", "Older", "2026-12-09T08:00:00Z"),
          note("n2", "2026-12-09", "Newest", "2026-12-09T18:00:00Z"),
          note("n0", "2026-11-30", "Last month"),
        ],
      });
      const b = computeProjectBrief({ project: project({ sections, stages }), tasks: [t1], completed: [], today: TODAY });
      expect(b.groups[0].tasks[0]).toEqual({
        taskId: t1.id,
        title: t1.title,
        assigneeIds: ["u1", "u2"],
        stage: "Plan",
        stageIndex: 0,
        due: "2026-12-08",
        overdueDays: 2,
        progress: 60,
        riskLevel: "high",
        successRate: 70,
        value: { amount: 120000, currency: "CNY" },
        subtasksDone: 2,
        subtasksTotal: 3,
        latestNote: { text: "Newest", date: "2026-12-09" },
      });
    });

    it("a task with no notes, value or stage reads as empty, not zero", () => {
      const b = computeProjectBrief({ project: project(), tasks: [task()], completed: [], today: TODAY });
      expect(b.groups[0].tasks[0]).toMatchObject({
        stage: null, stageIndex: null, due: null, overdueDays: 0, progress: 0, riskLevel: null, successRate: null,
        value: null, subtasksDone: 0, subtasksTotal: 0, latestNote: null, assigneeIds: [],
      });
    });
  });

  describe("this week's closed tasks with their subtasks", () => {
    const entry = (id: string, taskId: string, completedAt: string, extra: Partial<CompletedEntry> = {}) => ({
      ...done(id, completedAt), taskId, ...extra,
    });

    it("takes subtasks and owner from the fetched task, else from the history entry", () => {
      const fetched = task({
        id: "T1",
        completed: true,
        assignee_ids: ["u1"],
        subtasks: [{ id: "s1", title: "Spec", completed: true }, { id: "s2", title: "Review", completed: false }],
      });
      const b = computeProjectBrief({
        project: project(),
        tasks: [],
        completed: [
          entry("e1", "T1", at(2026, 12, 9)),
          entry("e2", "T2", at(2026, 12, 8), { subtasks: [{ id: "x", title: "Snapshot", completed: true }] }),
        ],
        completedTasks: [fetched],
        today: TODAY,
      });
      expect(b.doneThisWeek).toEqual([
        { id: "e1", taskId: "T1", title: { en: "e1", zh: "e1" }, date: "2026-12-09", assigneeId: "u1", subtasks: fetched.subtasks },
        { id: "e2", taskId: "T2", title: { en: "e2", zh: "e2" }, date: "2026-12-08", assigneeId: null, subtasks: [{ id: "x", title: "Snapshot", completed: true }] },
      ]);
    });
  });

  describe("people", () => {
    it("per person: tasks closed this week, subtasks done in them, open tasks and what is planned next", () => {
      const closed = task({
        id: "C1",
        completed: true,
        assignee_ids: ["ann"],
        subtasks: [
          { id: "a", title: "a", completed: true },
          { id: "b", title: "b", completed: true, assignee_id: "bob" },
          { id: "c", title: "c", completed: false, assignee_id: "bob" },
        ],
      });
      const b = computeProjectBrief({
        project: project(),
        tasks: [
          task({ assignee_ids: ["ann"], due: "2026-12-12" }), // next (due in the week ahead)
          task({ assignee_ids: ["ann", "bob"], scheduled_start: "2026-12-15T09:00" }), // next for both (scheduled)
          task({ assignee_ids: ["bob"], due: "2026-12-30" }), // open, not next
          task({ due: "2026-12-11" }), // unassigned, next
          task({ assignee_ids: ["bob"], due: "2026-12-01" }), // overdue: open, not "next"
        ],
        completed: [{ ...done("e1", at(2026, 12, 9)), taskId: "C1" }, { ...done("e0", at(2026, 11, 20)), taskId: "C0" }],
        completedTasks: [closed],
        today: TODAY,
      });
      expect(b.people).toEqual([
        { id: "ann", done: 1, subtasksDone: 1, open: 2, next: 2 },
        { id: "bob", done: 0, subtasksDone: 1, open: 3, next: 1 },
        { id: null, done: 0, subtasksDone: 0, open: 1, next: 1 },
      ]);
      expect(b.nextCount).toBe(3);
    });
  });
});
