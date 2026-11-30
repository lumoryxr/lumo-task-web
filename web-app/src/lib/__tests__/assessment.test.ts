import { describe, it, expect } from "vitest";
import { parseSuccessRate, riskColor, successTone, successColor, hasAssessment } from "../assessment";

describe("assessment helpers", () => {
  it("parses a typed success rate into a whole 0..100, or null when blank", () => {
    expect(parseSuccessRate("")).toBeNull();
    expect(parseSuccessRate("  ")).toBeNull();
    expect(parseSuccessRate("abc")).toBeNull();
    expect(parseSuccessRate("70")).toBe(70);
    expect(parseSuccessRate("72.6")).toBe(73);
    expect(parseSuccessRate("150")).toBe(100);
    expect(parseSuccessRate("-5")).toBe(0);
  });

  it("grades a success rate: 70+ likely, 40–69 uncertain, under 40 unlikely", () => {
    expect(successTone(100)).toBe("high");
    expect(successTone(70)).toBe("high");
    expect(successTone(69)).toBe("mid");
    expect(successTone(40)).toBe("mid");
    expect(successTone(39)).toBe("low");
    expect(successTone(0)).toBe("low");
  });

  it("colours come from theme tokens: green is good, amber is caution, red is danger", () => {
    expect(successColor(80)).toBe("var(--status-success)");
    expect(successColor(50)).toBe("var(--status-warning)");
    expect(successColor(10)).toBe("var(--status-urgent)");
    expect(riskColor("low")).toBe("var(--status-success)");
    expect(riskColor("medium")).toBe("var(--status-warning)");
    expect(riskColor("high")).toBe("var(--status-urgent)");
  });

  it("knows whether a task has either value set (0% counts as set)", () => {
    expect(hasAssessment({})).toBe(false);
    expect(hasAssessment({ success_rate: null, risk_level: null })).toBe(false);
    expect(hasAssessment({ success_rate: 0 })).toBe(true);
    expect(hasAssessment({ risk_level: "low" })).toBe(true);
  });
});
