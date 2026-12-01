import { IconAlert, IconTarget } from "@/components/icons";
import { useT } from "@/i18n/useT";
import { useAppStore } from "@/store/useAppStore";
import { formatValue, hasValue } from "@/lib/taskValue";
import type { Task } from "@/types/task";
import { hasAssessment, riskColor, successColor, successTone } from "@/lib/assessment";

type Assessed = Pick<Task, "success_rate" | "risk_level" | "value_amount" | "value_currency">;

/** Value (价值 / 空间) reads in the accent: a quantity, not a verdict. */
const VALUE_COLOR = "var(--accent-primary)";

/** `color` mixed into transparent at `pct`% (status colours are CSS variables). */
const tint = (color: string, pct: number) => `color-mix(in srgb, ${color} ${pct}%, transparent)`;

/**
 * A task's success rate and risk level as two coloured pills, for list rows and
 * cards. They are deliberately louder than the rest of the meta line: a filled
 * tint and an outline in the verdict's colour (green / amber / red). Nothing is
 * rendered when neither value is set.
 */
export function AssessmentBadges({ task, className = "" }: { task: Assessed; className?: string }) {
  const t = useT();
  const locale = useAppStore((s) => s.locale);
  if (!hasAssessment(task) && !hasValue(task)) return null;
  const rate = typeof task.success_rate === "number" ? task.success_rate : null;
  const risk = task.risk_level ?? null;
  const value = typeof task.value_amount === "number" ? task.value_amount : null;

  return (
    <span className={`inline-flex items-center gap-1 flex-shrink-0 ${className}`}>
      {risk && (
        <Pill testId="badge-risk" color={riskColor(risk)} data={{ "data-level": risk }} title={t("task.riskLevel")}>
          <IconAlert size={10} strokeWidth={2} />
          {t(`task.risk.${risk}`)}
        </Pill>
      )}
      {rate !== null && (
        <Pill
          testId="badge-success-rate"
          color={successColor(rate)}
          data={{ "data-tone": successTone(rate) }}
          title={`${t("task.successRate")} ${rate}%`}
        >
          <IconTarget size={10} strokeWidth={2} />
          {t("task.successRate.badge").replace("{n}", String(rate))}
        </Pill>
      )}
      {value !== null && (
        <Pill
          testId="badge-value"
          color={VALUE_COLOR}
          data={{}}
          title={`${t("task.value")} ${formatValue(value, task.value_currency ?? "USD", locale)}`}
        >
          {formatValue(value, task.value_currency ?? "USD", locale, { compact: true })}
        </Pill>
      )}
    </span>
  );
}

function Pill({
  testId,
  color,
  title,
  data,
  children,
}: {
  testId: string;
  color: string;
  title: string;
  data: Record<string, string>;
  children: React.ReactNode;
}) {
  return (
    <span
      data-testid={testId}
      {...data}
      title={title}
      className="inline-flex items-center gap-1 rounded-full px-1.5 h-[18px] text-[10.5px] font-semibold leading-none whitespace-nowrap tabular-nums"
      style={{ color, background: tint(color, 14), boxShadow: `inset 0 0 0 1px ${tint(color, 45)}` }}
    >
      {children}
    </span>
  );
}

/**
 * The task view's success rate and risk level as two ordinary property rows
 * (icon · label · value), sitting with Due, Estimate and the rest. The value
 * keeps its verdict colour as a small pill, so it still reads at a glance
 * without taking a block of its own. Renders a fragment: each row is a cell of
 * the parent's property grid. Nothing when neither value is set.
 */
export function AssessmentMetaRows({ task }: { task: Assessed }) {
  const t = useT();
  const locale = useAppStore((s) => s.locale);
  if (!hasAssessment(task) && !hasValue(task)) return null;
  const rate = typeof task.success_rate === "number" ? task.success_rate : null;
  const risk = task.risk_level ?? null;
  const value = typeof task.value_amount === "number" ? task.value_amount : null;

  return (
    <>
      {rate !== null && (
        <MetaLine testId="meta-success-rate" color={successColor(rate)} icon={<IconTarget size={13} />} label={t("task.successRate")}>
          <Pill testId="meta-success-rate-value" color={successColor(rate)} data={{ "data-tone": successTone(rate) }} title={t("task.successRate")}>
            {rate}%
          </Pill>
          <span className="text-[11.5px] font-medium" style={{ color: successColor(rate) }}>
            {t(`task.successRate.${successTone(rate)}`)}
          </span>
        </MetaLine>
      )}
      {risk !== null && (
        <MetaLine testId="meta-risk" color={riskColor(risk)} icon={<IconAlert size={13} />} label={t("task.riskLevel")}>
          <Pill testId="meta-risk-value" color={riskColor(risk)} data={{ "data-level": risk }} title={t("task.riskLevel")}>
            {t(`task.risk.${risk}`)}
          </Pill>
        </MetaLine>
      )}
      {value !== null && (
        <MetaLine testId="meta-value" color={VALUE_COLOR} icon={<IconValue />} label={t("task.value")}>
          <span className="text-[12px] font-semibold tabular-nums" style={{ color: "var(--text-primary)" }}>
            {formatValue(value, task.value_currency ?? "USD", locale)}
          </span>
        </MetaLine>
      )}
    </>
  );
}

/** Same layout as the task view's other property rows (icon, faint label, value). */
function MetaLine({
  testId,
  color,
  icon,
  label,
  children,
}: {
  testId: string;
  color: string;
  icon: React.ReactNode;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div data-testid={testId} className="flex items-center gap-2 min-w-0">
      <span style={{ color }}>{icon}</span>
      <span className="text-[11px] font-medium" style={{ color: "var(--text-faint)", minWidth: 40 }}>{label}</span>
      <span className="flex items-center gap-1.5 min-w-0">{children}</span>
    </div>
  );
}

/** A coin — the value (价值 / 空间) row's icon. */
function IconValue() {
  return (
    <svg width={13} height={13} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M14.8 9.2c-.6-.8-1.6-1.2-2.8-1.2-1.7 0-3 .9-3 2.1 0 2.8 6 1.4 6 4.1 0 1.2-1.3 2.1-3 2.1-1.3 0-2.4-.5-3-1.3" />
      <path d="M12 6.5v1.5M12 16v1.5" />
    </svg>
  );
}
