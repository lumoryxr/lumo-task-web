import { describe, it, expect } from "vitest";
import { defaultCurrency, formatValue, formatValueTotals, hasValue, parseValueAmount, readValueAmount, valueTotals } from "../taskValue";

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

  it("reads amounts the way people write them: 万 / 亿 / k / M, currency marks, full-width digits", () => {
    expect(parseValueAmount("10万")).toBe(100000);
    expect(parseValueAmount("12.5万")).toBe(125000);
    expect(parseValueAmount("1.5亿")).toBe(150000000);
    expect(parseValueAmount("3千")).toBe(3000);
    expect(parseValueAmount("2百万")).toBe(2000000);
    expect(parseValueAmount("10万元")).toBe(100000);
    expect(parseValueAmount("30k")).toBe(30000);
    expect(parseValueAmount("30K")).toBe(30000);
    expect(parseValueAmount("2M")).toBe(2000000);
    expect(parseValueAmount("1.2bn")).toBe(1200000000);
    expect(parseValueAmount("5w")).toBe(50000);
    expect(parseValueAmount("￥5,000")).toBe(5000);
    expect(parseValueAmount("$1,200.50")).toBe(1200.5);
    expect(parseValueAmount("HK$800")).toBe(800);
    expect(parseValueAmount("USD 900")).toBe(900);
    expect(parseValueAmount("１００")).toBe(100);
    expect(parseValueAmount("１２．５万")).toBe(125000);
  });

  it("tells blank (clear the value) apart from unreadable (never silently saved as empty)", () => {
    expect(readValueAmount("")).toEqual({ amount: null, unreadable: false });
    expect(readValueAmount("120,000")).toEqual({ amount: 120000, unreadable: false });
    expect(readValueAmount("abc")).toEqual({ amount: null, unreadable: true });
    expect(readValueAmount("10万x")).toEqual({ amount: null, unreadable: true });
    expect(readValueAmount("1.2.3")).toEqual({ amount: null, unreadable: true });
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

