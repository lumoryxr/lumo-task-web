import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { TaskRow } from "../TaskRow";
import type { Task } from "@/types/task";

// Top-level mock functions so vi.mock (hoisted) can reference them
const mockComplete = vi.fn();
const mockRemove = vi.fn();

vi.mock("@/store/useTasksStore", () => ({
  useTasksStore: (sel: any) =>
    sel({
      complete: mockComplete,
      remove: mockRemove,
      duplicate: vi.fn(),
      selectMode: false,
      selectedIds: [],
      toggleSelected: vi.fn(),
      tasks: [],
      addProgressNote: vi.fn(),
      editProgressNote: vi.fn(),
      deleteProgressNote: vi.fn(),
    }),
}));

const mockPeople: Record<string, any> = {};
let mockProjects: any[] = [];
vi.mock("@/store/useProjectsStore", () => ({
  useProjectsStore: (sel: any) => sel({ projects: mockProjects }),
}));
// The ⋯ menu itself is covered by its own test; here a stub exposes Delete.
vi.mock("@/components/TaskMoreMenu", () => ({
  TaskMoreMenu: ({ onDelete }: { onDelete: () => void }) => (
    <button type="button" onClick={onDelete}>menu-delete</button>
  ),
}));

vi.mock("@/store/usePeopleStore", () => ({
  usePeopleStore: (sel: any) =>
    sel({ people: Object.values(mockPeople), byId: (id: string) => mockPeople[id] }),
}));

vi.mock("@/store/useAppStore", () => ({ useAppStore: (sel: any) => sel({ locale: "en" }) }));

/** Reduced motion follows the OS preference (prefers-reduced-motion). */
function setReducedMotion(reduce: boolean) {
  window.matchMedia = ((q: string) => ({
    matches: reduce && q.includes("prefers-reduced-motion"),
    media: q, onchange: null,
    addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

const TASK: Task = {
  id: "t_test1",
  title: { en: "Test task", zh: "测试任务" },
  quadrant: "Q1",
  today: true,
  week_focus: false,
  due: null,
  duration: 30,
  pomos_done: 0,
  pomos_total: 2,
  completed: false,
};

function renderRow(task = TASK, variant?: "row" | "card") {
  return render(
    <MemoryRouter>
      <TaskRow task={task} variant={variant} />
    </MemoryRouter>
  );
}

describe("TaskRow", () => {
  beforeEach(() => {
    mockComplete.mockReset();
    mockComplete.mockResolvedValue(undefined);
    setReducedMotion(true); // default: instant, deterministic
  });

  it("shows the assignee's name: trailing pill on wide screens, meta line on narrow ones", () => {
    mockPeople.p1 = { id: "p1", name: "Alice Wonderland", initials: "AW", color: "var(--accent-primary)" };
    renderRow({ ...TASK, assignee_ids: ["p1"] });
    const chips = screen.getAllByLabelText("Owner: Alice Wonderland");
    // jsdom ignores media queries, so both breakpoint variants are in the DOM;
    // exactly one is visible at any viewport width.
    expect(chips).toHaveLength(2);
    expect(chips.map((c) => c.className.match(/\b(hidden sm:flex|sm:hidden)\b/)?.[0]).sort())
      .toEqual(["hidden sm:flex", "sm:hidden"]);
    for (const chip of chips) expect(chip).toHaveTextContent("Alice Wonderland");
    delete mockPeople.p1;
  });

  it("with several assignees, shows only the primary (the first) plus a count", () => {
    mockPeople.p1 = { id: "p1", name: "Alice Wonderland", initials: "AW", color: "var(--accent-primary)" };
    mockPeople.p2 = { id: "p2", name: "Bob Stone", initials: "BS", color: "var(--accent-primary)" };
    renderRow({ ...TASK, assignee_ids: ["p2", "p1"] });
    const chips = screen.getAllByLabelText("Owner: Bob Stone (+1 more)");
    for (const chip of chips) {
      expect(chip).toHaveTextContent("Bob Stone");
      expect(chip).toHaveTextContent("+1");
      expect(chip).not.toHaveTextContent("Alice");
    }
    delete mockPeople.p1;
    delete mockPeople.p2;
  });

  it("renders no assignee chip when the task is unassigned", () => {
    renderRow();
    expect(screen.queryByLabelText(/^Owner:/)).toBeNull();
  });

  it("shows a progress bar once the task has progress", () => {
    renderRow({ ...TASK, progress: 60 });
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "60");
    expect(screen.getByText("60%")).toBeInTheDocument();
  });

  it("highlights the success rate and risk level when set, on rows and cards", () => {
    const { unmount } = renderRow({ ...TASK, success_rate: 30, risk_level: "high" });
    // A row shows them beside the title from sm up, and on their own line on
    // phones (so a long title is never squeezed out) — one copy for each.
    const risks = screen.getAllByTestId("badge-risk");
    expect(risks).toHaveLength(2);
    for (const r of risks) expect(r).toHaveAttribute("data-level", "high");
    expect(screen.getAllByTestId("badge-success-rate")[0]).toHaveAttribute("data-tone", "low");
    const [inline, phone] = risks.map((r) => r.parentElement!);
    expect(inline.className).toContain("hidden sm:inline-flex");
    expect(phone.className).toContain("sm:hidden");
    unmount();
    renderRow({ ...TASK, success_rate: 90 }, "card");
    expect(screen.getByTestId("badge-success-rate")).toHaveAttribute("data-tone", "high");
    expect(screen.queryByTestId("badge-risk")).toBeNull();
  });

  it("on a project list, a task's value stands out at the right instead of as a small pill", () => {
    render(<MemoryRouter><TaskRow task={{ ...TASK, value_amount: 120000, value_currency: "USD" }} emphasizeValue /></MemoryRouter>);
    const value = screen.getByTestId("row-value");
    expect(value).toHaveTextContent("$120K");
    expect(value).toHaveAttribute("title", expect.stringContaining("$120,000"));
    expect(value.className).toContain("hidden sm:inline-flex");
    // Beside the title (sm and up) it is not repeated as a pill; on phones,
    // where the right edge has no room, it rides on the pill line instead.
    const pills = screen.getAllByTestId("badge-value");
    expect(pills).toHaveLength(1);
    expect(pills[0].parentElement!.className).toContain("sm:hidden");
  });

  it("elsewhere the value stays a small pill, and nothing shows without a value", () => {
    const { unmount } = renderRow({ ...TASK, value_amount: 500, value_currency: "USD" });
    expect(screen.getAllByTestId("badge-value").length).toBeGreaterThan(0);
    expect(screen.queryByTestId("row-value")).toBeNull();
    unmount();
    render(<MemoryRouter><TaskRow task={TASK} emphasizeValue /></MemoryRouter>);
    expect(screen.queryByTestId("row-value")).toBeNull();
  });

  it("shows no assessment pills when neither is set", () => {
    renderRow();
    expect(screen.queryByTestId("badge-risk")).toBeNull();
    expect(screen.queryByTestId("badge-success-rate")).toBeNull();
  });

  it("shows no progress bar for an untouched task", () => {
    renderRow({ ...TASK, progress: 0 });
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("shows the task's stage among all of its project's stages", () => {
    mockProjects = [{ id: "p1", stages: [{ id: "a", name: "Plan" }, { id: "b", name: "Build" }, { id: "c", name: "Ship" }] }];
    renderRow({ ...TASK, project_id: "p1", stage_id: "b" });
    expect(screen.getByRole("img", { name: "Stage Build, 2 of 3" })).toBeInTheDocument();
    mockProjects = [];
  });

  it("shows no stage track for an unstaged task", () => {
    mockProjects = [{ id: "p1", stages: [{ id: "a", name: "Plan" }] }];
    renderRow({ ...TASK, project_id: "p1", stage_id: null });
    expect(screen.queryByRole("img", { name: /^Stage / })).toBeNull();
    mockProjects = [];
  });

  it("renders the task title", () => {
    renderRow();
    expect(screen.getByText("Test task")).toBeInTheDocument();
  });

  it("complete button is present with accessible label", () => {
    renderRow();
    expect(screen.getByRole("button", { name: /complete/i })).toBeInTheDocument();
  });

  it("shows recurrence icon when task has a recurrence rule", () => {
    renderRow({ ...TASK, recurrence: "weekly" });
    expect(screen.getByLabelText(/weekly/i)).toBeInTheDocument();
  });

  it("does not show recurrence icon when recurrence is none", () => {
    renderRow({ ...TASK, recurrence: "none" });
    expect(screen.queryByLabelText(/daily|weekdays|weekly|monthly/i)).not.toBeInTheDocument();
  });

  it("does not show recurrence icon when recurrence is absent", () => {
    renderRow({ ...TASK });
    expect(screen.queryByLabelText(/daily|weekdays|weekly|monthly/i)).not.toBeInTheDocument();
  });

  it("complete button becomes disabled while request is in-flight", async () => {
    // Arrange: complete resolves after a tick
    let resolveComplete!: () => void;
    mockComplete.mockReturnValueOnce(
      new Promise<void>((res) => { resolveComplete = res; })
    );

    renderRow();
    const btn = screen.getByRole("button", { name: /complete/i });
    expect(btn).not.toBeDisabled();

    // Act: click
    fireEvent.click(btn);

    // Assert: disabled while in flight
    await waitFor(() => expect(btn).toBeDisabled());

    // Resolve and confirm it re-enables
    resolveComplete();
    await waitFor(() => expect(btn).not.toBeDisabled());
  });

  it("under the OS reduce-motion preference, completes immediately with no dwell", async () => {
    setReducedMotion(true);
    renderRow();
    fireEvent.click(screen.getByRole("button", { name: /complete/i }));
    // No timer advance needed — the dwell is skipped.
    await waitFor(() => expect(mockComplete).toHaveBeenCalledWith("t_test1"));
  });

  it("with motion enabled, shows the pop then dwells before completing", async () => {
    vi.useFakeTimers();
    try {
      setReducedMotion(false);
      renderRow();
      const btn = screen.getByRole("button", { name: /complete/i });
      fireEvent.click(btn);

      // The confirmation pop is applied right away…
      expect(btn.className).toContain("task-complete-circle--done");
      // …and a checkmark is rendered (the circle is filled).
      expect(btn.querySelector("svg")).toBeTruthy();
      // …but the actual completion is deferred until the dwell elapses.
      expect(mockComplete).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(240);
      expect(mockComplete).toHaveBeenCalledWith("t_test1");
    } finally {
      vi.useRealTimers();
    }
  });

  describe("progress updates", () => {
    const withLog = {
      ...TASK,
      progress_log: [
        { id: "n1", date: "2026-11-20", text: "Collected data", created_at: "2026-11-20T09:00:00.000Z" },
        { id: "n2", date: "2026-11-21", text: "Wrote the summary", created_at: "2026-11-21T09:00:00.000Z" },
      ],
    };

    it("shows how many updates a task has, with the latest as the tooltip", () => {
      renderRow(withLog);
      const btn = screen.getByRole("button", { name: "Progress updates (2)" });
      expect(btn).toHaveTextContent("2");
      expect(btn).toHaveAttribute("title", expect.stringContaining("Wrote the summary"));
    });

    it("opens the progress panel straight from the row, without opening the task", () => {
      renderRow(withLog);
      fireEvent.click(screen.getByRole("button", { name: "Progress updates (2)" }));
      expect(screen.getByRole("dialog", { name: "Progress log" })).toBeInTheDocument();
      expect(screen.getAllByRole("dialog")).toHaveLength(1);
    });

    it("offers logging progress from the row's actions when there is none yet", () => {
      renderRow();
      expect(screen.queryByRole("button", { name: /^Progress updates \(/ })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Log progress" }));
      expect(screen.getByRole("dialog", { name: "Progress log" })).toBeInTheDocument();
    });
  });

  describe("card variant (Matrix quadrants, project board)", () => {
    it("is draggable and drops the quadrant dot and chip — the column already says it", () => {
      const { container } = renderRow({ ...TASK, quadrant: "Q1" }, "card");
      const card = container.querySelector(".task-row");
      expect(card).toHaveAttribute("draggable", "true");
      expect(container.querySelector(".qdot")).toBeNull();
      expect(screen.queryByText("Q1")).toBeNull();
    });

    it("shows the owner once, in the meta line", () => {
      mockPeople.p1 = { id: "p1", name: "Alice Wonderland", initials: "AW", color: "var(--accent-primary)" };
      renderRow({ ...TASK, assignee_ids: ["p1"] }, "card");
      expect(screen.getAllByLabelText("Owner: Alice Wonderland")).toHaveLength(1);
      delete mockPeople.p1;
    });

    it("offers the same actions as a row, as icon buttons", () => {
      renderRow(TASK, "card");
      expect(screen.getByRole("button", { name: "Log progress" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Start focus" })).not.toHaveTextContent("Start focus");
      expect(screen.getByRole("button", { name: "More actions" })).toBeInTheDocument();
    });

    it("a row stays put unless asked to be draggable", () => {
      const { container } = renderRow(TASK);
      expect(container.querySelector(".task-row")).not.toHaveAttribute("draggable");
    });
  });

  it("marks a task in this week's focus with a star", () => {
    renderRow({ ...TASK, week_focus: true });
    expect(screen.getByRole("img", { name: "Week focus" })).toBeInTheDocument();
  });

  it("asks before deleting a task from the ⋯ menu", async () => {
    mockRemove.mockReset();
    mockRemove.mockResolvedValue(undefined);
    renderRow();
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("button", { name: "menu-delete" }));
    expect(mockRemove).not.toHaveBeenCalled();
    const dialog = screen.getByRole("alertdialog", { name: "Delete task" });
    expect(dialog).toHaveTextContent("Test task");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(mockRemove).toHaveBeenCalledWith("t_test1"));
  });
});
