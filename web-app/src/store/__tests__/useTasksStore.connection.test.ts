import { describe, it, expect, vi, beforeEach } from "vitest";

const { listTasks, listCompletedToday } = vi.hoisted(() => ({
  listTasks: vi.fn(async (): Promise<any[]> => []),
  listCompletedToday: vi.fn(async (): Promise<any[]> => []),
}));

vi.mock("@/api/client", () => ({ api: { listTasks, listCompletedToday } }));
vi.mock("@/store/useToastStore", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));
vi.mock("@/i18n/useT", () => ({ t: (k: string) => k }));

import { useTasksStore } from "@/store/useTasksStore";
import { toast } from "@/store/useToastStore";

function named(name: string, message = "x"): Error {
  const e = new Error(message);
  e.name = name;
  return e;
}

beforeEach(() => {
  vi.clearAllMocks();
  useTasksStore.getState().clear();
});

describe("useTasksStore.load and the connection notice", () => {
  it("marks loadedOnce after a successful load, and clear() resets it", async () => {
    expect(useTasksStore.getState().loadedOnce).toBe(false);
    await useTasksStore.getState().load();
    expect(useTasksStore.getState().loadedOnce).toBe(true);
    useTasksStore.getState().clear();
    expect(useTasksStore.getState().loadedOnce).toBe(false);
  });

  it.each([
    ["network failure", named("ConnectionError", "无法连接到服务器")],
    ["timeout", named("RequestTimeoutError", "请求超时")],
    ["gateway error", Object.assign(named("ApiError", "Bad Gateway"), { status: 502 })],
  ])("no error toast for a %s (the connection notice covers it)", async (_label, err) => {
    listTasks.mockRejectedValueOnce(err);
    await useTasksStore.getState().load();
    expect(toast.error).not.toHaveBeenCalled();
    expect(useTasksStore.getState().loadedOnce).toBe(false);
  });

  it("still toasts a real app error", async () => {
    listTasks.mockRejectedValueOnce(Object.assign(named("ApiError", "boom"), { status: 500 }));
    await useTasksStore.getState().load();
    expect(toast.error).toHaveBeenCalledTimes(1);
  });
});
