import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { IconCheck, IconClose, IconProject, IconUndo } from "@/components/icons";
import { PersonAvatar } from "@/components/PersonAvatar";
import { TaskTitle } from "@/components/TaskTitle";
import { useModalA11y } from "@/hooks/useModalA11y";
import { useLocaleString, useT } from "@/i18n/useT";
import { fmtDuration } from "@/lib/format";
import { useAppStore } from "@/store/useAppStore";
import { useHistoryStore } from "@/store/useHistoryStore";
import { usePeopleStore } from "@/store/usePeopleStore";
import { useProjectsStore } from "@/store/useProjectsStore";
import type { CompletedEntry, Task } from "@/types/task";

const Q_CHIP: Record<string, string> = { Q1: "chip chip-q1", Q2: "chip chip-q2", Q3: "chip chip-q3", Q4: "chip chip-q4" };

/**
 * The detail view of one history entry (a completed task), opened by clicking
 * it in any history list: the Today timeline, the History drawer, the evening
 * review. It shows what was recorded when the task was closed — when, time
 * spent, quadrant, project, tags and the steps as they were — and loads the
 * original task for its description, owners, due date, next step and progress
 * updates. If that task was deleted, the recorded details still show.
 */
export function CompletedEntryDetail({
  entry,
  onClose,
  onReopen,
}: {
  entry: CompletedEntry;
  onClose: () => void;
  /** Offered only where the list allows reopening. */
  onReopen?: () => Promise<void>;
}) {
  const t = useT();
  const ls = useLocaleString();
  const locale = useAppStore((s) => s.locale);
  const fetchTask = useHistoryStore((s) => s.fetchTask);
  const projects = useProjectsStore((s) => s.projects);
  const byId = usePeopleStore((s) => s.byId);
  const dialogRef = useModalA11y<HTMLDivElement>(onClose);
  const [task, setTask] = useState<Task | null | undefined>(entry.taskId ? undefined : null);
  const [reopening, setReopening] = useState(false);
  const dateLocale = locale === "zh" ? "zh-CN" : "en-US";

  useEffect(() => {
    if (!entry.taskId) return;
    let alive = true;
    void fetchTask(entry.taskId).then((found) => {
      if (alive) setTask(found);
    });
    return () => {
      alive = false;
    };
  }, [entry.taskId, fetchTask]);

  const title = ls(entry.title);
  const project = entry.projectId ? projects.find((p) => p.id === entry.projectId) : undefined;
  const completedAt = entry.completedAt
    ? new Date(entry.completedAt).toLocaleString(dateLocale, {
        weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
      })
    : "—";
  const subtasks = entry.subtasks ?? [];
  const owners = (task?.assignee_ids ?? []).map((id) => byId(id)).filter((p) => !!p);
  const notes = [...(task?.progress_log ?? [])].sort((a, b) =>
    a.date === b.date ? b.created_at.localeCompare(a.created_at) : b.date.localeCompare(a.date),
  );
  const desc = task?.desc ? ls(task.desc) : "";
  const nextStep = task?.next_step ? ls(task.next_step) : "";
  const fmtDay = (iso: string) => {
    const [y, m, d] = iso.split("-").map(Number);
    return new Date(y, m - 1, d).toLocaleDateString(dateLocale, { month: "short", day: "numeric" });
  };

  async function reopen() {
    if (!onReopen || reopening) return;
    setReopening(true);
    try {
      await onReopen();
      onClose();
    } finally {
      setReopening(false);
    }
  }

  return createPortal(
    <div
      className="task-dialog-backdrop fade-in z-[260]"
      style={{ background: "rgba(8, 11, 10, 0.6)", backdropFilter: "blur(6px)" }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        ref={dialogRef}
        tabIndex={-1}
        className="task-dialog border rounded-[14px] bg-elevated shadow-lifted"
        style={{ borderColor: "var(--border-default)", minHeight: "auto", maxWidth: 520 }}
      >
        <header className="flex items-start gap-3 px-[18px] py-4 border-b border-border-faint flex-shrink-0">
          <span
            aria-hidden="true"
            className="mt-0.5 flex-shrink-0 flex items-center justify-center w-7 h-7 rounded-full"
            style={{ background: "var(--accent-fog)", color: "var(--accent-primary)", boxShadow: "inset 0 0 0 1.5px var(--accent-edge)" }}
          >
            <IconCheck size={14} strokeWidth={2.5} />
          </span>
          <div className="flex-1 min-w-0">
            <h2 className="text-[15px] font-semibold text-text-primary leading-snug break-words">
              <TaskTitle text={title} />
            </h2>
            <p className="mt-0.5 text-[12px] text-text-muted">
              {t("history.detail.completedAt").replace("{when}", completedAt)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("qc.close")}
            title={t("qc.close")}
            className="flex-shrink-0 flex items-center justify-center w-6 h-6 rounded-md text-text-muted border border-border-default bg-transparent hover:bg-subtle hover:text-text-primary hover:border-border-strong transition-colors"
          >
            <IconClose size={12} />
          </button>
        </header>

        <div className="task-dialog__body px-[18px] py-4 flex flex-col gap-4">
          {/* What was recorded when it was closed */}
          <dl className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            <Fact label={t("history.detail.spent")}>{entry.duration > 0 ? fmtDuration(entry.duration, locale) : "—"}</Fact>
            <Fact label={t("history.detail.quadrant")}>
              {entry.quadrant && Q_CHIP[entry.quadrant] ? (
                <span className={Q_CHIP[entry.quadrant]} style={{ fontSize: 10.5, padding: "0 7px" }}>{entry.quadrant}</span>
              ) : "—"}
            </Fact>
            <Fact label={t("history.detail.project")}>
              {project ? (
                <span className="inline-flex items-center gap-1 min-w-0"><IconProject size={11} /><span className="truncate">{project.name}</span></span>
              ) : "—"}
            </Fact>
            {task?.due && <Fact label={t("history.detail.due")}>{fmtDay(task.due)}</Fact>}
            {owners.length > 0 && (
              <Fact label={t("history.detail.owner")}>
                <span className="inline-flex items-center gap-1.5 min-w-0">
                  <PersonAvatar person={owners[0]} size={16} />
                  <span className="truncate">{owners.map((p) => p.name).join(", ")}</span>
                </span>
              </Fact>
            )}
          </dl>

          {(entry.tags ?? []).length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {(entry.tags ?? []).map((tag) => (
                <span key={tag} className="rounded-full px-2 text-[11px] leading-[20px] text-text-secondary bg-subtle">#{tag}</span>
              ))}
            </div>
          )}

          {task === undefined && entry.taskId && (
            <p className="text-[12px] text-text-faint" aria-live="polite">{t("history.detail.loading")}</p>
          )}
          {task === null && entry.taskId && (
            <p className="text-[12px] text-text-faint rounded-lg px-3 py-2 bg-subtle">{t("history.detail.gone")}</p>
          )}

          {desc && (
            <Section title={t("history.detail.desc")}>
              <p className="text-[13px] leading-relaxed text-text-secondary whitespace-pre-wrap break-words">{desc}</p>
            </Section>
          )}
          {nextStep && (
            <Section title={t("history.detail.nextStep")}>
              <p className="text-[13px] text-text-secondary break-words">{nextStep}</p>
            </Section>
          )}

          {subtasks.length > 0 && (
            <Section
              title={t("history.detail.steps")}
              count={`${subtasks.filter((s) => s.completed).length}/${subtasks.length}`}
            >
              <ul aria-label={t("history.detail.steps")} className="m-0 p-0 list-none flex flex-col gap-1.5">
                {subtasks.map((s) => {
                  const owner = s.assignee_id ? byId(s.assignee_id) : undefined;
                  return (
                    <li key={s.id} data-done={s.completed ? "true" : "false"} className="flex items-start gap-2 text-[13px] leading-snug">
                      <span
                        aria-hidden="true"
                        className="mt-[2px] flex-shrink-0 flex items-center justify-center rounded-[4px] w-[14px] h-[14px]"
                        style={{
                          border: `1.5px solid ${s.completed ? "var(--accent-primary)" : "var(--border-strong)"}`,
                          background: s.completed ? "var(--accent-primary)" : "transparent",
                          color: "var(--text-inverse)",
                        }}
                      >
                        {s.completed && <IconCheck size={9} strokeWidth={3} />}
                      </span>
                      <span className={`flex-1 min-w-0 ${s.completed ? "line-through text-text-faint" : "text-text-secondary"}`}>{s.title}</span>
                      {owner && (
                        <span className="flex-shrink-0 inline-flex items-center gap-1 text-[11px] text-text-muted">
                          <PersonAvatar person={owner} size={16} />
                          {owner.name}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </Section>
          )}

          {notes.length > 0 && (
            <Section title={t("history.detail.progress")} count={String(notes.length)}>
              <ol aria-label={t("history.detail.progress")} className="m-0 ml-1 p-0 list-none flex flex-col gap-2 border-l pl-3" style={{ borderColor: "var(--accent-edge)" }}>
                {notes.map((n) => (
                  <li key={n.id} className="text-[12.5px] leading-relaxed">
                    <span className="block text-[11px] font-medium text-text-faint tabular-nums">{fmtDay(n.date)}</span>
                    <span className="text-text-secondary whitespace-pre-wrap break-words">{n.text}</span>
                  </li>
                ))}
              </ol>
            </Section>
          )}
        </div>

        <footer className="flex items-center justify-end gap-2 px-[18px] py-3 border-t border-border-faint flex-shrink-0">
          {onReopen && (
            <button type="button" onClick={reopen} disabled={reopening} aria-busy={reopening} className="btn btn-secondary">
              <IconUndo size={12} />
              {t("today.reopen")}
            </button>
          )}
          <button type="button" onClick={onClose} className="btn btn-primary">
            {t("history.detail.done")}
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="rounded-lg px-3 py-2 min-w-0 bg-surface border border-border-faint">
      <dt className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-text-faint">{label}</dt>
      <dd className="mt-1 text-[13px] text-text-primary truncate">{children}</dd>
    </div>
  );
}

function Section({ title, count, children }: { title: string; count?: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="flex items-center gap-2 mb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-text-faint">
        {title}
        {count && <span className="font-normal normal-case tracking-normal tabular-nums">{count}</span>}
      </h3>
      {children}
    </section>
  );
}
