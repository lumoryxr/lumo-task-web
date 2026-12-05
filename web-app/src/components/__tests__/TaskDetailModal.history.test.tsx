import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { TaskDetailModal } from "../TaskDetailModal";
import { STRINGS } from "@/i18n/strings";
import type { Task } from "@/types/task";

const en = STRINGS.en;
const mockUpdate = vi.fn();
const mockComplete = vi.fn();
const mockToggleSubtask = vi.fn();

vi.mock("@/store/useTasksStore", () => ({
  useTasksStore: (sel: any) =>
    sel({
      tasks: [],
      update: mockUpdate,
      complete: mockComplete,
      addSubtask: vi.fn(),
      toggleSubtask: mockToggleSubtask,
      deleteSubtask: vi.fn(),
      breakdownSubtasks: vi.fn(),
      setSubtaskAssignee: vi.fn(),
    }),
}));
vi.mock("@/store/useProjectsStore", () => ({
  useProjectsStore: (sel: any) =>
    sel({ projects: [{ id: "pr1", name: "Launch", stages: [{ id: "st1", name: "Plan" }, { id: "st2", name: "Ship" }] }] }),
}));
const PEOPLE = [{ id: "p_ann", name: "Ann Lee", initials: "AL", color: "var(--accent-primary)" }];
vi.mock("@/store/usePeopleStore", () => ({
  usePeopleStore: (sel: any) => sel({ people: PEOPLE, byId: (id: string) => PEOPLE.find((p) => p.id === id) }),
}));
vi.mock("@/store/useAppStore", () => {
  const useAppStore: any = (sel: any) => sel({ locale: "en" });
  useAppStore.getState = () => ({ locale: "en" });
  return { useAppStore };
});

const DONE: Task = {
  id: "t1",
  title: { en: "Ship v2" },
  quadrant: "Q1",
  today: false,
  week_focus: false,
  due: "2026-11-20",
  duration: 45,
  pomos_done: 1,
  pomos_total: 2,
  completed: true,
  progress: 100,
  project_id: "pr1",
  stage_id: "st2",
  success_rate: 75,
  risk_level: "medium",
  subtasks: [
    { id: "s1", title: "Build", completed: true, assignee_id: "p_ann" },
    { id: "s2", title: "Announce", completed: false },
  ],
  progress_log: [
    { id: "n1", date: "2026-11-18", text: "Build is green", created_at: "2026-11-18T10:00:00Z" },
    { id: "n2", date: "2026-11-19", text: "Released to beta", created_at: "2026-11-19T10:00:00Z" },
  ],
};

function setup(history: Parameters<typeof TaskDetailModal>[0]["history"] = { completedAt: "2026-11-20T09:30:00Z", spent: 50 }) {
  const onClose = vi.fn();
  render(
    <MemoryRouter>
      <TaskDetailModal task={DONE} onClose={onClose} history={history} />
    </MemoryRouter>,
  );
  return { onClose, dialog: screen.getByRole("dialog") };
}

describe("TaskDetailModal — viewing a task from history (read-only)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("is the same task view: title, quadrant, assessment, progress, steps and updates", () => {
    const { dialog } = setup();
    expect(within(dialog).getByRole("heading", { name: "Ship v2" })).toBeInTheDocument();
    expect(within(dialog).getByTestId("meta-success-rate")).toHaveTextContent("75%");
    expect(within(dialog).getByTestId("meta-risk")).toHaveTextContent(en["task.risk.medium"]);
    expect(within(dialog).getByRole("region", { name: en["progress.card"] })).toBeInTheDocument();
    expect(within(dialog).getByText("Build")).toBeInTheDocument();
    expect(within(dialog).getByText("Announce")).toBeInTheDocument();
    const updates = within(dialog).getByRole("list", { name: en["progressLog.title"] });
    expect(within(updates).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      expect.stringContaining("Released to beta"),
      expect.stringContaining("Build is green"),
    ]);
  });

  it("can unfold every detail of the completed task", () => {
    const { dialog } = setup();
    fireEvent.click(within(dialog).getByRole("button", { name: new RegExp(en["detail.all.title"]) }));
    const all = within(dialog).getByRole("region", { name: en["detail.all.title"] });
    expect(all).toHaveTextContent(en["detail.all.status.done"]);
    expect(all).toHaveTextContent("75%");
  });

  it("says it is completed and read-only, with when and how long", () => {
    const { dialog } = setup();
    const banner = within(dialog).getByRole("status");
    expect(banner).toHaveTextContent(en["history.readonly"]);
    expect(banner).toHaveTextContent(/Completed/);
    expect(within(dialog).getByText(en["history.detail.spent"])).toBeInTheDocument();
  });

  it("offers nothing that changes the task: no edit, complete, focus, progress, stage or step controls", () => {
    const { dialog } = setup();
    for (const name of [en["detail.edit"], en["detail.complete"], en["detail.start"], en["progress.adjust"], en["detail.ai.breakdown"]]) {
      expect(within(dialog).queryByRole("button", { name })).toBeNull();
    }
    expect(within(dialog).queryByPlaceholderText(en["detail.subtask.add"])).toBeNull();
    expect(within(dialog).queryByRole("button", { name: /Plan|Ship/ })).toBeNull();
    // Steps show their state but are not toggles.
    expect(within(dialog).getByText("Build").closest("li")).toHaveAttribute("data-done", "true");
    expect(within(dialog).queryByRole("button", { name: en["detail.subtask.delete"] })).toBeNull();
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it("reopening is the way to edit: Reopen runs, then the view closes", async () => {
    const onReopen = vi.fn().mockResolvedValue(undefined);
    const { onClose, dialog } = setup({ completedAt: "2026-11-20T09:30:00Z", spent: 50, onReopen });
    fireEvent.click(within(dialog).getByRole("button", { name: new RegExp(en["today.reopen"]) }));
    await waitFor(() => expect(onReopen).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("has no Reopen where the list does not allow it, and Done closes", () => {
    const { onClose, dialog } = setup();
    expect(within(dialog).queryByRole("button", { name: new RegExp(en["today.reopen"]) })).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: en["history.detail.done"] }));
    expect(onClose).toHaveBeenCalled();
  });

  it("shows a notice when one is given (loading / original task gone)", () => {
    const { dialog } = setup({ completedAt: "2026-11-20T09:30:00Z", spent: 0, notice: "Loading…" });
    expect(within(dialog).getByText("Loading…")).toBeInTheDocument();
  });
});
