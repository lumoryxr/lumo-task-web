import { describe, it, expect } from "vitest";
import { defaultCurrency, formatValue, hasValue, parseValueAmount } from "../taskValue";

describe("task value helpers", () => {
  it("defaults the currency from the language: 中文 → CNY, otherwise USD", () => {
    expect(defaultCurrency("zh")).toBe("CNY");
    expect(defaultCurrency("en")).toBe("USD");
  });

  it("parses what is typed: blank is unset, separators are ignored, cents kept, never negative", () => {
    expect(parseValueAmount("")).toBeNull();
    expect(parseValueAmount("  ")).toBeNull();
    expect(parseValueAmount("abc")).toBeNull();
    expect(parseValueAmount("120000")).toBe(120000);
    expect(parseValueAmount("1,250,000.456")).toBe(1250000.46);
    expect(parseValueAmount("-50")).toBe(0);
    expect(parseValueAmount("9e20")).toBe(1e15);
  });

  it("formats in full for the task view and compactly for lists", () => {
    expect(formatValue(120000, "USD", "en")).toBe("$120,000");
    expect(formatValue(99.5, "USD", "en")).toBe("$99.50");
    expect(formatValue(120000, "USD", "en", { compact: true })).toBe("$120K");
    expect(formatValue(1500000, "CNY", "zh", { compact: true })).toBe("¥150万");
    expect(formatValue(3000, "CNY", "zh")).toBe("¥3,000");
  });

  it("knows whether a task has a value (0 counts)", () => {
    expect(hasValue({})).toBe(false);
    expect(hasValue({ value_amount: null })).toBe(false);
    expect(hasValue({ value_amount: 0 })).toBe(true);
  });
});
