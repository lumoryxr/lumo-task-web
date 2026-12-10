import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Task } from "@/types/task";

const { updateTask, createTask, toastError } = vi.hoisted(() => ({
  updateTask: vi.fn(),
  createTask: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("@/api/client", () => ({ api: { updateTask, createTask } }));
vi.mock("@/store/usePetStore", () => ({ usePetStore: { getState: () => ({}) } }));
vi.mock("@/store/useDogStore", () => ({ useDogStore: { getState: () => ({}) }, XP_PER_TASK: 10 }));
vi.mock("@/store/useToastStore", () => ({ toast: { error: toastError, success: vi.fn() } }));
vi.mock("@/i18n/useT", () => ({ t: (k: string) => k }));

import { useTasksStore } from "@/store/useTasksStore";

const TASK: Task = {
  id: "t1", title: { en: "Deal" }, quadrant: "Q2", today: false, week_focus: false, due: null,
  duration: 0, pomos_done: 0, pomos_total: 0, completed: false, value_amount: null, value_currency: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  useTasksStore.setState({ tasks: [TASK] });
});

describe("useTasksStore · a save the server didn't keep is never reported as saved", () => {
  it("a normal save stays quiet", async () => {
    updateTask.mockResolvedValue({ ...TASK, value_amount: 100000, value_currency: "CNY" });
    await useTasksStore.getState().update("t1", { value_amount: 100000, value_currency: "CNY" });
    expect(toastError).not.toHaveBeenCalled();
    expect(useTasksStore.getState().tasks[0].value_amount).toBe(100000);
  });

  it("an update the server answered without the new value fails loudly and names the field", async () => {
    // e.g. an older server that silently drops fields it doesn't know.
    updateTask.mockResolvedValue({ ...TASK });
    await expect(
      useTasksStore.getState().update("t1", { value_amount: 100000, value_currency: "CNY" }),
    ).rejects.toThrow(/value_amount/);
    expect(toastError).toHaveBeenCalledWith("error.save.notKept", expect.stringContaining("task.value"));
    // What the list shows is what the server really has.
    expect(useTasksStore.getState().tasks[0].value_amount).toBeNull();
  });

  it("a create the server answered without a field fails loudly too", async () => {
    createTask.mockImplementation(async () => ({ ...TASK, id: "t2", risk_level: null }));
    await expect(
      useTasksStore.getState().create({ title: { en: "New" }, quadrant: "Q2", risk_level: "high" } as never),
    ).rejects.toThrow(/risk_level/);
    expect(toastError).toHaveBeenCalledWith("error.save.notKept", expect.stringContaining("task.riskLevel"));
  });
});
