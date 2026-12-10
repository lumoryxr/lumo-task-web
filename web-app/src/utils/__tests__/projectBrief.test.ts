import { describe, it, expect } from "vitest";
import { computeProjectBrief, weekRange } from "../projectBrief";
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

  it("collects this week's progress notes across the project's tasks, newest first", () => {
    const a = task({ progress_log: [note("n1", "2026-12-08", "API draft done"), note("n0", "2026-12-04", "old")] });
    const b2 = task({ completed: true, progress_log: [note("n2", "2026-12-10", "Shipped to beta")] });
    const b = computeProjectBrief({ project: project(), tasks: [a, b2], completed: [], today: TODAY });
    expect(b.updates.map((u) => [u.taskId, u.date, u.text])).toEqual([
      [b2.id, "2026-12-10", "Shipped to beta"],
      [a.id, "2026-12-08", "API draft done"],
    ]);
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

  it("coming up = open tasks due in the next 7 days that are not already flagged, soonest first", () => {
    const today = task({ due: "2026-12-10" });
    const sun = task({ due: "2026-12-13" });
    const in7 = task({ due: "2026-12-17" });
    const in8 = task({ due: "2026-12-18" });
    const risky = task({ due: "2026-12-11", risk_level: "high" });
    const b = computeProjectBrief({ project: project(), tasks: [in8, sun, risky, in7, today], completed: [], today: TODAY });
    expect(b.upcoming.map((x) => x.taskId)).toEqual([today.id, sun.id, in7.id]);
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
      { text: "MAU", pct: 25, done: false, confidence: "on_track" },
      { text: "Launch", pct: 100, done: true, confidence: undefined },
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
    expect(b).toMatchObject({ progressPct: 0, total: 0, health: "on_track", updates: [], attention: [], upcoming: [], doneThisWeek: [] });
  });
});
