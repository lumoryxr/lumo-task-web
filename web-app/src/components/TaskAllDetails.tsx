import { useId, useState, type ReactNode } from "react";
import { IconChevronRight, IconList } from "@/components/icons";
import { useLocaleString, useT } from "@/i18n/useT";
import { useAppStore } from "@/store/useAppStore";
import { usePeopleStore } from "@/store/usePeopleStore";
import { useProjectsStore } from "@/store/useProjectsStore";
import { fmtDuration, fmtScheduledStart, getDueLabel } from "@/lib/format";
import { clampProgress } from "@/lib/progress";
import { formatValue } from "@/lib/taskValue";
import type { Person, Task } from "@/types/task";

const DASH = "—";

/** An ISO / HLC timestamp ("…T10:00:00.000001Z") as a local date and time. */
function fmtStamp(raw: string | undefined, locale: string): string {
  if (!raw) return DASH;
  const d = new Date(raw.length > 24 ? `${raw.slice(0, 23)}Z` : raw);
  if (Number.isNaN(d.getTime())) return DASH;
  return d.toLocaleString(locale === "zh" ? "zh-CN" : "en-US", {
    year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
  });
}

/**
 * The task view's "All details": every field of the task, grouped, behind one
 * fold so the everyday view stays short. Nothing is left out — an unset field
 * shows a dash rather than disappearing.
 */
export function TaskAllDetails({ task, quadrantLabel }: { task: Task; quadrantLabel: string }) {
  const t = useT();
  const ls = useLocaleString();
  const locale = useAppStore((s) => s.locale);
  const byId = usePeopleStore((s) => s.byId);
  const project = useProjectsStore((s) => s.projects.find((p) => p.id === task.project_id));
  const [open, setOpen] = useState(false);
  const regionId = useId();

  const yesNo = (v: boolean | undefined) => t(v ? "detail.all.yes" : "detail.all.no");
  const people = (task.assignee_ids ?? []).map((id) => byId(id)).filter((p): p is Person => !!p);
  const subtasks = task.subtasks ?? [];
  const notes = task.progress_log ?? [];
  const latestNote = notes.reduce<string | null>((best, n) => (!best || n.date > best ? n.date : best), null);
  const dueLabel = getDueLabel(task.due, locale);
  const tags = task.tags ?? [];

  const groups: Array<{ key: string; rows: Array<[label: string, value: ReactNode]> }> = [
    {
      key: "detail.all.basics",
      rows: [
        ["detail.all.quadrant", task.quadrant === "unclassified" ? quadrantLabel : `${task.quadrant} · ${quadrantLabel}`],
        ["detail.all.status", t(task.completed ? "detail.all.status.done" : "detail.all.status.open")],
        ["detail.all.today", yesNo(task.today)],
        ["detail.all.weekFocus", yesNo(task.week_focus)],
        ["task.recurrence", t(`task.recurrence.${task.recurrence ?? "none"}`)],
      ],
    },
    {
      key: "detail.all.time",
      rows: [
        ["detail.due", task.due && dueLabel ? `${dueLabel} (${task.due})` : DASH],
        ["detail.scheduledAt", task.scheduled_start ? fmtScheduledStart(task.scheduled_start, locale) : DASH],
        ["detail.estimate", task.duration > 0 ? fmtDuration(task.duration, locale) : DASH],
        ["detail.all.pomodoros", `${task.pomos_done}/${task.pomos_total}`],
        ["detail.all.created", fmtStamp(task.created_at, locale)],
        ["detail.all.updated", fmtStamp(task.updated_at, locale)],
      ],
    },
    {
      key: "detail.all.progress",
      rows: [
        ["progress.completion", `${clampProgress(task.progress)}%`],
        ["stage.label", project?.stages?.find((s) => s.id === task.stage_id)?.name ?? DASH],
        ["detail.all.subtasks", subtasks.length > 0 ? `${subtasks.filter((s) => s.completed).length}/${subtasks.length}` : DASH],
        [
          "detail.all.updates",
          notes.length > 0 && latestNote
            ? t("detail.all.updatesCount").replace("{n}", String(notes.length)).replace("{date}", latestNote)
            : DASH,
        ],
      ],
    },
    {
      key: "detail.all.assessment",
      rows: [
        ["task.successRate", typeof task.success_rate === "number" ? `${task.success_rate}%` : DASH],
        ["task.riskLevel", task.risk_level ? t(`task.risk.${task.risk_level}`) : DASH],
        [
          "task.value",
          typeof task.value_amount === "number" ? formatValue(task.value_amount, task.value_currency ?? "USD", locale) : DASH,
        ],
      ],
    },
    {
      key: "detail.all.organize",
      rows: [
        ["project.select.label", project?.name ?? DASH],
        ["edit.section", project?.sections?.find((s) => s.id === task.section_id)?.name ?? DASH],
        ["detail.all.owner", people[0]?.name ?? DASH],
        ["detail.all.collaborators", people.length > 1 ? people.slice(1).map((p) => p.name).join(", ") : DASH],
        ["edit.tags", tags.length > 0 ? tags.map((tag) => `#${tag}`).join("  ") : DASH],
      ],
    },
    {
      key: "detail.all.ai",
      rows: [
        ["detail.nextstep", task.next_step ? ls(task.next_step) || DASH : DASH],
        ["detail.all.aiSuggest", task.ai_suggest ?? DASH],
        ["detail.all.reason", task.reason ? ls(task.reason) || DASH : DASH],
      ],
    },
  ];

  return (
    <div className="mx-5 mb-5">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={regionId}
        className="flex w-full items-center gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-colors hover:bg-subtle"
        style={{ borderColor: "var(--border-faint)", background: "var(--bg-surface)" }}
      >
        <span className="flex-shrink-0 text-text-muted"><IconList size={15} /></span>
        <span className="flex-1 min-w-0 text-[12px] font-semibold text-text-secondary">{t("detail.all.title")}</span>
        <span className="flex-shrink-0 flex items-center gap-1 text-[11.5px] text-text-muted">
          {open ? t("detail.all.hide") : t("detail.all.show")}
          <span aria-hidden="true" className="transition-transform" style={{ transform: open ? "rotate(90deg)" : "none" }}>
            <IconChevronRight size={12} />
          </span>
        </span>
      </button>

      {open && (
        <section
          id={regionId}
          role="region"
          aria-label={t("detail.all.title")}
          className="mt-2 rounded-xl border px-3.5 py-3 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4"
          style={{ borderColor: "var(--border-faint)", background: "var(--bg-surface)" }}
        >
          {groups.map((g) => (
            <div key={g.key} className="min-w-0">
              <h3 className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-text-faint">{t(g.key)}</h3>
              <dl className="m-0 flex flex-col gap-1">
                {g.rows.map(([label, value]) => (
                  <div key={label} data-row className="grid grid-cols-[112px_minmax(0,1fr)] gap-2 text-[12px] leading-snug">
                    <dt className="text-text-faint">{t(label)}</dt>
                    <dd className="m-0 min-w-0 break-words" style={{ color: value === DASH ? "var(--text-faint)" : "var(--text-secondary)" }}>
                      {value}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
