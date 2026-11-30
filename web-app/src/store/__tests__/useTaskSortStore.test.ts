import { describe, it, expect, beforeEach } from "vitest";
import { useTaskSortStore, sortScope } from "../useTaskSortStore";

describe("useTaskSortStore", () => {
  beforeEach(() => {
    localStorage.clear();
    useTaskSortStore.setState({ sorts: {} });
  });

  it("every group starts in manual order", () => {
    expect(useTaskSortStore.getState().get(sortScope("p1", "sec_a"))).toEqual({ key: "manual", dir: "asc" });
  });

  it("keeps a separate choice per project group", () => {
    const { setKey } = useTaskSortStore.getState();
    setKey(sortScope("p1", "sec_a"), "successRate");
    setKey(sortScope("p1", null), "name");
    const s = useTaskSortStore.getState();
    expect(s.get(sortScope("p1", "sec_a"))).toEqual({ key: "successRate", dir: "desc" });
    expect(s.get(sortScope("p1", null))).toEqual({ key: "name", dir: "asc" });
    expect(s.get(sortScope("p2", "sec_a"))).toEqual({ key: "manual", dir: "asc" });
  });

  it("picking a key starts in its natural direction; the direction can then be flipped", () => {
    const scope = sortScope("p1", "sec_a");
    useTaskSortStore.getState().setKey(scope, "due");
    expect(useTaskSortStore.getState().get(scope).dir).toBe("asc");
    useTaskSortStore.getState().setDir(scope, "desc");
    expect(useTaskSortStore.getState().get(scope)).toEqual({ key: "due", dir: "desc" });
  });

  it("going back to manual forgets the choice", () => {
    const scope = sortScope("p1", "sec_a");
    useTaskSortStore.getState().setKey(scope, "risk");
    useTaskSortStore.getState().setKey(scope, "manual");
    expect(useTaskSortStore.getState().sorts).toEqual({});
  });

  it("is kept in browser storage", () => {
    useTaskSortStore.getState().setKey(sortScope("p1", "sec_a"), "progress");
    expect(localStorage.getItem("lumo.taskSort.v1")).toContain("progress");
  });
});
