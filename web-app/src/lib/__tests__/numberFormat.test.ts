import { describe, it, expect } from "vitest";
import { caretAfterRegroup, formatNumber, groupDigits, parseGroupedNumber } from "../numberFormat";

describe("number formatting", () => {
  it("groups thousands for display, in either language", () => {
    expect(formatNumber(1234567, "en")).toBe("1,234,567");
    expect(formatNumber(1234567, "zh")).toBe("1,234,567");
    expect(formatNumber(999, "en")).toBe("999");
    expect(formatNumber(2500.5, "en")).toBe("2,500.5");
    expect(formatNumber(-12000, "en")).toBe("-12,000");
  });

  it("regroups a plain number as it is typed, keeping the decimals as typed", () => {
    expect(groupDigits("1234")).toBe("1,234");
    expect(groupDigits("1234567.5")).toBe("1,234,567.5");
    expect(groupDigits("12,34")).toBe("1,234");
    expect(groupDigits("1000.")).toBe("1,000.");
    expect(groupDigits("0.50")).toBe("0.50");
    expect(groupDigits("-12000")).toBe("-12,000");
    expect(groupDigits("")).toBe("");
  });

  it("leaves anything that isn't a plain number alone (units, symbols, words)", () => {
    expect(groupDigits("10万")).toBe("10万");
    expect(groupDigits("30k")).toBe("30k");
    expect(groupDigits("¥5000")).toBe("¥5000");
    expect(groupDigits("abc")).toBe("abc");
  });

  it("keeps the caret after the same digit when commas move", () => {
    // "123|4" → "1,23|4"
    expect(caretAfterRegroup("1234", 3, "1,234")).toBe(4);
    // typing the 4th digit at the end: "123|" + "4" → "1,234|"
    expect(caretAfterRegroup("1234", 4, "1,234")).toBe(5);
    // deleting a digit: "1,23|4" → "234" is not what happens; "1,2|4" → "124"
    expect(caretAfterRegroup("1,24", 3, "124")).toBe(2);
    expect(caretAfterRegroup("", 0, "")).toBe(0);
  });

  it("reads a grouped number back, and says when it can't", () => {
    expect(parseGroupedNumber("1,234,567.5")).toBe(1234567.5);
    expect(parseGroupedNumber(" 42 ")).toBe(42);
    expect(parseGroupedNumber("１，０００")).toBe(1000); // full-width input
    expect(parseGroupedNumber("")).toBeNull();
    expect(Number.isNaN(parseGroupedNumber("12abc"))).toBe(true);
  });
});
