import { useId } from "react";
import { useT } from "@/i18n/useT";
import { parseSuccessRate, riskColor, successColor } from "@/lib/assessment";
import { RISK_LEVELS, type TaskRiskLevel } from "@/types/task";
import { FieldAction, FieldLabel } from "./FieldLabel";

/** One-click success rates; any other whole number can be typed. */
const RATE_PRESETS = [30, 50, 70, 90] as const;

/** `color` mixed into transparent at `pct`% (status colours are CSS variables). */
const tint = (color: string, pct: number) => `color-mix(in srgb, ${color} ${pct}%, transparent)`;

/** 成功率 — a typed whole percentage (blank = not set) plus quick presets. */
export function SuccessRateField({ value, onChange }: { value: number | null; onChange: (v: number | null) => void }) {
  const t = useT();
  const labelId = useId();
  const accent = value === null ? undefined : successColor(value);
  return (
    <div>
      <FieldLabel
        id={labelId}
        action={value !== null ? <FieldAction onClick={() => onChange(null)}>{t("edit.clearField")}</FieldAction> : undefined}
      >
        {t("task.successRate")}
      </FieldLabel>
      <div className="flex items-center gap-1.5">
        <div className="relative w-[84px] flex-shrink-0">
          <input
            type="number"
            inputMode="numeric"
            min={0}
            max={100}
            step={1}
            value={value ?? ""}
            onChange={(e) => onChange(parseSuccessRate(e.target.value))}
            aria-label={t("task.successRate")}
            placeholder={t("edit.successRate.placeholder")}
            className="input pr-6 tabular-nums"
            style={{ fontSize: 13, height: 34, color: accent, fontWeight: value !== null ? 600 : undefined }}
          />
          {value !== null && (
            <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[12px] text-text-faint">%</span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1 min-w-0">
          {RATE_PRESETS.map((p) => {
            const on = value === p;
            const c = successColor(p);
            return (
              <button
                key={p}
                type="button"
                onClick={() => onChange(p)}
                aria-pressed={on}
                className="h-[26px] px-2 rounded-md text-[11.5px] font-medium tabular-nums border transition-colors"
                style={{
                  color: on ? c : "var(--text-muted)",
                  background: on ? tint(c, 14) : "var(--bg-surface)",
                  borderColor: on ? tint(c, 55) : "var(--border-default)",
                }}
              >
                {p}%
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/** 风险等级 — low / medium / high; clicking the chosen level again clears it. */
export function RiskLevelPicker({ value, onChange }: { value: TaskRiskLevel | null; onChange: (v: TaskRiskLevel | null) => void }) {
  const t = useT();
  const labelId = useId();
  return (
    <div>
      <FieldLabel
        id={labelId}
        action={value ? <FieldAction onClick={() => onChange(null)}>{t("edit.clearField")}</FieldAction> : undefined}
      >
        {t("task.riskLevel")}
      </FieldLabel>
      <div role="group" aria-labelledby={labelId} className="grid grid-cols-3 gap-1.5 sm:max-w-[360px]">
        {RISK_LEVELS.map((level) => {
          const on = value === level;
          const c = riskColor(level);
          return (
            <button
              key={level}
              type="button"
              onClick={() => onChange(on ? null : level)}
              aria-pressed={on}
              aria-label={t(`task.risk.${level}`)}
              className="flex items-center justify-center gap-1.5 h-[34px] rounded-lg border text-[12px] font-medium transition-colors"
              style={{
                color: on ? c : "var(--text-secondary)",
                background: on ? tint(c, 14) : "var(--bg-surface)",
                borderColor: on ? tint(c, 60) : "var(--border-default)",
                boxShadow: on ? `0 0 0 1px ${tint(c, 60)}` : "none",
              }}
            >
              <span aria-hidden="true" className="w-[7px] h-[7px] rounded-full" style={{ background: c }} />
              {t(`task.riskShort.${level}`)}
            </button>
          );
        })}
      </div>
    </div>
  );
}
