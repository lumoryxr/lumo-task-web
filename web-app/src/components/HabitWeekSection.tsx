import { IconCheck, IconHabit } from "@/components/icons";
import { ProgressRing } from "@/components/ProgressRing";
import { StatsCard } from "@/components/stats/StatsCard";
import { useT } from "@/i18n/useT";
import type { Habit, HabitLog } from "@/types/task";
import { currentStreak, habitColor, habitsWeekSummary, habitWeek, type HabitWeek } from "@/utils/habits";

const DAY_KEYS = [
  "stats.day.sun", "stats.day.mon", "stats.day.tue", "stats.day.wed",
  "stats.day.thu", "stats.day.fri", "stats.day.sat",
];

/** `color` mixed into transparent at `pct`% (habit colours are CSS variables). */
const tint = (color: string, pct: number) => `color-mix(in srgb, ${color} ${pct}%, transparent)`;

const STATUS: Record<HabitWeek["status"], { key: string; color: string }> = {
  done: { key: "stats.habits.done", color: "var(--status-success)" },
  ontrack: { key: "stats.habits.ontrack", color: "var(--status-info)" },
  behind: { key: "stats.habits.behind", color: "var(--status-warning)" },
};

type DayState = "done" | "today" | "missed" | "future" | "rest";

function dayState(d: HabitWeek["days"][number]): DayState {
  if (d.done) return "done";
  if (d.isToday) return "today";
  if (d.future) return "future";
  return d.scheduled ? "missed" : "rest";
}

/**
 * Stats → "Habits this week": one row per habit with its week as seven dots
 * (filled = checked in, ring = missed, dim = still to come / not scheduled),
 * the count against the week's target, and a status judged by pace — on a
 * Wednesday a daily habit is due 4 check-ins, not 7, so the start of a week
 * never reads as failing. The header ring sums every habit's check-ins so far.
 */
export function HabitWeekSection({ habits, logs, weekStart }: { habits: Habit[]; logs: HabitLog[]; weekStart: Date }) {
  const t = useT();
  if (habits.length === 0) return null;

  const summary = habitsWeekSummary(habits, logs, weekStart);
  const dayLabels = DAY_KEYS.map((k) => t(k).slice(0, 2));

  return (
    <StatsCard
      icon={<IconHabit size={15} />}
      title={t("stats.habits.section")}
      sub={t("stats.habits.sub")}
      aside={
        <div data-testid="habit-week-summary" className="flex items-center gap-2.5">
          <div className="text-right">
            <div className="text-[16px] font-semibold text-text-primary tabular-nums leading-none">
              {summary.checkIns}/{summary.dueSoFar}
            </div>
            <div className="mt-1 text-[11px] text-text-muted">{t("stats.habits.soFar")}</div>
          </div>
          <ProgressRing pct={summary.pct} color="var(--accent-primary)" size={40} stroke={4} />
        </div>
      }
    >
      {/* Day initials over the dot columns (desktop) */}
      <div aria-hidden="true" className="hidden sm:grid grid-cols-[minmax(0,1fr)_auto_112px] gap-4 px-2 mb-1.5">
        <span />
        <div className="grid grid-cols-7 gap-1.5">
          {dayLabels.map((d, i) => (
            <span key={i} className="w-[22px] text-center text-[10px] font-medium text-text-faint">{d}</span>
          ))}
        </div>
        <span />
      </div>

      <ul className="m-0 p-0 list-none flex flex-col">
        {habits.map((habit) => (
          <HabitWeekRow key={habit.id} habit={habit} logs={logs} weekStart={weekStart} dayLabels={dayLabels} />
        ))}
      </ul>
    </StatsCard>
  );
}

function HabitWeekRow({
  habit,
  logs,
  weekStart,
  dayLabels,
}: {
  habit: Habit;
  logs: HabitLog[];
  weekStart: Date;
  dayLabels: string[];
}) {
  const t = useT();
  const color = habitColor(habit);
  const week = habitWeek(habit, logs, weekStart);
  const streak = currentStreak(habit, logs);
  const status = STATUS[week.status];

  return (
    <li
      aria-label={habit.title}
      data-status={week.status}
      className="grid grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[minmax(0,1fr)_auto_112px] items-center gap-x-4 gap-y-2.5 px-2 py-3 border-t border-border-faint first:border-t-0"
    >
      {/* Habit */}
      <div className="flex items-center gap-2.5 min-w-0">
        <span
          aria-hidden="true"
          className="flex-shrink-0 flex items-center justify-center w-8 h-8 rounded-lg text-[16px]"
          style={{ background: tint(color, 16), boxShadow: `inset 0 0 0 1px ${tint(color, 28)}` }}
        >
          {habit.emoji || "✨"}
        </span>
        <div className="min-w-0">
          <div className="text-[13px] font-medium text-text-primary truncate">{habit.title}</div>
          {streak > 0 && (
            <div className="text-[11px] text-text-muted">
              🔥 {streak} {t("stats.habits.streak")}
            </div>
          )}
        </div>
      </div>

      {/* Count + status — top-right on phones, last column on desktop */}
      <div className="flex flex-col items-end gap-1 sm:order-3">
        <span data-testid={`habit-count-${habit.id}`} className="text-[13px] font-semibold text-text-primary tabular-nums">
          {week.done}/{week.target}
        </span>
        <span
          className="rounded-full px-2 text-[10.5px] font-semibold leading-[18px] whitespace-nowrap"
          style={{ color: status.color, background: tint(status.color, 14) }}
        >
          {t(status.key)}
        </span>
      </div>

      {/* The week as seven dots */}
      <ul aria-label={habit.title} className="col-span-2 sm:col-span-1 sm:order-2 m-0 p-0 list-none grid grid-cols-7 gap-1.5 justify-items-center">
        {week.days.map((d, i) => {
          const state = dayState(d);
          return (
            <li
              key={d.date}
              data-state={state}
              title={`${dayLabels[i]} ${d.date}`}
              className="flex items-center justify-center w-[22px] h-[22px] rounded-full"
              style={{
                background: state === "done" ? color : state === "rest" || state === "future" ? "var(--bg-elevated)" : "transparent",
                boxShadow:
                  state === "missed"
                    ? "inset 0 0 0 1.5px var(--border-strong)"
                    : state === "today"
                      ? `inset 0 0 0 1.5px ${color}`
                      : "none",
                opacity: state === "future" ? 0.55 : 1,
                color: "var(--text-inverse)",
              }}
            >
              {state === "done" && <IconCheck size={11} strokeWidth={3} />}
            </li>
          );
        })}
      </ul>
    </li>
  );
}
