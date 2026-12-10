import type { Locale } from "@/types/task";

/**
 * Numbers as people read them: thousands grouped with commas ("1,234,567"),
 * both on screen and in the fields where they are typed.
 */

/** A number for display, thousands grouped ("1,234,567", "2,500.5"). */
export function formatNumber(n: number, locale: Locale | string, maximumFractionDigits = 2): string {
  return new Intl.NumberFormat(locale === "zh" ? "zh-CN" : "en-US", { maximumFractionDigits }).format(n);
}

/** A plain number as typed: optional minus, digits (commas anywhere), optional decimals. */
const PLAIN = /^(-?)([\d,]*)(\.\d*)?$/;

/**
 * Regroup a number while it is being typed ("1234567.5" → "1,234,567.5").
 * The decimals stay exactly as typed ("1000." and "0.50" survive), and
 * anything that isn't a plain number ("10万", "30k", "¥5000") is left alone.
 */
export function groupDigits(raw: string): string {
  const m = PLAIN.exec(raw);
  if (!m) return raw;
  const [, sign, intPart, frac = ""] = m;
  const digits = intPart.replace(/,/g, "");
  return `${sign}${digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}${frac}`;
}

/**
 * Where the caret belongs after regrouping: after the same number of
 * non-comma characters as before, so typing and deleting never make it jump.
 */
export function caretAfterRegroup(before: string, caret: number, after: string): number {
  let wanted = 0;
  for (let i = 0; i < caret && i < before.length; i++) if (before[i] !== ",") wanted++;
  if (wanted === 0) return 0;
  let seen = 0;
  for (let i = 0; i < after.length; i++) {
    if (after[i] !== ",") seen++;
    if (seen === wanted) return i + 1;
  }
  return after.length;
}

/**
 * A typed number read back: commas, spaces and full-width digits are fine.
 * `null` when blank; `NaN` when it isn't a number (callers must not treat that
 * as blank — that is how a typed value silently disappears).
 */
export function parseGroupedNumber(raw: string): number | null {
  const cleaned = raw.normalize("NFKC").replace(/[\s,_]/g, "");
  if (cleaned === "") return null;
  return Number(cleaned);
}
