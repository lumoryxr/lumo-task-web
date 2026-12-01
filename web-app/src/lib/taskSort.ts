import { RISK_LEVELS, type Task } from "@/types/task";

/** Ways to order the tasks inside one project group. `manual` = as listed. */
export const SORT_KEYS = ["manual", "name", "successRate", "progress", "due", "risk", "value"] as const;
export type TaskSortKey = (typeof SORT_KEYS)[number];
export type SortDir = "asc" | "desc";
export interface TaskSort {
  key: TaskSortKey;
  dir: SortDir;
}

export const MANUAL_SORT: TaskSort = { key: "manual", dir: "asc" };

/** The direction a key starts in: names and dates A→Z / soonest first, scores highest first. */
export function defaultDir(key: TaskSortKey): SortDir {
  return key === "name" || key === "due" || key === "manual" ? "asc" : "desc";
}

/** A task's sort value for `key`, or null when it has none (those always sort last). */
function valueOf(task: Task, key: Exclude<TaskSortKey, "manual" | "name">): number | string | null {
  switch (key) {
    case "successRate":
      return typeof task.success_rate === "number" ? task.success_rate : null;
    case "progress":
      return task.progress ?? 0;
    case "due":
      return task.due && /^\d{4}-\d{2}-\d{2}$/.test(task.due) ? task.due : null;
    case "risk":
      return task.risk_level ? RISK_LEVELS.indexOf(task.risk_level) : null;
    case "value":
      // Amounts compare as entered; one group rarely mixes currencies.
      return typeof task.value_amount === "number" ? task.value_amount : null;
  }
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/**
 * A sorted copy of `tasks`. Tasks without a value for the key (no success
 * rate, no due date, no risk level) go last whichever the direction, and ties
 * keep their listed order, so switching back to Manual never reshuffles.
 */
export function sortTasks(tasks: readonly Task[], sort: TaskSort, titleOf: (task: Task) => string): Task[] {
  if (sort.key === "manual") return [...tasks];
  const sign = sort.dir === "asc" ? 1 : -1;
  const indexed = tasks.map((task, index) => ({ task, index }));

  if (sort.key === "name") {
    indexed.sort((a, b) => sign * collator.compare(titleOf(a.task), titleOf(b.task)) || a.index - b.index);
    return indexed.map((x) => x.task);
  }

  const key = sort.key;
  indexed.sort((a, b) => {
    const va = valueOf(a.task, key);
    const vb = valueOf(b.task, key);
    if (va === null || vb === null) {
      if (va === vb) return a.index - b.index;
      return va === null ? 1 : -1;
    }
    const cmp = va < vb ? -1 : va > vb ? 1 : 0;
    return sign * cmp || a.index - b.index;
  });
  return indexed.map((x) => x.task);
}
