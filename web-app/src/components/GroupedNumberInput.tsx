import { useLayoutEffect, useRef, type InputHTMLAttributes } from "react";
import { caretAfterRegroup, groupDigits } from "@/lib/numberFormat";

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type"> & {
  /** The text in the field (already grouped). */
  value: string;
  /** The new text, regrouped ("1234567" → "1,234,567"). */
  onValueChange: (raw: string) => void;
};

/**
 * A text field for numbers that groups thousands with commas while typing,
 * keeping the caret after the same digit. Text that isn't a plain number
 * ("10万", "30k") is passed through untouched for the caller to read.
 */
export function GroupedNumberInput({ value, onValueChange, inputMode = "decimal", ...rest }: Props) {
  const ref = useRef<HTMLInputElement>(null);
  const caret = useRef<number | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (caret.current === null || !el) return;
    if (document.activeElement === el) el.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [value]);

  return (
    <input
      {...rest}
      ref={ref}
      type="text"
      inputMode={inputMode}
      value={value}
      onChange={(e) => {
        const typed = e.target.value;
        const grouped = groupDigits(typed);
        if (grouped !== typed) {
          caret.current = caretAfterRegroup(typed, e.target.selectionStart ?? typed.length, grouped);
        }
        onValueChange(grouped);
      }}
    />
  );
}
