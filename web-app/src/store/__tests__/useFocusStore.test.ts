import { describe, it, expect, beforeEach } from "vitest";
import { useFocusStore } from "../useFocusStore";

describe("useFocusStore", () => {
  beforeEach(() => useFocusStore.setState({ taskId: null }));

  it("starts a focus session on a task and exits it", () => {
    useFocusStore.getState().start("t1");
    expect(useFocusStore.getState().taskId).toBe("t1");
    useFocusStore.getState().exit();
    expect(useFocusStore.getState().taskId).toBeNull();
  });
});
