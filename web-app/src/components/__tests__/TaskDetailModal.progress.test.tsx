import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { TaskDetailModal } from "../TaskDetailModal";
import type { Task } from "@/types/task";

const mockUpdate = vi.fn();
const mockSetSubtaskAssignee = vi.fn();
let mockTasks: Task[] = [];

vi.mock("@/store/useTasksStore", () => ({
  useTasksStore: (sel: any) =>
    sel({
      tasks: mockTasks,
      update: mockUpdate,
      complete: vi.fn(),
      addSubtask: vi.fn(),
      toggleSubtask: vi.fn(),
      deleteSubtask: vi.fn(),
      breakdownSubtasks: vi.fn(),
      setSubtaskAssignee: mockSetSubtaskAssignee,
      addProgressNote: vi.fn(),
      editProgressNote: vi.fn(),
      deleteProgressNote: vi.fn(),
    }),
}));

let mockProjects: any[] = [];
vi.mock("@/store/useProjectsStore", () => ({
  useProjectsStore: (sel: any) => sel({ projects: mockProjects }),
}));

const PEOPLE = [
  { id: "p_ann", name: "Ann Lee", initials: "AL", color: "var(--accent-primary)" },
  { id: "p_bo", name: "Bo Wu", initials: "BW", color: "var(--accent-primary)" },
];
vi.mock("@/store/usePeopleStore", () => ({
  usePeopleStore: (sel: any) =>
    sel({ people: PEOPLE, byId: (id: string) => PEOPLE.find((p) => p.id === id) }),
}));

vi.mock("@/store/useAppStore", () => {
  const useAppStore: any = (sel: any) => sel({ locale: "en" });
  useAppStore.getState = () => ({ locale: "en" });
  return { useAppStore };
});

const TASK: Task = {
  id: "t1",
  title: { en: "Write report" },
  quadrant: "Q2",
  today: true,
  week_focus: false,
  due: null,
  duration: 30,
  pomos_done: 0,
  pomos_total: 0,
  completed: false,
  progress: 20,
  subtasks: [
    { id: "s1", title: "Outline", completed: true },
    { id: "s2", title: "Draft", completed: true },
    { id: "s3", title: "Review", completed: false },
    { id: "s4", title: "Send", completed: false },
  ],
};

function setup(task = TASK) {
  mockTasks = [task];
  render(
    <MemoryRouter>
      <TaskDetailModal task={task} onClose={vi.fn()} />
    </MemoryRouter>,
  );
}

/** The completion editor is folded behind "Adjust" to keep the view compact. */
function openAdjust() {
  fireEvent.click(screen.getByRole("button", { name: "Adjust" }));
}

describe("TaskDetailModal · progress", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUpdate.mockResolvedValue(undefined);
  });

  it("shows the completion as a compact bar; the editor opens on Adjust", () => {
    setup();
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "20");
    expect(screen.queryByRole("slider")).toBeNull();
    openAdjust();
    expect(screen.getByRole("slider", { name: "Progress" })).toHaveValue("20");
  });

  it("saves a preset in one click", async () => {
    setup();
    openAdjust();
    fireEvent.click(screen.getByRole("button", { name: "Set progress to 75%" }));
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith("t1", { progress: 75 }));
  });

  it("saves the slider value when it is released", async () => {
    setup();
    openAdjust();
    const slider = screen.getByRole("slider", { name: "Progress" });
    fireEvent.change(slider, { target: { value: "60" } });
    expect(mockUpdate).not.toHaveBeenCalled();
    fireEvent.pointerUp(slider);
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith("t1", { progress: 60 }));
  });

  it("does not save when the value did not change", () => {
    setup();
    openAdjust();
    fireEvent.pointerUp(screen.getByRole("slider", { name: "Progress" }));
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it("can match the subtask completion", async () => {
    setup();
    openAdjust();
    fireEvent.click(screen.getByRole("button", { name: "Match subtasks (50%)" }));
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith("t1", { progress: 50 }));
  });

  it("disables the editor while saving and reverts the draft if the save fails", async () => {
    let reject!: (e: Error) => void;
    mockUpdate.mockReturnValue(new Promise((_, r) => { reject = r; }));
    setup();
    openAdjust();
    fireEvent.click(screen.getByRole("button", { name: "Set progress to 100%" }));
    expect(await screen.findByText("Saving…")).toBeInTheDocument();
    expect(screen.getByRole("slider", { name: "Progress" })).toBeDisabled();
    reject(new Error("offline"));
    await waitFor(() => expect(screen.getByRole("slider", { name: "Progress" })).toHaveValue("20"));
    expect(screen.getByRole("slider", { name: "Progress" })).not.toBeDisabled();
  });
});

describe("TaskDetailModal · stage", () => {
  const STAGES = [{ id: "plan", name: "Plan" }, { id: "build", name: "Build" }, { id: "ship", name: "Ship" }];

  beforeEach(() => {
    vi.clearAllMocks();
    mockUpdate.mockResolvedValue(undefined);
    mockProjects = [{ id: "p1", name: "Launch", sections: [], stages: STAGES }];
  });

  it("shows the project's full stage track with the task's current stage", () => {
    setup({ ...TASK, project_id: "p1", stage_id: "build" });
    expect(screen.getByRole("listitem", { current: "step" })).toHaveTextContent("Build");
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
  });

  it("moves the task to the stage that is clicked", async () => {
    setup({ ...TASK, project_id: "p1", stage_id: "plan" });
    fireEvent.click(screen.getByRole("button", { name: "Set stage to Ship" }));
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith("t1", { stage_id: "ship" }));
  });

  it("offers no separate Clear stage button (stages are moved, not cleared, from here)", () => {
    setup({ ...TASK, project_id: "p1", stage_id: "plan" });
    expect(screen.queryByRole("button", { name: "Clear stage" })).toBeNull();
    expect(screen.queryByText("Clear stage")).toBeNull();
  });

  it("hides the stage track when the task's project has no stages", () => {
    mockProjects = [{ id: "p1", name: "Launch", sections: [], stages: [] }];
    setup({ ...TASK, project_id: "p1" });
    expect(screen.queryByRole("listitem", { current: "step" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Set stage to/ })).toBeNull();
  });
});

describe("TaskDetailModal · subtask assignee", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSetSubtaskAssignee.mockResolvedValue(undefined);
    mockProjects = [];
  });

  const withAssignee = {
    ...TASK,
    subtasks: [
      { id: "s1", title: "Outline", completed: true, assignee_id: "p_ann" },
      { id: "s2", title: "Draft", completed: false },
    ],
  };

  it("shows who owns each subtask", () => {
    setup(withAssignee);
    expect(screen.getByRole("button", { name: "Assignee for Outline: Ann Lee" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Assign Draft" })).toBeInTheDocument();
  });

  it("assigns a person to a subtask from the picker", async () => {
    setup(withAssignee);
    fireEvent.click(screen.getByRole("button", { name: "Assign Draft" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Bo Wu" }));
    await waitFor(() => expect(mockSetSubtaskAssignee).toHaveBeenCalledWith("t1", "s2", "p_bo"));
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("can unassign a subtask", async () => {
    setup(withAssignee);
    fireEvent.click(screen.getByRole("button", { name: "Assignee for Outline: Ann Lee" }));
    expect(screen.getByRole("menuitemradio", { name: "Ann Lee" })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Unassigned" }));
    await waitFor(() => expect(mockSetSubtaskAssignee).toHaveBeenCalledWith("t1", "s1", null));
  });
});

describe("TaskDetailModal · assignees", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockProjects = [];
  });

  it("shows the primary assignee on its own line, and the others below", () => {
    setup({ ...TASK, assignee_ids: ["p_bo", "p_ann"] });
    const owner = screen.getByTestId("assignee-primary");
    expect(owner).toHaveTextContent("Owner");
    expect(owner).toHaveTextContent("Bo Wu");
    expect(owner).not.toHaveTextContent("Ann Lee");
    const others = screen.getByTestId("assignee-others");
    expect(others).toHaveTextContent("Also assigned");
    expect(others).toHaveTextContent("Ann Lee");
  });

  it("has no others line when only the primary is assigned", () => {
    setup({ ...TASK, assignee_ids: ["p_ann"] });
    expect(screen.getByTestId("assignee-primary")).toHaveTextContent("Ann Lee");
    expect(screen.queryByTestId("assignee-others")).toBeNull();
  });
});

describe("TaskDetailModal · progress log", () => {
  const withLog = {
    ...TASK,
    progress_log: [
      { id: "pn1", date: "2026-11-20", text: "Collected data", created_at: "2026-11-20T09:00:00.000Z" },
      { id: "pn2", date: "2026-11-21", text: "Wrote the summary", created_at: "2026-11-21T09:00:00.000Z" },
    ],
  };

  it("shows a one-line summary (count + latest update) instead of the whole log", () => {
    setup(withLog);
    const summary = screen.getByRole("button", { name: "Progress updates (2)" });
    expect(summary).toHaveTextContent("Wrote the summary");
    expect(summary).not.toHaveTextContent("Collected data");
    expect(screen.queryByRole("textbox", { name: "Progress update" })).toBeNull();
  });

  it("opens the progress panel from the summary", () => {
    setup(withLog);
    fireEvent.click(screen.getByRole("button", { name: "Progress updates (2)" }));
    const panel = screen.getByRole("dialog", { name: "Progress log" });
    expect(panel).toHaveTextContent("Collected data");
  });

  it("invites the first update when there is none", () => {
    setup();
    const summary = screen.getByRole("button", { name: "Progress updates (0)" });
    expect(summary).toHaveTextContent("No updates yet");
  });
});

describe("TaskDetailModal · layout", () => {
  it("puts Edit and Close in the header and the two actions in the footer", () => {
    setup();
    const header = screen.getByRole("button", { name: "Close" }).closest("header");
    expect(header?.querySelector("button[aria-label='Edit']")).not.toBeNull();
    const footer = screen.getByRole("dialog").querySelector("footer");
    expect(footer).toHaveTextContent("Mark complete");
    expect(footer).toHaveTextContent("Start focus");
  });

  it("shows the description", () => {
    setup({ ...TASK, desc: { en: "Cover Q3 numbers and next steps" } });
    expect(screen.getByText("Cover Q3 numbers and next steps")).toBeInTheDocument();
  });
});

describe("responsive dialog frame", () => {
  it("uses the shared task-dialog frame: screen-relative size, pinned header and footer, scrolling body", () => {
    setup(TASK);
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
    const close = screen.getByRole("button", { name: "Close" });
    expect(body?.contains(close)).toBe(false);
    const footer = dialog.querySelector("footer");
    expect(footer).not.toBeNull();
    expect(body?.contains(footer)).toBe(false);
  });
});
