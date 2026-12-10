import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Task } from "@/types/task";

const { getTask } = vi.hoisted(() => ({ getTask: vi.fn() }));

vi.mock("@/api/client", () => ({ api: { getTask } }));
vi.mock("@/store/usePetStore", () => ({ usePetStore: { getState: () => ({ celebrate: vi.fn(), react: vi.fn(), recordCompletion: vi.fn(), species: "dog" }) } }));
vi.mock("@/store/useDogStore", () => ({ useDogStore: { getState: () => ({ addXP: vi.fn() }) }, XP_PER_TASK: 10 }));
vi.mock("@/store/useToastStore", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/i18n/useT", () => ({ t: (k: string) => k }));

import { useTasksStore } from "@/store/useTasksStore";

const stub = (id: string) => ({ id, completed: true }) as Task;

describe("useTasksStore.fetchTasks", () => {
  beforeEach(() => {
    getTask.mockReset();
    getTask.mockImplementation(async (id: string) => stub(id));
  });

  it("fetches each task once and returns them in order", async () => {
    const got = await useTasksStore.getState().fetchTasks(["a", "b", "a"]);
    expect(got.map((t) => t.id)).toEqual(["a", "b"]);
    expect(getTask).toHaveBeenCalledTimes(2);
  });

  it("skips tasks that fail to load instead of failing the whole batch", async () => {
    getTask.mockImplementation(async (id: string) => {
      if (id === "gone") throw new Error("404");
      return stub(id);
    });
    const got = await useTasksStore.getState().fetchTasks(["a", "gone", "c"]);
    expect(got.map((t) => t.id)).toEqual(["a", "c"]);
  });

  it("is bounded so a huge list can't flood the API", async () => {
    const ids = Array.from({ length: 80 }, (_, i) => `t${i}`);
    const got = await useTasksStore.getState().fetchTasks(ids);
    expect(got).toHaveLength(50);
    expect(getTask).toHaveBeenCalledTimes(50);
  });
});
