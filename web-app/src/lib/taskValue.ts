import { MAX_TASK_VALUE, type Task, type TaskValueCurrency } from "@/types/task";
import type { Locale } from "@/types/task";

/**
 * A task's value (价值 / 空间): what finishing it is worth in money, or the size
 * of the opportunity it opens — an amount plus its currency.
 */

/** The currency a new value starts in: 人民币 for Chinese, US dollars otherwise. */
export function defaultCurrency(locale: Locale | string): TaskValueCurrency {
  return locale === "zh" ? "CNY" : "USD";
}

/** Multipliers for the units people write amounts with (longest first when matching). */
const UNITS: Record<string, number> = {
  "万亿": 1e12, "千万": 1e7, "百万": 1e6, "亿": 1e8, "万": 1e4, "千": 1e3,
  bn: 1e9, b: 1e9, mm: 1e6, m: 1e6, k: 1e3, w: 1e4,
};
const CURRENCY_MARK = "(?:us\\$|hk\\$|rmb|cny|usd|eur|jpy|gbp|hkd|[¥$€£])";
const LEADING_MARK = new RegExp(`^${CURRENCY_MARK}`);
const TRAILING_MARK = new RegExp(`(?:元|块|${CURRENCY_MARK})$`);
const AMOUNT = /^(\d+\.?\d*|\.\d+)(?:e([+-]?\d+))?(万亿|千万|百万|亿|万|千|bn|mm|k|w|m|b)?$/;

/** What was typed in the amount field, read. */
export interface ReadAmount {
  /** The amount (cents kept), or null when blank or unreadable. */
  amount: number | null;
  /** Something was typed that isn't an amount — it must not be saved as "no value". */
  unreadable: boolean;
}

/**
 * Read the amount field the way people write money: "120,000", "12.5万",
 * "1.5亿", "30k", "2M", "￥5,000", "$1,200.50", full-width "１００". Blank
 * means "not estimated"; anything else that can't be read is reported as
 * unreadable rather than quietly treated as blank.
 */
export function readValueAmount(input: string): ReadAmount {
  let s = input.normalize("NFKC").replace(/[\s,_]/g, "").toLowerCase();
  if (s === "") return { amount: null, unreadable: false };
  let negative = false;
  if (s.startsWith("-")) { negative = true; s = s.slice(1); }
  s = s.replace(LEADING_MARK, "").replace(TRAILING_MARK, "");
  if (s.startsWith("-")) { negative = true; s = s.slice(1); }
  const m = AMOUNT.exec(s);
  if (!m) return { amount: null, unreadable: true };
  const [, digits, exp, unit] = m;
  const n = Number(digits) * 10 ** Number(exp ?? 0) * (unit ? UNITS[unit] : 1);
  if (Number.isNaN(n)) return { amount: null, unreadable: true };
  if (negative) return { amount: 0, unreadable: false };
  const clamped = Math.min(MAX_TASK_VALUE, n);
  return { amount: Math.round(clamped * 100) / 100, unreadable: false };
}

/** What the amount field holds as a number (cents kept), or null when blank/unreadable. */
export function parseValueAmount(input: string): number | null {
  return readValueAmount(input).amount;
}

/**
 * The amount as money in the user's language: in full for the task view
 * ("$120,000", "¥3,000"), compact for lists and cards ("$120K", "¥150万").
 * Cents show only when there are any.
 */
export function formatValue(
  amount: number,
  currency: TaskValueCurrency,
  locale: Locale | string,
  { compact = false }: { compact?: boolean } = {},
): string {
  const tag = locale === "zh" ? "zh-CN" : "en-US";
  const hasCents = !compact && Math.round(amount * 100) % 100 !== 0;
  return new Intl.NumberFormat(tag, {
    style: "currency",
    currency,
    currencyDisplay: "narrowSymbol",
    notation: compact ? "compact" : "standard",
    minimumFractionDigits: hasCents ? 2 : 0,
    maximumFractionDigits: compact ? 1 : hasCents ? 2 : 0,
  }).format(amount);
}

/** Whether the task has a value to show (0 counts). */
export function hasValue(task: Pick<Task, "value_amount">): boolean {
  return typeof task.value_amount === "number";
}

/** One currency's total across some tasks. */
export interface ValueTotal {
  currency: TaskValueCurrency;
  amount: number;
  /** How many tasks carry a value in this currency. */
  count: number;
}

/**
 * Sum of the tasks' values, one total per currency (amounts in different
 * currencies are never added together), largest amount first.
 */
export function valueTotals(tasks: ReadonlyArray<Pick<Task, "value_amount" | "value_currency">>): ValueTotal[] {
  const by = new Map<TaskValueCurrency, ValueTotal>();
  for (const t of tasks) {
    if (typeof t.value_amount !== "number" || !t.value_currency) continue;
    const cur = by.get(t.value_currency) ?? { currency: t.value_currency, amount: 0, count: 0 };
    cur.amount = Math.round((cur.amount + t.value_amount) * 100) / 100;
    cur.count += 1;
    by.set(t.value_currency, cur);
  }
  return [...by.values()].sort((a, b) => b.amount - a.amount);
}

/** Totals as one short line, e.g. "¥30万 · $1.3K". */
export function formatValueTotals(totals: ValueTotal[], locale: Locale | string): string {
  return totals.map((x) => formatValue(x.amount, x.currency, locale, { compact: true })).join(" · ");
}
