import { describe, it, expect } from "vitest";
import { defaultCurrency, formatValue, formatValueTotals, hasValue, parseValueAmount, valueTotals } from "../taskValue";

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

  it("totals values per currency (never adding different currencies), largest first", () => {
    const totals = valueTotals([
      { value_amount: 1000, value_currency: "USD" },
      { value_amount: null, value_currency: null },
      { value_amount: 300000, value_currency: "CNY" },
      { value_amount: 250.5, value_currency: "USD" },
      { value_amount: 0, value_currency: "CNY" },
    ]);
    expect(totals).toEqual([
      { currency: "CNY", amount: 300000, count: 2 },
      { currency: "USD", amount: 1250.5, count: 2 },
    ]);
    expect(valueTotals([{ value_amount: null }])).toEqual([]);
  });

  it("formats totals compactly, one per currency", () => {
    expect(formatValueTotals([{ currency: "USD", amount: 121000, count: 3 }], "en")).toBe("$121K");
    expect(formatValueTotals([{ currency: "CNY", amount: 300000, count: 1 }, { currency: "USD", amount: 1250, count: 2 }], "zh")).toBe("¥30万 · $1250");
  });
});

