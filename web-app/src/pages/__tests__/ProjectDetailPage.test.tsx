import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, within, waitFor } from "@testing-library/react";
import { ProjectDetailPage } from "../ProjectDetailPage";

// Detail-page polish (#246 follow-up): explicit ✓ confirm on the name field,
// double-confirm on archive, and a display ↔ edit toggle for notes.

const mockUpdate = vi.fn();
const mockRemove = vi.fn();

const project = {
  id: "p1",
  name: "Launch",
  category: "Work",
  emoji: "🚀",
  color: "green",
  status: "active",
  goals: [] as Array<Record<string, unknown>>,
  content: undefined as string | undefined,
};

// Mutable so individual tests can exercise the cold-load / not-found branches.
let projectsState: Array<typeof project> = [project];
let completedState: Record<string, unknown[]> = {};
let loadedState = true;

vi.mock("@/store/useProjectsStore", () => ({
  useProjectsStore: (sel: any) =>
    sel({
      projects: projectsState,
      loaded: loadedState,
      update: mockUpdate,
      remove: mockRemove,
      doneCounts: { p1: 2 },
      focusMinutes: { p1: 90 },
      completedByProject: completedState,
      loadProgress: vi.fn(),
    }),
}));

let tasksState: any[] = [];
const mockFetchTasks = vi.fn(async (_ids: string[]): Promise<unknown[]> => []);
vi.mock("@/store/useTasksStore", () => ({
  useTasksStore: (sel: any) => sel({ tasks: tasksState, create: vi.fn(), fetchTasks: mockFetchTasks }),
}));

const mockOpenQuickCreate = vi.fn();
vi.mock("@/components/shellOutletContext", () => ({
  useShellOutlet: () => ({ openQuickCreate: mockOpenQuickCreate }),
}));

vi.mock("@/store/useAuthStore", () => ({
  useAuthStore: (sel: any) => sel({ user: { name: "Jalen" } }),
}));

vi.mock("@/i18n/useT", () => ({
  useT: () => (key: string) => key,
  useLocaleString: () => (s: { en?: string } | string | undefined) => (typeof s === "string" ? s : s?.en ?? ""),
}));

vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual("react-router-dom");
  return { ...actual, useNavigate: () => vi.fn(), useParams: () => ({ id: "p1" }) };
});

// TipTap doesn't render cleanly under jsdom — stub the editor with a marker.
vi.mock("@/components/ProjectContentEditor", () => ({
  ProjectContentEditor: ({ editable, fill }: { editable?: boolean; fill?: boolean }) => (
    <div data-testid="content-editor" data-fill={fill ? "true" : "false"}>{editable === false ? "display" : "edit"}</div>
  ),
}));
vi.mock("@/components/TaskRow", () => ({ TaskRow: () => null }));
vi.mock("@/components/ProjectBoard", () => ({ ProjectBoard: () => null }));
const briefProps = vi.fn();
vi.mock("@/components/ProjectBriefCard", () => ({
  ProjectBriefCard: (p: { brief: unknown; onClose: () => void }) => {
    briefProps(p);
    return <div role="dialog" aria-label="brief"><button type="button" onClick={p.onClose}>close-brief</button></div>;
  },
}));
vi.mock("@/components/TaskHistory", () => ({
  TaskHistoryButton: ({ projectId, projectName }: { projectId?: string; projectName?: string }) => (
    <button type="button" data-project-id={projectId} data-project-name={projectName}>history.open</button>
  ),
}));

function renderPage() {
  return render(<ProjectDetailPage />);
}

describe("ProjectDetailPage polish", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    project.content = undefined;
    project.goals = [];
    projectsState = [project];
    loadedState = true;
    tasksState = [];
    completedState = {};
  });

  it("the Weekly brief button opens this week's brief, built from the project's tasks and history", () => {
    const now = new Date();
    tasksState = [
      { id: "a", title: { en: "a" }, quadrant: "Q2", today: false, week_focus: false, due: null, duration: 0, pomos_done: 0, pomos_total: 0, project_id: project.id },
      { id: "x", title: { en: "x" }, quadrant: "Q2", today: false, week_focus: false, due: null, duration: 0, pomos_done: 0, pomos_total: 0, project_id: "other" },
    ];
    completedState = { p1: [{ id: "c1", title: { en: "c1" }, duration: 0, completedAt: now.toISOString(), projectId: "p1" }] };
    renderPage();
    expect(screen.queryByRole("dialog", { name: "brief" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /project\.brief\.button/ }));
    expect(screen.getByRole("dialog", { name: "brief" })).toBeInTheDocument();
    const { brief } = briefProps.mock.calls.at(-1)?.[0] as { brief: { openCount: number; doneTotal: number; doneThisWeek: unknown[] } };
    expect(brief).toMatchObject({ openCount: 1, doneTotal: 1 });
    expect(brief.doneThisWeek).toHaveLength(1);
    fireEvent.click(screen.getByText("close-brief"));
    expect(screen.queryByRole("dialog", { name: "brief" })).toBeNull();
  });

  it("the brief loads this week's closed tasks in full, so it can list their owner and subtasks", async () => {
    const now = new Date();
    completedState = { p1: [{ id: "c1", taskId: "T1", title: { en: "c1" }, duration: 0, completedAt: now.toISOString(), projectId: "p1" }] };
    const subtasks = [{ id: "s1", title: "Draft", completed: true }];
    mockFetchTasks.mockResolvedValueOnce([{ id: "T1", completed: true, assignee_ids: ["u1"], subtasks }]);
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /project\.brief\.button/ }));
    expect(mockFetchTasks).toHaveBeenCalledWith(["T1"]);
    await waitFor(() => {
      const { brief } = briefProps.mock.calls.at(-1)?.[0] as { brief: { doneThisWeek: Array<{ assigneeId: string | null; subtasks: unknown[] }> } };
      expect(brief.doneThisWeek[0]).toMatchObject({ assigneeId: "u1", subtasks });
    });
  });

  it("the overview shows the total value of the project's open tasks, per currency", () => {
    const t = (id: string, amount: number | null, currency: string | null, completed = false) => ({
      id, title: { en: id }, quadrant: "Q2", today: false, week_focus: false, due: null, duration: 0,
      pomos_done: 0, pomos_total: 0, completed, project_id: project.id, value_amount: amount, value_currency: currency,
    });
    tasksState = [t("a", 1000, "USD"), t("b", 2500, "USD"), t("c", null, null), t("d", 9999, "USD", true)];
    renderPage();
    const stat = screen.getByTestId("overview-value");
    expect(stat).toHaveTextContent("$3.5K");
    expect(stat).toHaveTextContent("task.value");
  });

  it("has no value stat when no task has a value", () => {
    renderPage();
    expect(screen.queryByTestId("overview-value")).toBeNull();
  });

  // Cold deep-link/refresh: the projects list is still loading async, so the
  // page must show a loading skeleton (not the "not found" empty state) until
  // the store reports loaded (#370, mirrors the grid fix #293).
  it("shows a loading skeleton (not the empty state) while the store is loading", () => {
    projectsState = [];
    loadedState = false;
    renderPage();
    const status = screen.getByRole("status");
    expect(status).toHaveAttribute("aria-busy", "true");
    expect(status.querySelectorAll(".skeleton").length).toBeGreaterThan(0);
    expect(screen.queryByText("project.notFound")).toBeNull();
  });

  it("says the project is not found (not \"no projects yet\") once loaded and it is absent", () => {
    projectsState = [];
    loadedState = true;
    const { container } = renderPage();
    expect(screen.getByText("project.notFound")).toBeTruthy();
    // No skeleton bars — the empty state replaces the loading skeleton.
    expect(container.querySelectorAll(".skeleton")).toHaveLength(0);
  });

  it("shows the name and category as text, not as fields you can type into by accident", () => {
    renderPage();
    expect(screen.getByRole("heading", { level: 1, name: "Launch" })).toBeInTheDocument();
    expect(screen.getByText("Work")).toBeInTheDocument();
    expect(screen.queryByLabelText("project.field.name")).toBeNull();
    expect(screen.queryByLabelText("project.category.label")).toBeNull();
    expect(screen.queryByLabelText("project.field.emoji")).toBeNull();
  });

  it("edits the name, emoji, category and colour in a dialog behind an Edit button", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "project.edit" }));
    const dialog = screen.getByRole("dialog", { name: "project.edit" });
    const name = within(dialog).getByLabelText("project.field.name") as HTMLInputElement;
    expect(name.value).toBe("Launch");
    fireEvent.change(name, { target: { value: "Launch v2" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "project.save" }));
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith("p1", expect.objectContaining({ name: "Launch v2" })));
  });

  it("asks for confirmation before archiving (via ConfirmDialog)", () => {
    renderPage();
    const openArchive = () => {
      fireEvent.click(screen.getByRole("button", { name: "project.more" }));
      fireEvent.click(screen.getByRole("menuitem", { name: "project.archive" }));
    };
    // Opens the dialog; cancelling must not archive.
    openArchive();
    const dialog = screen.getByRole("alertdialog");
    fireEvent.click(within(dialog).getByText("common.cancel"));
    expect(mockUpdate).not.toHaveBeenCalled();
    // Reopen and confirm → archives.
    openArchive();
    const dialog2 = screen.getByRole("alertdialog");
    fireEvent.click(within(dialog2).getByText("project.archive")); // confirm button inside dialog
    expect(mockUpdate).toHaveBeenCalledWith("p1", { status: "archived" });
  });

  it("asks for confirmation before deleting a goal (via ConfirmDialog)", () => {
    project.goals = [{ text: "Ship v1", done: false }];
    renderPage();
    // Cancel path: the goal must not be removed.
    fireEvent.click(screen.getByLabelText("common.delete: Ship v1"));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByText("common.cancel"));
    expect(mockUpdate).not.toHaveBeenCalled();
    // Confirm path: the goal is removed.
    fireEvent.click(screen.getByLabelText("common.delete: Ship v1"));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByText("common.delete"));
    expect(mockUpdate).toHaveBeenCalledWith("p1", { goals: [] });
  });

  it("keeps notes off the page: a header button opens them in a large editor", () => {
    project.content = '{"type":"doc","content":[]}';
    renderPage();
    // Nothing of the notes on the page itself.
    expect(screen.queryByTestId("content-editor")).toBeNull();
    expect(screen.queryByText("project.content.empty")).toBeNull();

    const btn = screen.getByRole("button", { name: "project.content.title" });
    expect(btn).toHaveAttribute("aria-haspopup", "dialog");
    expect(btn).toHaveAttribute("data-has-notes", "true");
    fireEvent.click(btn);
    const dialog = screen.getByRole("dialog", { name: "project.content.title" });
    const editor = within(dialog).getByTestId("content-editor");
    expect(editor.textContent).toBe("edit");
    expect(editor).toHaveAttribute("data-fill", "true");

    fireEvent.click(within(dialog).getByText("project.content.done"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByTestId("content-editor")).toBeNull();
  });

  it("cycles a KPI goal's OKR confidence pill (unset → on_track) and persists it", () => {
    project.goals = [{ text: "Q3 sales", done: false, target: 100, current: 42 }];
    renderPage();
    const pill = screen.getByLabelText("project.goal.confidence.set: Q3 sales");
    fireEvent.click(pill);
    expect(mockUpdate).toHaveBeenCalledWith("p1", {
      goals: [{ text: "Q3 sales", done: false, target: 100, current: 42, confidence: "on_track" }],
    });
  });

  describe("goal numbers", () => {
    it("show thousands grouped", () => {
      project.goals = [{ text: "Revenue", done: false, start: 250000, target: 1200000, current: 480000 }];
      renderPage();
      expect(screen.getByText("250,000 →")).toBeInTheDocument();
      expect(screen.getByText("/ 1,200,000")).toBeInTheDocument();
      expect(screen.getByRole("textbox", { name: "Revenue" })).toHaveValue("480,000");
    });

    it("a grouped current value is saved as the number", () => {
      project.goals = [{ text: "Revenue", done: false, target: 1200000, current: 0 }];
      renderPage();
      const cur = screen.getByRole("textbox", { name: "Revenue" });
      fireEvent.change(cur, { target: { value: "1234567" } });
      expect(cur).toHaveValue("1,234,567");
      fireEvent.blur(cur);
      expect(mockUpdate).toHaveBeenCalledWith("p1", {
        goals: [{ text: "Revenue", done: false, target: 1200000, current: 1234567 }],
      });
    });

    it("clearing the current value (or typing something unreadable) doesn't wipe it to 0", () => {
      project.goals = [{ text: "Revenue", done: false, target: 100, current: 42 }];
      renderPage();
      const cur = screen.getByRole("textbox", { name: "Revenue" });
      fireEvent.change(cur, { target: { value: "" } });
      fireEvent.blur(cur);
      fireEvent.change(cur, { target: { value: "about half" } });
      fireEvent.blur(cur);
      expect(mockUpdate).not.toHaveBeenCalled();
      expect(cur).toHaveValue("42");
    });

    it("a new KPI goal is created in a dialog with name, target, unit and current value", async () => {
      renderPage();
      // No inline add row any more — the add button opens the goal dialog.
      expect(screen.queryByPlaceholderText("project.goals.placeholder")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "project.goals.add" }));
      const dialog = screen.getByRole("dialog", { name: "project.goal.new" });
      fireEvent.change(within(dialog).getByRole("textbox", { name: "project.goal.field.name" }), { target: { value: "ARR" } });
      const target = within(dialog).getByRole("textbox", { name: "project.goals.target" });
      fireEvent.change(target, { target: { value: "a lot" } });
      expect(target).toHaveAttribute("aria-invalid", "true");
      expect(within(dialog).getByRole("button", { name: "project.goals.add" })).toBeDisabled();
      fireEvent.change(target, { target: { value: "2000000" } });
      expect(target).toHaveValue("2,000,000");
      fireEvent.change(within(dialog).getByRole("textbox", { name: "project.goals.unit" }), { target: { value: "USD" } });
      fireEvent.change(within(dialog).getByRole("textbox", { name: "project.goal.field.current" }), { target: { value: "300000" } });
      fireEvent.click(within(dialog).getByRole("button", { name: "project.goals.add" }));
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "project.goal.new" })).toBeNull());
      expect(mockUpdate).toHaveBeenCalledWith("p1", {
        goals: [{ text: "ARR", done: false, target: 2000000, current: 300000, unit: "USD" }],
      });
    });

    it("an existing goal's name, target, unit and current value are edited in the same dialog", async () => {
      project.goals = [
        { text: "Ship v1", done: true },
        { text: "Revenue", done: false, target: 100, current: 42, confidence: "on_track" },
      ];
      renderPage();
      fireEvent.click(screen.getByRole("button", { name: "project.goal.edit: Revenue" }));
      const dialog = screen.getByRole("dialog", { name: "project.goal.edit" });
      const name = within(dialog).getByRole("textbox", { name: "project.goal.field.name" });
      expect(name).toHaveValue("Revenue");
      fireEvent.change(name, { target: { value: "Revenue (k)" } });
      fireEvent.change(within(dialog).getByRole("textbox", { name: "project.goals.target" }), { target: { value: "120" } });
      fireEvent.change(within(dialog).getByRole("textbox", { name: "project.goals.unit" }), { target: { value: "k" } });
      fireEvent.change(within(dialog).getByRole("textbox", { name: "project.goal.field.current" }), { target: { value: "60" } });
      fireEvent.click(within(dialog).getByRole("button", { name: "project.save" }));
      await waitFor(() => expect(mockUpdate).toHaveBeenCalled());
      expect(mockUpdate).toHaveBeenCalledWith("p1", {
        goals: [
          { text: "Ship v1", done: true },
          { text: "Revenue (k)", done: false, target: 120, current: 60, unit: "k", confidence: "on_track" },
        ],
      });
    });

    it("a plain goal can be renamed or given a target from its edit button", async () => {
      project.goals = [{ text: "Ship v1", done: false }];
      renderPage();
      fireEvent.click(screen.getByRole("button", { name: "project.goal.edit: Ship v1" }));
      const dialog = screen.getByRole("dialog", { name: "project.goal.edit" });
      fireEvent.change(within(dialog).getByRole("textbox", { name: "project.goal.field.name" }), { target: { value: "Ship v1.0" } });
      fireEvent.click(within(dialog).getByRole("button", { name: "project.save" }));
      await waitFor(() => expect(mockUpdate).toHaveBeenCalled());
      expect(mockUpdate).toHaveBeenCalledWith("p1", { goals: [{ text: "Ship v1.0", done: false }] });
    });
  });

  it("the notes button works with no notes yet, and shows they are empty", () => {
    renderPage();
    const btn = screen.getByRole("button", { name: "project.content.title" });
    expect(btn).toHaveAttribute("data-has-notes", "false");
    fireEvent.click(btn);
    expect(within(screen.getByRole("dialog")).getByTestId("content-editor").textContent).toBe("edit");
  });

  it("no longer offers saving the project as a template", () => {
    renderPage();
    expect(screen.queryByText("project.saveAsTemplate")).toBeNull();
  });

  it("leads with the same New task button as the Matrix, opening the shared dialog for this project", () => {
    renderPage();
    const buttons = screen.getAllByRole("button", { name: /action\.newTask/ });
    // The toolbar's primary action, plus the empty list's own prompt.
    expect(buttons[0].className).toContain("btn-primary");
    fireEvent.click(buttons[0]);
    expect(mockOpenQuickCreate).toHaveBeenCalledWith({ projectId: "p1" });
    // No second, differently styled "Add task" button in the Tasks header.
    expect(screen.queryByRole("button", { name: "project.tasks.add" })).toBeNull();
  });

  it("shows the tasks before the key goals", () => {
    const { container } = renderPage();
    const headers = Array.from(container.querySelectorAll("[data-section-header]")).map((h) => h.firstElementChild?.textContent);
    expect(headers.indexOf("project.tasks.title")).toBeGreaterThan(-1);
    expect(headers.indexOf("project.tasks.title")).toBeLessThan(headers.indexOf("project.goals.title"));
  });

  it("keeps archive and delete behind the ⋯ menu (colour is edited in the Edit dialog)", () => {
    renderPage();
    expect(screen.queryByText("project.archive")).toBeNull();
    expect(screen.queryByRole("button", { name: "green" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "project.more" }));
    const menu = screen.getByRole("menu", { name: "project.more" });
    expect(within(menu).queryByRole("button", { name: "cyan" })).toBeNull();
    expect(within(menu).getByRole("menuitem", { name: "project.delete" })).toBeInTheDocument();
    // Escape or a click outside closes it.
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "project.more" }));
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("keeps the Stages section hidden until the header toggle opens it", () => {
    const { container } = renderPage();
    const headers = () =>
      Array.from(container.querySelectorAll("[data-section-header]")).map((h) => h.firstElementChild?.textContent);
    expect(headers()).not.toContain("stage.section");
    expect(screen.queryByRole("button", { name: "stage.edit" })).toBeNull();

    const toggle = screen.getByRole("button", { name: "stage.toggle" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(headers().indexOf("stage.section")).toBeGreaterThan(-1);
    expect(headers().indexOf("stage.section")).toBeLessThan(headers().indexOf("project.tasks.title"));
    expect(screen.getByRole("button", { name: "stage.edit" })).toBeInTheDocument();

    fireEvent.click(toggle);
    expect(headers()).not.toContain("stage.section");
  });

  it("offers this project's completed history from the header", () => {
    renderPage();
    const btn = screen.getByRole("button", { name: "history.open" });
    expect(btn).toHaveAttribute("data-project-id", "p1");
  });
});
