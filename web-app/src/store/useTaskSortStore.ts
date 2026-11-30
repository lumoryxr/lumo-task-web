import { create } from "zustand";
import { persist } from "zustand/middleware";
import { MANUAL_SORT, SORT_KEYS, defaultDir, type SortDir, type TaskSort, type TaskSortKey } from "@/lib/taskSort";

/**
 * How each project group orders its tasks (a view preference, so it lives in
 * this browser, not on the server). Keyed by project + group; a group with no
 * entry is in manual order, so the common case stores nothing.
 */

/** The storage key for one group of one project (null = Ungrouped / the plain list). */
export function sortScope(projectId: string, sectionId: string | null): string {
  return `${projectId}:${sectionId ?? "__ungrouped"}`;
}

/** Most groups whose sort is remembered; the oldest choices are dropped beyond this. */
const MAX_SORTS = 200;

interface TaskSortState {
  sorts: Record<string, TaskSort>;
  get: (scope: string) => TaskSort;
  setKey: (scope: string, key: TaskSortKey) => void;
  setDir: (scope: string, dir: SortDir) => void;
}

const isValid = (s: unknown): s is TaskSort =>
  !!s &&
  typeof s === "object" &&
  (SORT_KEYS as readonly string[]).includes((s as TaskSort).key) &&
  ((s as TaskSort).dir === "asc" || (s as TaskSort).dir === "desc");

/** The sort stored for `scope`, or manual order when there is none (or it is unreadable). */
export function readSort(sorts: Record<string, TaskSort>, scope: string): TaskSort {
  const s = sorts[scope];
  return isValid(s) ? s : MANUAL_SORT;
}

function withSort(sorts: Record<string, TaskSort>, scope: string, next: TaskSort): Record<string, TaskSort> {
  const { [scope]: _old, ...rest } = sorts;
  if (next.key === "manual") return rest;
  // Re-inserting puts it last, so the oldest choices are the first keys.
  const all = { ...rest, [scope]: next };
  const keys = Object.keys(all);
  for (const k of keys.slice(0, Math.max(0, keys.length - MAX_SORTS))) delete all[k];
  return all;
}

export const useTaskSortStore = create<TaskSortState>()(
  persist(
    (set, get) => ({
      sorts: {},
      get: (scope) => readSort(get().sorts, scope),
      setKey: (scope, key) => set((s) => ({ sorts: withSort(s.sorts, scope, { key, dir: defaultDir(key) }) })),
      setDir: (scope, dir) =>
        set((s) => {
          const current = s.sorts[scope];
          if (!isValid(current)) return s;
          return { sorts: withSort(s.sorts, scope, { ...current, dir }) };
        }),
    }),
    {
      name: "lumo.taskSort.v1",
      partialize: (s) => ({ sorts: s.sorts }),
    },
  ),
);
