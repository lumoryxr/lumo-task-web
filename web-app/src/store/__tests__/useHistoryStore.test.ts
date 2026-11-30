import { describe, it, expect, vi, beforeEach } from "vitest";

const { listCompletedPage, reopen, getTask } = vi.hoisted(() => ({
  listCompletedPage: vi.fn(),
  reopen: vi.fn(),
  getTask: vi.fn(),
}));

vi.mock("@/api/client", () => ({ api: { listCompletedPage, getTask } }));
vi.mock("@/store/useTasksStore", () => ({ useTasksStore: { getState: () => ({ reopen }) } }));
vi.mock("@/store/useToastStore", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/i18n/useT", () => ({ t: (k: string) => k }));

import { useHistoryStore } from "@/store/useHistoryStore";

const entry = (id: string) => ({ id, title: { en: id }, duration: 0, completedAt: "2026-11-20T10:00:00Z", subtasks: [] });

beforeEach(() => {
  vi.clearAllMocks();
  useHistoryStore.setState({ projectId: null, entries: [], nextCursor: null, loaded: false, loading: false, loadingMore: false, error: false });
});

describe("useHistoryStore", () => {
  it("loads the first page", async () => {
    listCompletedPage.mockResolvedValueOnce({ entries: [entry("a"), entry("b")], nextCursor: "c1" });
    await useHistoryStore.getState().load();
    const s = useHistoryStore.getState();
    expect(s.entries.map((e) => e.id)).toEqual(["a", "b"]);
    expect(s.nextCursor).toBe("c1");
    expect(s.loaded).toBe(true);
    expect(listCompletedPage).toHaveBeenCalledWith(undefined, 50, undefined);
  });

  it("appends the next page with the cursor, and stops at the end", async () => {
    listCompletedPage.mockResolvedValueOnce({ entries: [entry("a")], nextCursor: "c1" });
    await useHistoryStore.getState().load();
    listCompletedPage.mockResolvedValueOnce({ entries: [entry("b")], nextCursor: null });
    await useHistoryStore.getState().loadMore();
    expect(listCompletedPage).toHaveBeenLastCalledWith("c1", 50, undefined);
    expect(useHistoryStore.getState().entries.map((e) => e.id)).toEqual(["a", "b"]);
    await useHistoryStore.getState().loadMore();
    expect(listCompletedPage).toHaveBeenCalledTimes(2);
  });

  it("flags an error instead of throwing when loading fails", async () => {
    listCompletedPage.mockRejectedValueOnce(new Error("offline"));
    await useHistoryStore.getState().load();
    expect(useHistoryStore.getState().error).toBe(true);
    expect(useHistoryStore.getState().loading).toBe(false);
  });

  it("reopening an entry restores the task and drops it from history", async () => {
    listCompletedPage.mockResolvedValueOnce({ entries: [entry("a"), entry("b")], nextCursor: null });
    await useHistoryStore.getState().load();
    reopen.mockResolvedValueOnce(undefined);
    await useHistoryStore.getState().reopen("a");
    expect(reopen).toHaveBeenCalledWith("a");
    expect(useHistoryStore.getState().entries.map((e) => e.id)).toEqual(["b"]);
  });

  it("keeps the entry when reopening fails", async () => {
    listCompletedPage.mockResolvedValueOnce({ entries: [entry("a")], nextCursor: null });
    await useHistoryStore.getState().load();
    reopen.mockRejectedValueOnce(new Error("nope"));
    await useHistoryStore.getState().reopen("a");
    expect(useHistoryStore.getState().entries.map((e) => e.id)).toEqual(["a"]);
  });

  it("scopes loading and paging to one project", async () => {
    listCompletedPage.mockResolvedValueOnce({ entries: [entry("a")], nextCursor: "c1" });
    await useHistoryStore.getState().load("p1");
    expect(listCompletedPage).toHaveBeenCalledWith(undefined, 50, "p1");
    expect(useHistoryStore.getState().projectId).toBe("p1");
    listCompletedPage.mockResolvedValueOnce({ entries: [entry("b")], nextCursor: null });
    await useHistoryStore.getState().loadMore();
    expect(listCompletedPage).toHaveBeenLastCalledWith("c1", 50, "p1");
  });

  it("drops another project's entries at once when switching projects", async () => {
    listCompletedPage.mockResolvedValueOnce({ entries: [entry("a")], nextCursor: null });
    await useHistoryStore.getState().load("p1");
    let resolve!: (v: unknown) => void;
    listCompletedPage.mockReturnValueOnce(new Promise((r) => { resolve = r; }));
    const pending = useHistoryStore.getState().load("p2");
    expect(useHistoryStore.getState().entries).toEqual([]);
    expect(useHistoryStore.getState().loaded).toBe(false);
    resolve({ entries: [entry("z")], nextCursor: null });
    await pending;
    expect(useHistoryStore.getState().entries.map((e) => e.id)).toEqual(["z"]);
  });

  it("ignores a stale response that lands after a newer load", async () => {
    let resolveOld!: (v: unknown) => void;
    listCompletedPage.mockReturnValueOnce(new Promise((r) => { resolveOld = r; }));
    const first = useHistoryStore.getState().load("p1");
    listCompletedPage.mockResolvedValueOnce({ entries: [entry("new")], nextCursor: null });
    await useHistoryStore.getState().load("p2");
    resolveOld({ entries: [entry("old")], nextCursor: null });
    await first;
    expect(useHistoryStore.getState().entries.map((e) => e.id)).toEqual(["new"]);
    expect(useHistoryStore.getState().projectId).toBe("p2");
  });
});

describe("useHistoryStore · fetchTask", () => {
  it("returns the original task behind a history entry, or null when it's gone", async () => {
    getTask.mockResolvedValueOnce({ id: "t1" } as never);
    await expect(useHistoryStore.getState().fetchTask("t1")).resolves.toEqual({ id: "t1" });
    getTask.mockRejectedValueOnce(new Error("404"));
    await expect(useHistoryStore.getState().fetchTask("gone")).resolves.toBeNull();
  });
});
