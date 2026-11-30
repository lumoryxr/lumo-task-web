import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import type { CompletedEntry, Task } from "@/types/task";
import type { TaskHistoryView } from "@/components/TaskDetailModal";

vi.mock("@/i18n/useT", () => ({ useT: () => (k: string) => k }));
const fetchTask = vi.fn();
vi.mock("@/store/useHistoryStore", () => ({
  useHistoryStore: (sel: (s: unknown) => unknown) => sel({ fetchTask }),
}));
// The real task view is tested on its own; here we only check what it is given.
const seen: Array<{ task: Task; history?: TaskHistoryView }> = [];
vi.mock("@/components/TaskDetailModal", () => ({
  TaskDetailModal: (props: { task: Task; history?: TaskHistoryView; onClose: () => void }) => {
    seen.push({ task: props.task, history: props.history });
    return (
      <div role="dialog" aria-label={props.task.title.en}>
        <span data-testid="notice">{props.history?.notice ?? ""}</span>
        <button onClick={props.onClose}>close</button>
      </div>
    );
  },
}));

import { HistoryTaskDetail } from "../HistoryTaskDetail";

const ENTRY: CompletedEntry = {
  id: "e1",
  taskId: "t1",
  title: { en: "Ship the report" },
  duration: 45,
  quadrant: "Q1",
  completedAt: "2026-11-28T14:20:00.000Z",
  projectId: "p1",
  tags: ["writing"],
  subtasks: [{ id: "s1", title: "Outline", completed: true }],
};
const TASK: Task = {
  id: "t1", title: { en: "Ship the report (final)" }, quadrant: "Q1", today: false, week_focus: false, due: "2026-11-29",
  duration: 60, pomos_done: 1, pomos_total: 2, completed: true, success_rate: 80, risk_level: "low",
};
const last = () => seen[seen.length - 1];

beforeEach(() => {
  vi.clearAllMocks();
  seen.length = 0;
});

describe("HistoryTaskDetail", () => {
  it("opens the read-only task view at once from what was recorded, while the task loads", () => {
    fetchTask.mockReturnValue(new Promise(() => {}));
    render(<HistoryTaskDetail entry={ENTRY} onClose={vi.fn()} />);
    expect(fetchTask).toHaveBeenCalledWith("t1");
    const { task, history } = last();
    expect(task).toMatchObject({
      id: "t1", title: { en: "Ship the report" }, quadrant: "Q1", completed: true,
      project_id: "p1", tags: ["writing"], subtasks: ENTRY.subtasks,
    });
    expect(history).toMatchObject({ completedAt: ENTRY.completedAt, spent: 45, notice: "history.detail.loading" });
  });

  it("then shows the full task, the same way a task is normally viewed", async () => {
    fetchTask.mockResolvedValue(TASK);
    render(<HistoryTaskDetail entry={ENTRY} onClose={vi.fn()} />);
    await waitFor(() => expect(screen.getByRole("dialog", { name: "Ship the report (final)" })).toBeInTheDocument());
    expect(last().task).toMatchObject({ ...TASK, subtasks: ENTRY.subtasks });
    expect(last().history?.notice).toBeUndefined();
  });

  it("keeps the steps as they were at completion; an entry without a snapshot shows the task's own", async () => {
    const later = { ...TASK, subtasks: [{ id: "s9", title: "Added after reopening", completed: false }] };
    fetchTask.mockResolvedValue(later);
    const { unmount } = render(<HistoryTaskDetail entry={ENTRY} onClose={vi.fn()} />);
    await waitFor(() => expect(last().task.title).toEqual(TASK.title));
    expect(last().task.subtasks).toEqual(ENTRY.subtasks);
    unmount();
    render(<HistoryTaskDetail entry={{ ...ENTRY, subtasks: undefined }} onClose={vi.fn()} />);
    await waitFor(() => expect(last().task.subtasks).toEqual(later.subtasks));
  });

  it("falls back to the recorded details, and says so, when the task is gone", async () => {
    fetchTask.mockResolvedValue(null);
    render(<HistoryTaskDetail entry={ENTRY} onClose={vi.fn()} />);
    await waitFor(() => expect(screen.getByTestId("notice").textContent).toBe("history.detail.gone"));
    expect(last().task.title).toEqual({ en: "Ship the report" });
  });

  it("does not try to load anything for an entry with no task", () => {
    render(<HistoryTaskDetail entry={{ ...ENTRY, taskId: undefined }} onClose={vi.fn()} />);
    expect(fetchTask).not.toHaveBeenCalled();
    expect(last().task.id).toBe("e1");
    expect(last().history?.notice).toBeUndefined();
  });

  it("passes Reopen through only when the list offers it", () => {
    fetchTask.mockReturnValue(new Promise(() => {}));
    const onReopen = vi.fn();
    const { unmount } = render(<HistoryTaskDetail entry={ENTRY} onClose={vi.fn()} onReopen={onReopen} />);
    expect(last().history?.onReopen).toBe(onReopen);
    unmount();
    render(<HistoryTaskDetail entry={ENTRY} onClose={vi.fn()} />);
    expect(last().history?.onReopen).toBeUndefined();
  });
});
