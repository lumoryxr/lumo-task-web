import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import type { CompletedEntry, Task } from "@/types/task";

vi.mock("@/i18n/useT", () => ({
  useT: () => (k: string) => k,
  useLocaleString: () => (s: { en?: string } | string | undefined) => (typeof s === "string" ? s : s?.en ?? ""),
}));
vi.mock("@/store/useAppStore", () => ({ useAppStore: (sel: (s: { locale: string }) => unknown) => sel({ locale: "en" }) }));
vi.mock("@/store/useProjectsStore", () => ({
  useProjectsStore: (sel: (s: unknown) => unknown) => sel({ projects: [{ id: "p1", name: "Launch" }] }),
}));
const PEOPLE = [{ id: "u1", name: "Alice Chen", initials: "AC", color: "#5bc8d4" }];
vi.mock("@/store/usePeopleStore", () => ({
  usePeopleStore: (sel: (s: unknown) => unknown) => sel({ people: PEOPLE, byId: (id: string) => PEOPLE.find((p) => p.id === id) }),
}));
const fetchTask = vi.fn();
vi.mock("@/store/useHistoryStore", () => ({
  useHistoryStore: (sel: (s: unknown) => unknown) => sel({ fetchTask }),
}));

import { CompletedEntryDetail } from "../CompletedEntryDetail";

const ENTRY: CompletedEntry = {
  id: "e1",
  taskId: "t1",
  title: { en: "Ship the report" },
  duration: 45,
  quadrant: "Q1",
  completedAt: "2026-11-28T14:20:00.000Z",
  projectId: "p1",
  tags: ["writing"],
  subtasks: [
    { id: "s1", title: "Outline", completed: true, assignee_id: "u1" },
    { id: "s2", title: "Draft", completed: false },
  ],
};

const TASK: Task = {
  id: "t1", title: { en: "Ship the report" }, desc: { en: "The Q4 summary for the board" }, quadrant: "Q1",
  today: false, week_focus: false, due: "2026-11-29", duration: 45, pomos_done: 1, pomos_total: 2, completed: true,
  assignee_ids: ["u1"], next_step: { en: "Send to Bob" },
  progress_log: [
    { id: "n1", date: "2026-11-27", text: "Collected the numbers", created_at: "2026-11-27T10:00:00.000Z" },
    { id: "n2", date: "2026-11-28", text: "Wrote the summary", created_at: "2026-11-28T10:00:00.000Z" },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  fetchTask.mockResolvedValue(TASK);
});

function setup(extra: { onReopen?: () => Promise<void> } = {}) {
  const onClose = vi.fn();
  render(<CompletedEntryDetail entry={ENTRY} onClose={onClose} {...extra} />);
  return { onClose, dialog: screen.getByRole("dialog", { name: "Ship the report" }) };
}

describe("CompletedEntryDetail", () => {
  it("shows what was recorded at completion: time spent, quadrant, project, tags and the steps", () => {
    const { dialog } = setup();
    expect(dialog).toHaveTextContent("history.detail.completedAt");
    expect(dialog).toHaveTextContent("45m");
    expect(dialog).toHaveTextContent("Q1");
    expect(dialog).toHaveTextContent("Launch");
    expect(dialog).toHaveTextContent("#writing");
    const steps = within(screen.getByRole("list", { name: "history.detail.steps" })).getAllByRole("listitem");
    expect(steps.map((s) => s.getAttribute("data-done"))).toEqual(["true", "false"]);
    expect(steps[0]).toHaveTextContent("Alice Chen");
  });

  it("loads the original task for its description, owner, due date, next step and progress updates (newest first)", async () => {
    const { dialog } = setup();
    expect(fetchTask).toHaveBeenCalledWith("t1");
    await waitFor(() => expect(dialog).toHaveTextContent("The Q4 summary for the board"));
    expect(dialog).toHaveTextContent("Send to Bob");
    expect(dialog).toHaveTextContent("Alice Chen");
    const notes = within(screen.getByRole("list", { name: "history.detail.progress" })).getAllByRole("listitem");
    expect(notes.map((n) => n.textContent)).toEqual([expect.stringContaining("Wrote the summary"), expect.stringContaining("Collected the numbers")]);
  });

  it("says so when the original task is gone, and still shows the recorded details", async () => {
    fetchTask.mockResolvedValue(null);
    const { dialog } = setup();
    await waitFor(() => expect(dialog).toHaveTextContent("history.detail.gone"));
    expect(dialog).toHaveTextContent("Outline");
  });

  it("closes from its X button", () => {
    const { onClose } = setup();
    fireEvent.click(screen.getByRole("button", { name: "qc.close" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("offers Reopen only where the list allows it, and closes after reopening", async () => {
    const onReopen = vi.fn(async () => {});
    const { onClose } = setup({ onReopen });
    fireEvent.click(screen.getByRole("button", { name: "today.reopen" }));
    await waitFor(() => expect(onReopen).toHaveBeenCalled());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("has no Reopen button when none is offered", () => {
    setup();
    expect(screen.queryByRole("button", { name: "today.reopen" })).toBeNull();
  });
});
