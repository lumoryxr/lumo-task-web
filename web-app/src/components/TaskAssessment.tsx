import { IconAlert, IconTarget } from "@/components/icons";
import { useT } from "@/i18n/useT";
import { RISK_LEVELS, type Task } from "@/types/task";
import { hasAssessment, riskColor, successColor, successTone } from "@/lib/assessment";

type Assessed = Pick<Task, "success_rate" | "risk_level">;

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
  if (!hasAssessment(task)) return null;
  const rate = typeof task.success_rate === "number" ? task.success_rate : null;
  const risk = task.risk_level ?? null;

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
 * The task view's assessment spotlight: the success rate as a big number with
 * a meter and a verdict, the risk level as a big word with a three-step gauge.
 * Shown near the top of the task, only for the values that are set.
 */
export function AssessmentPanel({ task, className = "" }: { task: Assessed; className?: string }) {
  const t = useT();
  if (!hasAssessment(task)) return null;
  const rate = typeof task.success_rate === "number" ? task.success_rate : null;
  const risk = task.risk_level ?? null;
  const both = rate !== null && risk !== null;

  return (
    <section aria-label={t("task.assessment")} className={`grid gap-2.5 ${both ? "grid-cols-2" : "grid-cols-1"} ${className}`}>
      {rate !== null && (() => {
        const color = successColor(rate);
        return (
          <Tile color={color} icon={<IconTarget size={13} strokeWidth={2} />} label={t("task.successRate")}>
            <div className="flex items-baseline gap-1.5">
              <span className="text-[24px] font-semibold leading-none tabular-nums" style={{ color, letterSpacing: "-0.02em" }}>
                {rate}%
              </span>
            </div>
            <div
              role="meter"
              aria-label={t("task.successRate")}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={rate}
              className="mt-2 h-[5px] rounded-full overflow-hidden"
              style={{ background: "var(--border-faint)" }}
            >
              <div className="h-full rounded-full" style={{ width: `${rate}%`, background: color }} />
            </div>
            <div className="mt-1.5 text-[11.5px] font-medium" style={{ color }}>
              {t(`task.successRate.${successTone(rate)}`)}
            </div>
          </Tile>
        );
      })()}
      {risk !== null && (() => {
        const color = riskColor(risk);
        const level = RISK_LEVELS.indexOf(risk);
        return (
          <Tile color={color} icon={<IconAlert size={13} strokeWidth={2} />} label={t("task.riskLevel")}>
            <div className="text-[24px] font-semibold leading-none" style={{ color, letterSpacing: "-0.02em" }}>
              {t(`task.riskShort.${risk}`)}
            </div>
            <div aria-hidden="true" className="mt-2 grid grid-cols-3 gap-1">
              {RISK_LEVELS.map((l, i) => (
                <span
                  key={l}
                  className="h-[5px] rounded-full"
                  style={{ background: i <= level ? color : "var(--border-faint)" }}
                />
              ))}
            </div>
            <div className="mt-1.5 text-[11.5px] font-medium" style={{ color }}>
              {t(`task.risk.${risk}`)}
            </div>
          </Tile>
        );
      })()}
    </section>
  );
}

function Tile({
  color,
  icon,
  label,
  children,
}: {
  color: string;
  icon: React.ReactNode;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className="rounded-xl px-3.5 py-3 min-w-0"
      style={{
        background: `linear-gradient(135deg, ${tint(color, 12)}, transparent 70%), var(--bg-surface)`,
        boxShadow: `inset 0 0 0 1px ${tint(color, 38)}`,
      }}
    >
      <div className="flex items-center gap-1.5 mb-2 text-[10.5px] font-semibold uppercase tracking-[0.08em]" style={{ color: "var(--text-faint)" }}>
        <span style={{ color }}>{icon}</span>
        {label}
      </div>
      {children}
    </div>
  );
}
