import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act, within } from "@testing-library/react";
import type { Task } from "@/types/task";

vi.mock("@/i18n/useT", () => ({
  useT: () => (k: string) => k,
  useLocaleString: () => (s: { en?: string } | string) => (typeof s === "string" ? s : s?.en ?? ""),
}));
vi.mock("@/store/useAppStore", () => ({ useAppStore: (sel: (s: { locale: string }) => unknown) => sel({ locale: "en" }) }));

const mockComplete = vi.fn(async () => {});
const mockToggle = vi.fn(async () => {});
let mockTasks: Task[] = [];
vi.mock("@/store/useTasksStore", () => {
  const useTasksStore = (sel: (s: unknown) => unknown) =>
    sel({ tasks: mockTasks, complete: mockComplete, toggleSubtask: mockToggle });
  (useTasksStore as unknown as { getState: () => unknown }).getState = () => ({
    fetchAllCompleted: async () => [],
  });
  return { useTasksStore };
});
vi.mock("@/store/usePetStore", () => ({ usePetStore: { getState: () => ({ celebrate: vi.fn() }) } }));

import { FocusOverlay } from "../FocusOverlay";
import { useFocusStore } from "@/store/useFocusStore";

const TASK: Task = {
  id: "t1", title: { en: "Write the report" }, quadrant: "Q1", today: true, week_focus: false, due: null,
  duration: 1, pomos_done: 0, pomos_total: 1, completed: false,
  subtasks: [
    { id: "s1", title: "Outline", completed: true },
    { id: "s2", title: "Draft", completed: false },
  ],
};

let root: HTMLDivElement;

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  mockTasks = [TASK];
  root = document.createElement("div");
  root.id = "root";
  document.body.appendChild(root);
  useFocusStore.setState({ taskId: null });
});

afterEach(() => {
  act(() => useFocusStore.setState({ taskId: null }));
  root.remove();
  vi.useRealTimers();
});

let view: ReturnType<typeof render>;

function open() {
  view = render(<FocusOverlay />, { container: root.appendChild(document.createElement("div")) });
  act(() => useFocusStore.getState().start("t1"));
  return screen.getByRole("dialog", { name: "focus.title" });
}

describe("FocusOverlay", () => {
  it("renders nothing until a focus session is started", () => {
    render(<FocusOverlay />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("covers the whole app as a modal and locks everything behind it", () => {
    const dialog = open();
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog).toHaveTextContent("Write the report");
    expect(root.hasAttribute("inert")).toBe(true);
    expect(root.contains(dialog)).toBe(false); // portalled outside the app
  });

  it("does not close on Escape — only Exit leaves", () => {
    open();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.getByRole("dialog", { name: "focus.title" })).toBeTruthy();
    expect(useFocusStore.getState().taskId).toBe("t1");
  });

  it("exits straight away before the timer has run, and unlocks the app", () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: "focus.exit" }));
    expect(useFocusStore.getState().taskId).toBeNull();
    expect(root.hasAttribute("inert")).toBe(false);
  });

  it("asks before ending a session that is under way", () => {
    open();
    act(() => { vi.advanceTimersByTime(3000); });
    fireEvent.click(screen.getByRole("button", { name: "focus.exit" }));
    const confirm = screen.getByRole("alertdialog");
    expect(useFocusStore.getState().taskId).toBe("t1");
    fireEvent.click(within(confirm).getByText("focus.exit.confirm"));
    expect(useFocusStore.getState().taskId).toBeNull();
  });

  it("marks the task complete and closes", async () => {
    open();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "focus.complete" })); });
    expect(mockComplete).toHaveBeenCalledWith("t1");
    expect(useFocusStore.getState().taskId).toBeNull();
  });

  it("when time is up, offers +5 minutes", () => {
    open();
    act(() => { vi.advanceTimersByTime(61_000); });
    expect(screen.getByText("focus.timesUp")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "focus.extend" }));
    expect(screen.getByTestId("focus-time").textContent).toBe("05:00");
  });

  it("lists the task's subtasks and ticks them off in place", () => {
    open();
    const list = screen.getByRole("list", { name: "focus.subtasks" });
    expect(within(list).getAllByRole("checkbox")).toHaveLength(2);
    fireEvent.click(within(list).getByRole("checkbox", { name: "Draft" }));
    expect(mockToggle).toHaveBeenCalledWith("t1", "s2");
  });

  it("closes by itself if the task disappears (completed or deleted elsewhere)", () => {
    open();
    mockTasks = [];
    view.rerender(<FocusOverlay />); // the tasks store changed
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(useFocusStore.getState().taskId).toBeNull();
  });
});
