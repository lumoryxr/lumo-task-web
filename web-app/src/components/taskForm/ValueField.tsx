import { useEffect, useState } from "react";
import { useT } from "@/i18n/useT";
import { useAppStore } from "@/store/useAppStore";
import { defaultCurrency, parseValueAmount } from "@/lib/taskValue";
import { TASK_VALUE_CURRENCIES, type TaskValueCurrency } from "@/types/task";
import { FieldAction, FieldLabel } from "./FieldLabel";

const SYMBOL: Record<TaskValueCurrency, string> = { CNY: "¥", USD: "$", EUR: "€", JPY: "¥", GBP: "£", HKD: "HK$" };

/**
 * 价值 / 空间 — what finishing the task is worth, or the size of the
 * opportunity: an amount (blank = not estimated) and its currency, which
 * defaults from the language the first time an amount is typed.
 */
export function ValueField({
  amount,
  currency,
  onChange,
}: {
  amount: number | null;
  currency: TaskValueCurrency | null;
  onChange: (amount: number | null, currency: TaskValueCurrency | null) => void;
}) {
  const t = useT();
  const locale = useAppStore((s) => s.locale);
  const shownCurrency = currency ?? defaultCurrency(locale);
  // Keep what is being typed ("1,2", "12.") until it settles into a number.
  const [raw, setRaw] = useState(amount === null ? "" : String(amount));
  useEffect(() => {
    setRaw((prev) => (parseValueAmount(prev) === amount ? prev : amount === null ? "" : String(amount)));
  }, [amount]);

  return (
    <div>
      <FieldLabel
        action={amount !== null ? <FieldAction onClick={() => { setRaw(""); onChange(null, null); }}>{t("edit.clearField")}</FieldAction> : undefined}
      >
        {t("task.value")}
      </FieldLabel>
      <div className="flex items-center gap-1.5">
        <div className="relative flex-1 min-w-0 max-w-[260px]">
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[13px] text-text-faint">
            {SYMBOL[shownCurrency]}
          </span>
          <input
            type="text"
            inputMode="decimal"
            value={raw}
            onChange={(e) => {
              setRaw(e.target.value);
              const next = parseValueAmount(e.target.value);
              onChange(next, next === null ? null : shownCurrency);
            }}
            aria-label={t("task.value")}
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
      <p className="mt-1.5 text-[11.5px] text-text-faint">{t("task.value.hint")}</p>
    </div>
  );
}
