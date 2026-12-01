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

/** What the amount field holds as a number (cents kept), or null when blank/unreadable. */
export function parseValueAmount(input: string): number | null {
  const cleaned = input.replace(/[\s,，_]/g, "");
  if (cleaned === "") return null;
  const n = Number(cleaned);
  if (!Number.isFinite(n)) return n === Infinity ? MAX_TASK_VALUE : null;
  const clamped = Math.min(MAX_TASK_VALUE, Math.max(0, n));
  return Math.round(clamped * 100) / 100;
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
