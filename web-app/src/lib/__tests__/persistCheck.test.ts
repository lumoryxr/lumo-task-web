import { describe, it, expect } from "vitest";
import { TASK_KEPT_FIELDS, unpersistedFields } from "../persistCheck";

describe("unpersistedFields — what was sent but not kept", () => {
  it("is empty when the saved copy shows every field that was sent", () => {
    expect(
      unpersistedFields(
        { value_amount: 100000, value_currency: "CNY", success_rate: null },
        { value_amount: 100000, value_currency: "CNY", success_rate: null, title: "x" },
        TASK_KEPT_FIELDS,
      ),
    ).toEqual([]);
  });

  it("names a field the server dropped (e.g. an older server that doesn't know it)", () => {
    expect(
      unpersistedFields(
        { value_amount: 100000, value_currency: "CNY", quadrant: "Q1" },
        { value_amount: null, value_currency: null, quadrant: "Q1" },
        TASK_KEPT_FIELDS,
      ),
    ).toEqual(["value_amount", "value_currency"]);
  });

  it("treats a missing field in the answer as empty (sent empty → fine, sent a value → dropped)", () => {
    expect(unpersistedFields({ risk_level: null }, {}, TASK_KEPT_FIELDS)).toEqual([]);
    expect(unpersistedFields({ risk_level: "high" }, {}, TASK_KEPT_FIELDS)).toEqual(["risk_level"]);
  });

  it("ignores fields that weren't sent, and fields outside the checked list", () => {
    expect(unpersistedFields({}, { value_amount: 5 }, TASK_KEPT_FIELDS)).toEqual([]);
    expect(unpersistedFields({ title: { en: "a" } }, { title: { en: "b" } }, TASK_KEPT_FIELDS)).toEqual([]);
  });

  it("checks the task fields the server stores exactly as sent", () => {
    expect([...TASK_KEPT_FIELDS].sort()).toEqual(
      ["duration", "progress", "project_id", "quadrant", "recurrence", "risk_level", "success_rate", "value_amount", "value_currency"],
    );
  });
});
