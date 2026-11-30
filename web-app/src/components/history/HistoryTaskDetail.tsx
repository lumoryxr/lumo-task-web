import { useEffect, useState } from "react";
import { TaskDetailModal } from "@/components/TaskDetailModal";
import { useT } from "@/i18n/useT";
import { useHistoryStore } from "@/store/useHistoryStore";
import type { CompletedEntry, Task } from "@/types/task";

/** A task rebuilt from what a history entry recorded — used until (or unless) the real task loads. */
function taskFromEntry(entry: CompletedEntry): Task {
  return {
    id: entry.taskId ?? entry.id,
    title: entry.title,
    quadrant: entry.quadrant ?? "unclassified",
    today: false,
    week_focus: false,
    due: null,
    duration: 0,
    pomos_done: 0,
    pomos_total: 0,
    completed: true,
    project_id: entry.projectId ?? null,
    tags: entry.tags ?? [],
    subtasks: entry.subtasks ?? [],
  };
}

/**
 * Clicking a completed task in any history list (the Today timeline, the
 * History drawer, the evening review) opens it in the normal task view —
 * the same `TaskDetailModal` — read-only. The view shows at once from what
 * the entry recorded, then fills in from the task itself. To change anything
 * the task must be reopened first.
 */
export function HistoryTaskDetail({
  entry,
  onClose,
  onReopen,
}: {
  entry: CompletedEntry;
  onClose: () => void;
  /** Offered only where the list allows reopening. */
  onReopen?: () => Promise<void>;
}) {
  const t = useT();
  const fetchTask = useHistoryStore((s) => s.fetchTask);
  // undefined = loading, null = gone (or nothing to load), Task = loaded.
  const [task, setTask] = useState<Task | null | undefined>(entry.taskId ? undefined : null);

  useEffect(() => {
    if (!entry.taskId) return;
    let alive = true;
    void fetchTask(entry.taskId).then((found) => {
      if (alive) setTask(found);
    });
    return () => {
      alive = false;
    };
  }, [entry.taskId, fetchTask]);

  const notice = !entry.taskId
    ? undefined
    : task === undefined
      ? t("history.detail.loading")
      : task === null
        ? t("history.detail.gone")
        : undefined;

  // The steps as they were when this entry was closed win over the task's
  // current ones (it may have been reopened and changed since).
  const shown = task ? (entry.subtasks ? { ...task, subtasks: entry.subtasks } : task) : taskFromEntry(entry);

  return (
    <TaskDetailModal
      task={shown}
      onClose={onClose}
      history={{ completedAt: entry.completedAt, spent: entry.duration, onReopen, notice }}
    />
  );
}
