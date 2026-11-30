import { describe, it, expect, beforeEach } from "vitest";
import { purgeRetiredStorage, RETIRED_STORAGE_KEYS } from "../retiredStorage";

describe("purgeRetiredStorage", () => {
  beforeEach(() => localStorage.clear());

  it("removes data left behind by removed features (the imported calendar)", () => {
    localStorage.setItem("lumo-imported-calendar", JSON.stringify({ state: { events: [{ id: "e1", subject: "Dentist" }] } }));
    localStorage.setItem("lumo.app.v1", "keep");
    purgeRetiredStorage();
    expect(localStorage.getItem("lumo-imported-calendar")).toBeNull();
    expect(localStorage.getItem("lumo.app.v1")).toBe("keep");
    expect(RETIRED_STORAGE_KEYS).toContain("lumo-imported-calendar");
  });

  it("never throws when storage is unavailable", () => {
    const broken = { removeItem: () => { throw new Error("denied"); } } as unknown as Storage;
    expect(() => purgeRetiredStorage(broken)).not.toThrow();
  });
});
