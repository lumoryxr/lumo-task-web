import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { TaskEditModal } from "../TaskEditModal";
import type { Task } from "@/types/task";
import { useProjectsStore } from "@/store/useProjectsStore";
import { useTaskDraftsStore } from "@/store/useTaskDraftsStore";

// ── Mocks ─────────────────────────────────────────────────────────────────────

const mockUpdate = vi.fn();
const mockRemove = vi.fn();

vi.mock("@/store/useTasksStore", () => ({
  useTasksStore: (sel: any) => sel({ update: mockUpdate, remove: mockRemove, tasks: [] }),
}));

let mockPeople: Array<{ id: string; name: string; initials: string; color: string }> = [];
vi.mock("@/store/usePeopleStore", () => ({
  usePeopleStore: (sel: any) => sel({ people: mockPeople }),
}));

vi.mock("@/store/useAppStore", () => ({
  useAppStore: (sel: any) => sel({ locale: "en" }),
}));

vi.mock("@/i18n/useT", () => ({
  useT: () => (key: string) => key,
}));

// ── Fixtures ──────────────────────────────────────────────────────────────────

const TASK: Task = {
  id: "t1",
  title: { en: "Buy groceries", zh: "买菜" },
  quadrant: "Q2",
  today: false,
  week_focus: false,
  due: null,
  duration: 30,
  pomos_done: 0,
  pomos_total: 2,
  completed: false,
};

function setup(task = TASK) {
  const onClose = vi.fn();
  const utils = render(
    <MemoryRouter>
      <TaskEditModal task={task} onClose={onClose} />
    </MemoryRouter>
  );
  return { onClose, ...utils };
}

function getSaveBtn() {
  // Query by accessible name (aria-label), not text — while a save is in-flight
  // the label is replaced by an aria-hidden <Spinner/>, so getByText would miss it.
  return screen.getByRole("button", { name: "edit.save" });
}

function getTitleInput() {
  return screen.getByDisplayValue("Buy groceries") as HTMLInputElement;
}

/** The title field whatever it currently holds. */
function titleField() {
  return screen.getByPlaceholderText("qc.placeholder") as HTMLInputElement;
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("TaskEditModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUpdate.mockResolvedValue({});
    mockRemove.mockResolvedValue(undefined);
    localStorage.clear();
    useTaskDraftsStore.setState({ createDraft: null, editDrafts: {} });
  });

  it("pre-fills the title from the task prop", () => {
    setup();
    expect(getTitleInput().value).toBe("Buy groceries");
  });

  it("disables save button when title is cleared", () => {
    setup();
    fireEvent.change(getTitleInput(), { target: { value: "" } });
    expect(getSaveBtn()).toBeDisabled();
  });

  it("disables save button while update is in-flight", async () => {
    let resolve!: () => void;
    mockUpdate.mockReturnValueOnce(new Promise<void>((res) => { resolve = res; }));

    setup();
    fireEvent.click(getSaveBtn());
    await waitFor(() => expect(getSaveBtn()).toBeDisabled());

    resolve();
    await waitFor(() => expect(getSaveBtn()).not.toBeDisabled());
  });

  it("shows a spinner and sets aria-busy on Save while the update is in-flight (#430 AC1)", async () => {
    let resolve!: () => void;
    mockUpdate.mockReturnValueOnce(new Promise<void>((res) => { resolve = res; }));

    setup();
    const save = getSaveBtn();
    // Idle: label shown, not busy.
    expect(save).toHaveAttribute("aria-busy", "false");
    expect(save.textContent).toContain("edit.save");

    fireEvent.click(save);
    // In-flight: spinner replaces the label and aria-busy flips true.
    await waitFor(() => expect(getSaveBtn()).toHaveAttribute("aria-busy", "true"));
    expect(getSaveBtn().querySelector(".spinner")).not.toBeNull();
    expect(getSaveBtn().textContent).not.toContain("edit.save");

    resolve();
    await waitFor(() => expect(getSaveBtn()).toHaveAttribute("aria-busy", "false"));
    expect(getSaveBtn().querySelector(".spinner")).toBeNull();
  });

  it("sources the delete-confirm label from the edit.deleteConfirm i18n key (#430 AC2)", () => {
    setup();
    // First click arms the confirm-to-delete state; the label must come from the
    // i18n key, not a hardcoded locale ternary.
    fireEvent.click(screen.getByText("edit.delete"));
    expect(screen.getByText("edit.deleteConfirm")).toBeInTheDocument();
    expect(screen.queryByText("确认删除？")).toBeNull();
    expect(screen.queryByText("Confirm delete?")).toBeNull();
  });

  it("calls onClose after successful save", async () => {
    const { onClose } = setup();
    fireEvent.click(getSaveBtn());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("does not close on Escape or a click outside — only the X closes it", () => {
    const { onClose } = setup();
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.click(screen.getByRole("dialog").parentElement!);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes straight away from the X when nothing changed", () => {
    const { onClose } = setup();
    fireEvent.click(screen.getByRole("button", { name: "qc.close" }));
    expect(onClose).toHaveBeenCalled();
  });

  describe("unsaved changes", () => {
    beforeEach(() => {
      localStorage.clear();
      useTaskDraftsStore.setState({ createDraft: null, editDrafts: {} });
    });

    it("asks before closing, and can keep editing", () => {
      const { onClose } = setup();
      fireEvent.change(getTitleInput(), { target: { value: "Buy groceries and wine" } });
      fireEvent.click(screen.getByRole("button", { name: "qc.close" }));
      expect(screen.getByRole("alertdialog", { name: "draft.exit.title" })).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "draft.exit.continue" }));
      expect(onClose).not.toHaveBeenCalled();
      expect(titleField().value).toBe("Buy groceries and wine");
    });

    it("keeps the changes as a draft that comes back next time, without saving the task", () => {
      const first = setup();
      fireEvent.change(getTitleInput(), { target: { value: "Buy groceries and wine" } });
      fireEvent.click(screen.getByRole("button", { name: "qc.close" }));
      fireEvent.click(screen.getByRole("button", { name: "draft.exit.keep" }));
      expect(first.onClose).toHaveBeenCalled();
      expect(mockUpdate).not.toHaveBeenCalled();
      first.unmount();

      setup();
      expect(titleField().value).toBe("Buy groceries and wine");
      expect(screen.getByText("draft.restoredEdit")).toBeInTheDocument();
    });

    it("discards the changes when asked", () => {
      const first = setup();
      fireEvent.change(getTitleInput(), { target: { value: "Buy groceries and wine" } });
      fireEvent.click(screen.getByRole("button", { name: "qc.close" }));
      fireEvent.click(screen.getByRole("button", { name: "draft.exit.discard" }));
      expect(first.onClose).toHaveBeenCalled();
      first.unmount();
      setup();
      expect(titleField().value).toBe("Buy groceries");
    });

    it("ignores a draft made against an older version of the task", () => {
      const first = setup();
      fireEvent.change(getTitleInput(), { target: { value: "Buy groceries and wine" } });
      fireEvent.click(screen.getByRole("button", { name: "qc.close" }));
      fireEvent.click(screen.getByRole("button", { name: "draft.exit.keep" }));
      first.unmount();

      // Someone renamed the task since: the stale draft must not overwrite it.
      setup({ ...TASK, title: { en: "Buy flowers", zh: "买花" } });
      expect(titleField().value).toBe("Buy flowers");
      expect(screen.queryByText("draft.restoredEdit")).toBeNull();
      expect(useTaskDraftsStore.getState().editDrafts.t1).toBeUndefined();
    });

    it("drops the draft once the task is saved", async () => {
      mockUpdate.mockResolvedValue(undefined);
      setup();
      fireEvent.change(getTitleInput(), { target: { value: "Buy groceries and wine" } });
      expect(useTaskDraftsStore.getState().editDrafts.t1).toBeDefined();
      fireEvent.click(getSaveBtn());
      await waitFor(() => expect(mockUpdate).toHaveBeenCalled());
      await waitFor(() => expect(useTaskDraftsStore.getState().editDrafts.t1).toBeUndefined());
    });
  });

  it("pre-fills description from task.desc", () => {
    const task: Task = { ...TASK, desc: { en: "Pick up milk and eggs" } };
    setup(task);
    const textarea = screen.getByPlaceholderText("edit.desc.placeholder") as HTMLTextAreaElement;
    expect(textarea.value).toBe("Pick up milk and eggs");
  });

  it("sends desc as LocalizedString when filled in", async () => {
    setup();
    const textarea = screen.getByPlaceholderText("edit.desc.placeholder");
    fireEvent.change(textarea, { target: { value: "Some notes" } });
    fireEvent.click(getSaveBtn());
    await waitFor(() =>
      expect(mockUpdate).toHaveBeenCalledWith(
        "t1",
        expect.objectContaining({ desc: { en: "Some notes", zh: "Some notes" } })
      )
    );
  });

  it("defaults desc to null when unset", async () => {
    setup();
    fireEvent.click(getSaveBtn());
    await waitFor(() =>
      expect(mockUpdate).toHaveBeenCalledWith(
        "t1",
        expect.objectContaining({ desc: null })
      )
    );
  });

  it("sends desc as null after clearing existing description", async () => {
    const task: Task = { ...TASK, desc: { en: "Old notes" } };
    setup(task);
    const textarea = screen.getByPlaceholderText("edit.desc.placeholder");
    fireEvent.change(textarea, { target: { value: "" } });
    fireEvent.click(getSaveBtn());
    await waitFor(() =>
      expect(mockUpdate).toHaveBeenCalledWith(
        "t1",
        expect.objectContaining({ desc: null })
      )
    );
  });

  it("pre-fills scheduled_start from task prop", () => {
    const task: Task = { ...TASK, scheduled_start: "2026-06-20T09:30:00" };
    setup(task);
    const input = screen.getByDisplayValue("2026-06-20T09:30") as HTMLInputElement;
    expect(input.value).toBe("2026-06-20T09:30");
  });

  it("sends scheduled_start to update when set", async () => {
    setup();
    const dtInput = document.querySelector('input[type="datetime-local"]') as HTMLInputElement;
    fireEvent.change(dtInput, { target: { value: "2026-06-21T10:00" } });
    fireEvent.click(getSaveBtn());
    await waitFor(() =>
      expect(mockUpdate).toHaveBeenCalledWith(
        "t1",
        expect.objectContaining({ scheduled_start: "2026-06-21T10:00" })
      )
    );
  });

  it("defaults scheduled_start to null when unset", async () => {
    setup();
    fireEvent.click(getSaveBtn());
    await waitFor(() =>
      expect(mockUpdate).toHaveBeenCalledWith(
        "t1",
        expect.objectContaining({ scheduled_start: null })
      )
    );
  });

  it("sends scheduled_start as null after clicking Clear", async () => {
    const task: Task = { ...TASK, scheduled_start: "2026-06-20T09:30:00" };
    setup(task);
    const clearBtn = screen.getByText("edit.clearSchedule");
    fireEvent.click(clearBtn);
    fireEvent.click(getSaveBtn());
    await waitFor(() =>
      expect(mockUpdate).toHaveBeenCalledWith(
        "t1",
        expect.objectContaining({ scheduled_start: null })
      )
    );
  });

  it("pre-fills recurrence from task prop", () => {
    const task: Task = { ...TASK, recurrence: "weekly" };
    setup(task);
    expect(screen.getByRole("button", { name: "task.recurrence.weekly" })).toHaveAttribute("aria-pressed", "true");
  });

  it("sends recurrence to update", async () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: "task.recurrence.daily" }));
    fireEvent.click(getSaveBtn());
    await waitFor(() =>
      expect(mockUpdate).toHaveBeenCalledWith(
        "t1",
        expect.objectContaining({ recurrence: "daily" })
      )
    );
  });

  it("sends due as null when task has no due date", async () => {
    setup();
    fireEvent.click(getSaveBtn());
    await waitFor(() =>
      expect(mockUpdate).toHaveBeenCalledWith(
        "t1",
        expect.objectContaining({ due: null })
      )
    );
  });

  it("pre-fills ISO due date from task prop", () => {
    const task: Task = { ...TASK, due: "2026-08-15" };
    setup(task);
    const dateInput = document.querySelector('input[type="date"]') as HTMLInputElement;
    expect(dateInput.value).toBe("2026-08-15");
  });

  it("sends the selected ISO due date on save", async () => {
    setup();
    const dateInput = document.querySelector('input[type="date"]') as HTMLInputElement;
    fireEvent.change(dateInput, { target: { value: "2026-09-01" } });
    fireEvent.click(getSaveBtn());
    await waitFor(() =>
      expect(mockUpdate).toHaveBeenCalledWith(
        "t1",
        expect.objectContaining({ due: "2026-09-01" })
      )
    );
  });

  it("clears due date when None button is clicked", async () => {
    const task: Task = { ...TASK, due: "2026-08-15" };
    setup(task);
    const clearBtn = screen.getByText("due.none");
    fireEvent.click(clearBtn);
    fireEvent.click(getSaveBtn());
    await waitFor(() =>
      expect(mockUpdate).toHaveBeenCalledWith(
        "t1",
        expect.objectContaining({ due: null })
      )
    );
  });

  it("leaves completion alone: it is adjusted from the task view, not here", async () => {
    setup({ ...TASK, progress: 40 });
    expect(screen.queryByRole("slider")).toBeNull();
    fireEvent.click(getSaveBtn());
    await waitFor(() => expect(mockUpdate).toHaveBeenCalled());
    expect(mockUpdate.mock.calls[0][1]).not.toHaveProperty("progress");
  });

  it("follows the New task form's order, then groups the rest under Schedule and Organize", () => {
    setup();
    const text = screen.getByRole("dialog").textContent ?? "";
    const order = ["qc.quadrant", "qc.due", "edit.group.schedule", "qc.duration", "task.recurrence", "edit.group.organize", "edit.tags"];
    const positions = order.map((k) => text.indexOf(k));
    expect(positions.every((p) => p >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    // Reminders went with the Notifications feature.
    expect(text).not.toContain("edit.remindAt");
  });

  describe("project group", () => {
    const projectWithGroups = {
      id: "p1", name: "Launch", color: "green" as const, goals: [], status: "active" as const, pinned: false,
      createdAt: "", updatedAt: "", stages: [],
      sections: [{ id: "s_a", name: "Design" }, { id: "s_b", name: "Build" }],
    };

    beforeEach(() => {
      useProjectsStore.setState({ projects: [projectWithGroups] });
    });

    it("offers the project's groups and saves the chosen one", async () => {
      setup({ ...TASK, project_id: "p1", section_id: "s_a" });
      const select = screen.getByRole("combobox", { name: "edit.section" });
      expect(select).toHaveValue("s_a");
      fireEvent.change(select, { target: { value: "s_b" } });
      fireEvent.click(getSaveBtn());
      await waitFor(() =>
        expect(mockUpdate).toHaveBeenCalledWith("t1", expect.objectContaining({ project_id: "p1", section_id: "s_b" })),
      );
    });

    it("can move the task out of every group", async () => {
      setup({ ...TASK, project_id: "p1", section_id: "s_a" });
      fireEvent.change(screen.getByRole("combobox", { name: "edit.section" }), { target: { value: "" } });
      fireEvent.click(getSaveBtn());
      await waitFor(() =>
        expect(mockUpdate).toHaveBeenCalledWith("t1", expect.objectContaining({ section_id: null })),
      );
    });

    it("hides the group picker when the task has no project with groups", () => {
      setup();
      expect(screen.queryByRole("combobox", { name: "edit.section" })).toBeNull();
    });

    it("never saves a group the selected project does not have", async () => {
      setup({ ...TASK, project_id: "p1", section_id: "s_gone" });
      fireEvent.click(getSaveBtn());
      await waitFor(() =>
        expect(mockUpdate).toHaveBeenCalledWith("t1", expect.objectContaining({ section_id: null })),
      );
    });
  });

  describe("project stage", () => {
    const stagedProject = {
      id: "p2", name: "Staged", color: "green" as const, goals: [], status: "active" as const, pinned: false,
      createdAt: "", updatedAt: "", sections: [],
      stages: [{ id: "plan", name: "Plan" }, { id: "ship", name: "Ship" }],
    };

    beforeEach(() => {
      useProjectsStore.setState({ projects: [stagedProject] });
    });

    it("offers the project's stages and saves the chosen one", async () => {
      setup({ ...TASK, project_id: "p2", stage_id: "plan" });
      const select = screen.getByRole("combobox", { name: "edit.stage" });
      expect(select).toHaveValue("plan");
      fireEvent.change(select, { target: { value: "ship" } });
      fireEvent.click(getSaveBtn());
      await waitFor(() =>
        expect(mockUpdate).toHaveBeenCalledWith("t1", expect.objectContaining({ stage_id: "ship" })),
      );
    });

    it("never saves a stage the selected project does not have", async () => {
      setup({ ...TASK, project_id: "p2", stage_id: "gone" });
      fireEvent.click(getSaveBtn());
      await waitFor(() =>
        expect(mockUpdate).toHaveBeenCalledWith("t1", expect.objectContaining({ stage_id: null })),
      );
    });
  });

  describe("assignees", () => {
    beforeEach(() => {
      mockPeople = [
        { id: "p_ann", name: "Ann", initials: "A", color: "var(--accent-primary)" },
        { id: "p_bo", name: "Bo", initials: "B", color: "var(--accent-primary)" },
      ];
    });

    it("shows the current owner and can hand the role to another person", async () => {
      mockUpdate.mockResolvedValue(undefined);
      setup({ ...TASK, assignee_ids: ["p_ann", "p_bo"] });
      const owner = screen.getByRole("radiogroup", { name: "assignee.primaryLabel" });
      expect(within(owner).getByRole("radio", { name: "Ann" })).toHaveAttribute("aria-checked", "true");
      const collab = screen.getByRole("group", { name: "assignee.others" });
      expect(within(collab).getByRole("button", { name: "Bo" })).toHaveAttribute("aria-pressed", "true");
      // Make Bo the owner: Ann is replaced, so only Bo stays assigned.
      fireEvent.click(within(owner).getByRole("radio", { name: "Bo" }));
      fireEvent.click(getSaveBtn());
      await waitFor(() => expect(mockUpdate).toHaveBeenCalled());
      expect(mockUpdate.mock.calls[0][1].assignee_ids).toEqual(["p_bo"]);
    });

    it("adds a collaborator next to the owner", async () => {
      mockUpdate.mockResolvedValue(undefined);
      setup({ ...TASK, assignee_ids: ["p_ann"] });
      fireEvent.click(within(screen.getByRole("group", { name: "assignee.others" })).getByRole("button", { name: "Bo" }));
      fireEvent.click(getSaveBtn());
      await waitFor(() => expect(mockUpdate).toHaveBeenCalled());
      expect(mockUpdate.mock.calls[0][1].assignee_ids).toEqual(["p_ann", "p_bo"]);
    });
  });
});

describe("responsive dialog frame", () => {
  it("uses the shared task-dialog frame: screen-relative size, pinned header and footer, scrolling body", () => {
    setup();
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveClass("task-dialog");
    expect(dialog.parentElement).toHaveClass("task-dialog-backdrop");
    // No fixed pixel width / viewport-percent height baked into the element.
    expect(dialog.style.maxWidth).toBe("");
    expect(dialog.style.maxHeight).toBe("");
    expect(dialog.style.marginTop).toBe("");
    const body = dialog.querySelector(".task-dialog__body");
    expect(body).not.toBeNull();
    // Header (with the X) and footer stay outside the scrolling body.
    const close = screen.getByRole("button", { name: "qc.close" });
    expect(body?.contains(close)).toBe(false);
    const footer = dialog.querySelector("footer");
    expect(footer).not.toBeNull();
    expect(body?.contains(footer)).toBe(false);
  });

  describe("success rate and risk level", () => {
    it("pre-fills both from the task", () => {
      setup({ ...TASK, success_rate: 60, risk_level: "medium" });
      expect(screen.getByRole("spinbutton", { name: "task.successRate" })).toHaveValue(60);
      expect(screen.getByRole("button", { name: "task.risk.medium" })).toHaveAttribute("aria-pressed", "true");
    });

    it("saves what was picked", async () => {
      setup();
      fireEvent.change(screen.getByRole("spinbutton", { name: "task.successRate" }), { target: { value: "35" } });
      fireEvent.click(screen.getByRole("button", { name: "task.risk.high" }));
      fireEvent.click(getSaveBtn());
      await waitFor(() =>
        expect(mockUpdate).toHaveBeenCalledWith("t1", expect.objectContaining({ success_rate: 35, risk_level: "high" })),
      );
    });

    it("saves null for both when left unset or cleared", async () => {
      setup({ ...TASK, success_rate: 20, risk_level: "low" });
      for (const btn of screen.getAllByRole("button", { name: "edit.clearField" })) fireEvent.click(btn);
      fireEvent.click(getSaveBtn());
      await waitFor(() =>
        expect(mockUpdate).toHaveBeenCalledWith("t1", expect.objectContaining({ success_rate: null, risk_level: null })),
      );
    });
  });

  describe("value (价值 / 空间)", () => {
    it("pre-fills the value and saves a change", async () => {
      setup({ ...TASK, value_amount: 8000, value_currency: "EUR" });
      expect(screen.getByRole("textbox", { name: "task.value" })).toHaveValue("8,000");
      fireEvent.change(screen.getByRole("textbox", { name: "task.value" }), { target: { value: "12,500" } });
      fireEvent.click(getSaveBtn());
      await waitFor(() =>
        expect(mockUpdate).toHaveBeenCalledWith("t1", expect.objectContaining({ value_amount: 12500, value_currency: "EUR" })),
      );
    });

    it("saves an amount written with 万 (it used to be saved as no value)", async () => {
      setup({ ...TASK, value_amount: 8000, value_currency: "CNY" });
      fireEvent.change(screen.getByRole("textbox", { name: "task.value" }), { target: { value: "10万" } });
      fireEvent.click(getSaveBtn());
      await waitFor(() =>
        expect(mockUpdate).toHaveBeenCalledWith("t1", expect.objectContaining({ value_amount: 100000, value_currency: "CNY" })),
      );
    });

    it("won't save while the amount can't be read — not even with Ctrl+Enter", async () => {
      mockUpdate.mockClear();
      setup({ ...TASK, value_amount: 8000, value_currency: "CNY" });
      fireEvent.change(screen.getByRole("textbox", { name: "task.value" }), { target: { value: "8千块左右" } });
      expect(screen.getByRole("alert")).toHaveTextContent("task.value.unreadable");
      expect(getSaveBtn()).toBeDisabled();
      fireEvent.keyDown(window, { key: "Enter", ctrlKey: true });
      fireEvent.click(getSaveBtn());
      await new Promise((r) => setTimeout(r, 0));
      expect(mockUpdate).not.toHaveBeenCalled();
      // Fixing the amount unblocks saving.
      fireEvent.change(screen.getByRole("textbox", { name: "task.value" }), { target: { value: "8千" } });
      expect(getSaveBtn()).not.toBeDisabled();
      fireEvent.click(getSaveBtn());
      await waitFor(() =>
        expect(mockUpdate).toHaveBeenCalledWith("t1", expect.objectContaining({ value_amount: 8000 })),
      );
    });

    it("saves no value when none is set", async () => {
      setup();
      fireEvent.click(getSaveBtn());
      await waitFor(() =>
        expect(mockUpdate).toHaveBeenCalledWith("t1", expect.objectContaining({ value_amount: null, value_currency: null })),
      );
    });
  });
});
