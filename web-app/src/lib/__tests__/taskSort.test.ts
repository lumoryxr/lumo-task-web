import { describe, it, expect } from "vitest";
import { sortTasks, defaultDir, SORT_KEYS } from "../taskSort";
import type { Task } from "@/types/task";

const task = (id: string, o: Partial<Task> = {}): Task => ({
  id, title: { en: id }, quadrant: "Q2", today: false, week_focus: false, due: null,
  duration: 0, pomos_done: 0, pomos_total: 0, ...o,
});
const ids = (list: Task[]) => list.map((t) => t.id);
const title = (t: Task) => t.title.en;

describe("sortTasks", () => {
  const list = [
    task("b-task", { success_rate: 40, progress: 10, due: "2026-12-05", risk_level: "low" }),
    task("a-task", { success_rate: null, progress: 80, due: null, risk_level: "high" }),
    task("c-task", { success_rate: 90, progress: 0, due: "2026-12-01", risk_level: null }),
    task("d-task", { success_rate: 40, progress: 50, due: "2026-12-03", risk_level: "medium" }),
  ];

  it("manual keeps the given order and never mutates the input", () => {
    const copy = [...list];
    expect(ids(sortTasks(list, { key: "manual", dir: "asc" }, title))).toEqual(["b-task", "a-task", "c-task", "d-task"]);
    expect(list).toEqual(copy);
  });

  it("sorts by name either way, case- and number-aware", () => {
    const named = [task("1", { title: { en: "item 10" } }), task("2", { title: { en: "Item 2" } }), task("3", { title: { en: "apple" } })];
    expect(ids(sortTasks(named, { key: "name", dir: "asc" }, title))).toEqual(["3", "2", "1"]);
    expect(ids(sortTasks(named, { key: "name", dir: "desc" }, title))).toEqual(["1", "2", "3"]);
  });

  it("sorts by success rate; unset rates go last in either direction; ties keep the manual order", () => {
    expect(ids(sortTasks(list, { key: "successRate", dir: "desc" }, title))).toEqual(["c-task", "b-task", "d-task", "a-task"]);
    expect(ids(sortTasks(list, { key: "successRate", dir: "asc" }, title))).toEqual(["b-task", "d-task", "c-task", "a-task"]);
  });

  it("sorts by completion (progress, unset = 0)", () => {
    expect(ids(sortTasks(list, { key: "progress", dir: "desc" }, title))).toEqual(["a-task", "d-task", "b-task", "c-task"]);
    expect(ids(sortTasks(list, { key: "progress", dir: "asc" }, title))).toEqual(["c-task", "b-task", "d-task", "a-task"]);
  });

  it("sorts by due date, undated last", () => {
    expect(ids(sortTasks(list, { key: "due", dir: "asc" }, title))).toEqual(["c-task", "d-task", "b-task", "a-task"]);
    expect(ids(sortTasks(list, { key: "due", dir: "desc" }, title))).toEqual(["b-task", "d-task", "c-task", "a-task"]);
  });

  it("sorts by risk level (high > medium > low), unassessed last", () => {
    expect(ids(sortTasks(list, { key: "risk", dir: "desc" }, title))).toEqual(["a-task", "d-task", "b-task", "c-task"]);
    expect(ids(sortTasks(list, { key: "risk", dir: "asc" }, title))).toEqual(["b-task", "d-task", "a-task", "c-task"]);
  });

  it("has a natural default direction per key", () => {
    expect(SORT_KEYS).toEqual(["manual", "name", "successRate", "progress", "due", "risk", "value"]);
    expect(defaultDir("value")).toBe("desc");
    expect(defaultDir("name")).toBe("asc");
    expect(defaultDir("due")).toBe("asc");
    expect(defaultDir("successRate")).toBe("desc");
    expect(defaultDir("progress")).toBe("desc");
    expect(defaultDir("risk")).toBe("desc");
  });

  it("sorts by value, highest first; tasks without a value go last", () => {
    const valued = [
      task("a", { value_amount: 500, value_currency: "USD" }),
      task("b", { value_amount: null }),
      task("c", { value_amount: 90000, value_currency: "CNY" }),
      task("d", { value_amount: 0, value_currency: "USD" }),
    ];
    expect(ids(sortTasks(valued, { key: "value", dir: "desc" }, title))).toEqual(["c", "a", "d", "b"]);
    expect(ids(sortTasks(valued, { key: "value", dir: "asc" }, title))).toEqual(["d", "a", "c", "b"]);
  });
});

