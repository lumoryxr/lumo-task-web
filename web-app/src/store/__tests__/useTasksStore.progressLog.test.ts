import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Task, TaskProgressNote } from "@/types/task";

const { updateTask, addProgressNote, editProgressNote, deleteProgressNote } = vi.hoisted(() => ({
  updateTask: vi.fn(),
  addProgressNote: vi.fn(),
  editProgressNote: vi.fn(),
  deleteProgressNote: vi.fn(),
}));

vi.mock("@/api/client", () => ({ api: { updateTask, addProgressNote, editProgressNote, deleteProgressNote } }));
vi.mock("@/store/usePetStore", () => ({ usePetStore: { getState: () => ({}) } }));
vi.mock("@/store/useDogStore", () => ({ useDogStore: { getState: () => ({}) }, XP_PER_TASK: 10 }));
vi.mock("@/store/useToastStore", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/i18n/useT", () => ({ t: (k: string) => k }));

import { useTasksStore } from "@/store/useTasksStore";

const OLD: TaskProgressNote = { id: "pn_old", date: "2026-11-20", text: "Collected data", created_at: "2026-11-20T09:00:00.000Z" };
const TASK: Task = {
  id: "t1", title: { en: "x" }, quadrant: "Q2", today: false, week_focus: false, due: null,
  duration: 0, pomos_done: 0, pomos_total: 0, completed: false, progress_log: [OLD],
};

const log = () => useTasksStore.getState().tasks[0].progress_log ?? [];
/** What the server answers: the task with its stored notes. */
const serverTask = (progress_log: TaskProgressNote[]): Task => ({ ...TASK, progress_log });

beforeEach(() => {
  vi.clearAllMocks();
  useTasksStore.setState({ tasks: [TASK] });
});

describe("useTasksStore · progress notes are saved one at a time", () => {
  it("adds a note (trimmed) at once and saves just that note, never the whole list", async () => {
    addProgressNote.mockImplementation(async (_id: string, n: { id: string; date: string; text: string }) =>
      serverTask([OLD, { ...n, created_at: "2026-11-21T08:00:00.000Z" }]),
    );
    const pending = useTasksStore.getState().addProgressNote("t1", { date: "2026-11-21", text: "  Wrote the summary  " });
    expect(log()).toHaveLength(2);
    const added = log()[1];
    expect(added).toMatchObject({ date: "2026-11-21", text: "Wrote the summary" });
    expect(added.id).toMatch(/^pn_/);
    await pending;
    expect(addProgressNote).toHaveBeenCalledWith("t1", { id: added.id, date: "2026-11-21", text: "Wrote the summary" });
    expect(updateTask).not.toHaveBeenCalled();
    // The server's copy (with its timestamp) replaces the optimistic one.
    expect(log()[1].created_at).toBe("2026-11-21T08:00:00.000Z");
  });

  it("ignores a blank note", async () => {
    await useTasksStore.getState().addProgressNote("t1", { date: "2026-11-21", text: "   " });
    expect(addProgressNote).not.toHaveBeenCalled();
    expect(log()).toHaveLength(1);
  });

  it("edits one note through its own call and marks it edited", async () => {
    editProgressNote.mockResolvedValue(serverTask([{ ...OLD, date: "2026-11-19", text: "Collected all the data", edited_at: "2026-11-21T08:00:00.000Z" }]));
    const pending = useTasksStore.getState().editProgressNote("t1", "pn_old", { date: "2026-11-19", text: "Collected all the data" });
    expect(log()[0]).toMatchObject({ id: "pn_old", date: "2026-11-19", text: "Collected all the data", created_at: OLD.created_at });
    expect(log()[0].edited_at).toBeTruthy();
    await pending;
    expect(editProgressNote).toHaveBeenCalledWith("t1", "pn_old", { date: "2026-11-19", text: "Collected all the data" });
    expect(updateTask).not.toHaveBeenCalled();
  });

  it("deletes one note through its own call", async () => {
    deleteProgressNote.mockResolvedValue(serverTask([]));
    await useTasksStore.getState().deleteProgressNote("t1", "pn_old");
    expect(log()).toEqual([]);
    expect(deleteProgressNote).toHaveBeenCalledWith("t1", "pn_old");
  });

  it("rolls back only the failed note when a save fails", async () => {
    addProgressNote.mockRejectedValue(new Error("offline"));
    await expect(
      useTasksStore.getState().addProgressNote("t1", { date: "2026-11-21", text: "Lost?" }),
    ).rejects.toThrow();
    expect(log()).toEqual([OLD]);

    editProgressNote.mockRejectedValue(new Error("offline"));
    await expect(useTasksStore.getState().editProgressNote("t1", "pn_old", { date: "2026-11-20", text: "changed" })).rejects.toThrow();
    expect(log()).toEqual([OLD]);

    deleteProgressNote.mockRejectedValue(new Error("offline"));
    await expect(useTasksStore.getState().deleteProgressNote("t1", "pn_old")).rejects.toThrow();
    expect(log()).toEqual([OLD]);
  });
});

describe("useTasksStore · editing a task never touches its progress notes", () => {
  it("a task update keeps the notes already shown, even if the answer arrives without them", async () => {
    // e.g. a note was added while the edit was in flight
    updateTask.mockResolvedValue({ ...TASK, title: { en: "renamed" }, progress_log: [] });
    await useTasksStore.getState().update("t1", { title: { en: "renamed" } });
    expect(useTasksStore.getState().tasks[0].title.en).toBe("renamed");
    expect(log()).toEqual([OLD]);
    expect(updateTask.mock.calls[0][1]).not.toHaveProperty("progress_log");
  });
});
