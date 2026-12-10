import { useEffect, useId, useRef, useState } from "react";
import { useT } from "@/i18n/useT";
import { useAppStore } from "@/store/useAppStore";
import { defaultCurrency, formatValue, readValueAmount } from "@/lib/taskValue";
import { groupDigits } from "@/lib/numberFormat";
import { GroupedNumberInput } from "@/components/GroupedNumberInput";
import { TASK_VALUE_CURRENCIES, type TaskValueCurrency } from "@/types/task";
import { FieldAction, FieldLabel } from "./FieldLabel";

const SYMBOL: Record<TaskValueCurrency, string> = { CNY: "¥", USD: "$", EUR: "€", JPY: "¥", GBP: "£", HKD: "HK$" };

/** Digits only (grouped or not) — anything else ("10万", "30k") earns a "saves as" preview. */
const PLAIN_NUMBER = /^-?[\d,]*\.?\d*$/;

const shown = (amount: number | null) => (amount === null ? "" : groupDigits(String(amount)));

/**
 * 价值 / 空间 — what finishing the task is worth, or the size of the
 * opportunity: an amount (blank = not estimated) and its currency, which
 * defaults from the language the first time an amount is typed.
 *
 * The amount is shown with thousands grouped and can be typed the way people
 * write money ("12.5万", "30k", "￥5,000"). Text that can't be read is flagged
 * and reported through `onValidityChange` so the form refuses to save — it is
 * never quietly saved as "no value".
 */
export function ValueField({
  amount,
  currency,
  onChange,
  onValidityChange,
}: {
  amount: number | null;
  currency: TaskValueCurrency | null;
  onChange: (amount: number | null, currency: TaskValueCurrency | null) => void;
  /** Told `true` while the typed amount can't be read (block saving), `false` otherwise. */
  onValidityChange?: (invalid: boolean) => void;
}) {
  const t = useT();
  const locale = useAppStore((s) => s.locale);
  const errorId = useId();
  const shownCurrency = currency ?? defaultCurrency(locale);
  // Keep what is being typed ("1,2", "12.", "10万") until it settles into a number.
  const [raw, setRaw] = useState(() => shown(amount));
  useEffect(() => {
    setRaw((prev) => {
      const r = readValueAmount(prev);
      return !r.unreadable && r.amount === amount ? prev : shown(amount);
    });
  }, [amount]);

  const read = readValueAmount(raw);
  const invalid = read.unreadable;
  const validityRef = useRef(onValidityChange);
  useEffect(() => { validityRef.current = onValidityChange; }, [onValidityChange]);
  useEffect(() => { validityRef.current?.(invalid); }, [invalid]);
  // Gone (e.g. a collapsed section) = nothing left to block the form with.
  useEffect(() => () => validityRef.current?.(false), []);

  const preview = !invalid && read.amount !== null && !PLAIN_NUMBER.test(raw)
    ? t("task.value.reads").replace("{amount}", formatValue(read.amount, shownCurrency, locale))
    : null;

  function clear() {
    setRaw("");
    onChange(null, null);
  }

  return (
    <div>
      <FieldLabel
        action={amount !== null || raw !== "" ? <FieldAction onClick={clear}>{t("edit.clearField")}</FieldAction> : undefined}
      >
        {t("task.value")}
      </FieldLabel>
      <div className="flex items-center gap-1.5">
        <div className="relative flex-1 min-w-0 max-w-[260px]">
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[13px] text-text-faint">
            {SYMBOL[shownCurrency]}
          </span>
          <GroupedNumberInput
            value={raw}
            onValueChange={(next) => {
              setRaw(next);
              const r = readValueAmount(next);
              if (r.unreadable) return; // flagged below; the stored value stays as it was
              onChange(r.amount, r.amount === null ? null : shownCurrency);
            }}
            onBlur={() => {
              if (!invalid) setRaw(shown(read.amount));
            }}
            aria-label={t("task.value")}
            aria-invalid={invalid || undefined}
            aria-describedby={invalid ? errorId : undefined}
            placeholder={t("task.value.placeholder")}
            className="input tabular-nums"
            style={{ fontSize: 13, height: 34, paddingLeft: SYMBOL[shownCurrency].length > 1 ? 40 : 26 }}
          />
        </div>
        <select
          value={shownCurrency}
          onChange={(e) => onChange(amount, e.target.value as TaskValueCurrency)}
          aria-label={t("task.value.currency")}
          className="input"
          style={{ width: 92, fontSize: 13, height: 34, colorScheme: "dark", cursor: "pointer", paddingLeft: 10, paddingRight: 6 }}
        >
          {TASK_VALUE_CURRENCIES.map((c) => (
            <option key={c} value={c}>{`${c} ${SYMBOL[c]}`}</option>
          ))}
        </select>
      </div>
      {invalid ? (
        <p id={errorId} role="alert" className="mt-1.5 text-[11.5px]" style={{ color: "var(--status-urgent)" }}>
          {t("task.value.unreadable")}
        </p>
      ) : preview ? (
        <p data-testid="value-preview" className="mt-1.5 text-[11.5px] text-text-secondary tabular-nums">{preview}</p>
      ) : (
        <p className="mt-1.5 text-[11.5px] text-text-faint">{t("task.value.hint")}</p>
      )}
    </div>
  );
}
