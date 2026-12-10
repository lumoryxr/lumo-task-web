import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useT } from "@/i18n/useT";
import { useProjectsStore } from "@/store/useProjectsStore";
import { useTasksStore } from "@/store/useTasksStore";
import { useAppStore } from "@/store/useAppStore";
import { formatValueTotals, valueTotals } from "@/lib/taskValue";
import { useAuthStore } from "@/store/useAuthStore";
import type { CompletedEntry, ProjectColor, ProjectGoal, GoalConfidence } from "@/types/task";
import { ProjectBoard } from "@/components/ProjectBoard";
import { ProjectTaskGroups } from "@/components/ProjectTaskGroups";
import { ProjectStagesEditor } from "@/components/ProjectStagesEditor";
import { ProjectNotesModal } from "@/components/ProjectNotesModal";
import { ProjectFormModal } from "@/components/ProjectFormModal";
import { ProjectBriefCard } from "@/components/ProjectBriefCard";
import { TaskHistoryButton } from "@/components/TaskHistory";
import { ProgressRing } from "@/components/ProgressRing";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { useShellOutlet } from "@/components/shellOutletContext";
import { AddExistingTaskModal } from "@/components/AddExistingTaskModal";
import { EmptyState } from "@/components/EmptyState";
import { ProjectDetailSkeleton } from "@/components/skeletons";
import { computeProjectBrief } from "@/utils/projectBrief";
import { isKpiGoal, goalPct, parseTarget, nextConfidence } from "@/utils/goalKpi";
import { formatNumber, groupDigits, parseGroupedNumber } from "@/lib/numberFormat";
import { GroupedNumberInput } from "@/components/GroupedNumberInput";
import { IconArrowLeft, IconCheck, IconEdit, IconClose, IconMore, IconNote, IconPlus, IconProject, IconShare, IconStages, IconTrash } from "@/components/icons";

/** Stable empty history, so the store selector doesn't return a new [] each render. */
const NO_HISTORY: CompletedEntry[] = [];

// OKR check-in status → token color (green on track, amber at risk, red off track).
const CONFIDENCE_COLOR: Record<GoalConfidence, string> = {
  on_track: "var(--accent-primary)",
  at_risk: "var(--status-warning)",
  off_track: "var(--status-urgent)",
};
const COLOR_PRIMARY: Record<ProjectColor, string> = {
  green: "var(--accent-primary)",
  cyan: "var(--status-info)",
  amber: "var(--status-warning)",
  red: "var(--status-urgent)",
};

export function ProjectDetailPage() {
  const t = useT();
  const locale = useAppStore((s) => s.locale);
  const navigate = useNavigate();
  const { openQuickCreate } = useShellOutlet();
  const { id } = useParams<{ id: string }>();
  const project = useProjectsStore((s) => s.projects.find((p) => p.id === id));
  const update = useProjectsStore((s) => s.update);
  const remove = useProjectsStore((s) => s.remove);
  const tasks = useTasksStore((s) => s.tasks);
  const doneCount = useProjectsStore((s) => (id ? s.doneCounts[id] ?? 0 : 0));
  const focusMinutes = useProjectsStore((s) => (id ? s.focusMinutes[id] ?? 0 : 0));
  const completedHistory = useProjectsStore((s) => (id ? s.completedByProject[id] : undefined)) ?? NO_HISTORY;
  const loadProgress = useProjectsStore((s) => s.loadProgress);
  const loaded = useProjectsStore((s) => s.loaded);
  const userName = useAuthStore((s) => s.user.name);
  const [confirmKind, setConfirmKind] = useState<null | "archive" | "delete">(null);
  const [pendingGoalRemove, setPendingGoalRemove] = useState<number | null>(null);
  const [briefOpen, setBriefOpen] = useState(false);
  const [taskView, setTaskView] = useState<"list" | "board">("list");
  const [notesOpen, setNotesOpen] = useState(false);
  const [addExistingOpen, setAddExistingOpen] = useState(false);
  // The workflow stages are detail most visits don't need: folded by default.
  const [stagesOpen, setStagesOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreWrapRef = useRef<HTMLDivElement>(null);
  // Close the ⋯ menu on Escape or a click anywhere outside it.
  useEffect(() => {
    if (!moreOpen) return;
    const onDown = (e: PointerEvent) => {
      if (!moreWrapRef.current?.contains(e.target as Node)) setMoreOpen(false);
    };
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape") setMoreOpen(false); };
    document.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [moreOpen]);

  const [newGoal, setNewGoal] = useState("");
  const [newGoalStart, setNewGoalStart] = useState("");
  const [newGoalTarget, setNewGoalTarget] = useState("");
  // A start/target that can't be read is flagged instead of quietly dropped
  // (which used to turn a KPI goal into a plain one).
  const [goalNumberError, setGoalNumberError] = useState<null | { start: boolean; target: boolean }>(null);
  const [newGoalUnit, setNewGoalUnit] = useState("");

  const [editOpen, setEditOpen] = useState(false);

  // Real done/total for the Tasks section (#223).
  useEffect(() => {
    void loadProgress();
  }, [loadProgress]);

  if (!project) {
    // On a cold deep-link/refresh the projects list is still loading async
    // (App fires load() on sign-in), so `project` is undefined only because
    // nothing has arrived yet — show a skeleton, not the "not found" empty
    // state, until the store has actually loaded (mirrors the grid fix #293).
    return (
      <div className="fade-in px-4 sm:px-7 py-6 sm:py-7">
        <BackLink onClick={() => navigate("/projects")} label={t("project.page.title")} />
        {loaded ? (
          <EmptyState icon={<IconProject size={28} />} title={t("project.notFound")} />
        ) : (
          <ProjectDetailSkeleton />
        )}
      </div>
    );
  }

  const pid = project.id;
  const projectTasks = tasks.filter((tk) => tk.project_id === pid && !tk.completed);
  // What the project's open work is worth (价值 / 空间), one figure per currency.
  const openValue = valueTotals(projectTasks);
  const goals = project.goals;

  function setGoals(next: ProjectGoal[]) {
    update(pid, { goals: next });
  }
  function addGoal() {
    const text = newGoal.trim();
    if (!text) return;
    const target = parseTarget(newGoalTarget);
    // `start` only applies to a KPI goal; a positive baseline means progress is
    // measured start→target and current seeds at the baseline (0% to begin).
    const startNum = parseGroupedNumber(newGoalStart);
    const badTarget = newGoalTarget.trim() !== "" && target === undefined;
    const badStart = startNum !== null && !Number.isFinite(startNum);
    if (badTarget || badStart) {
      setGoalNumberError({ start: badStart, target: badTarget });
      return;
    }
    const start = startNum !== null && startNum > 0 ? startNum : undefined;
    const goal: ProjectGoal = target
      ? { text, done: false, target, start, current: start ?? 0, unit: newGoalUnit.trim() || undefined }
      : { text, done: false };
    setGoals([...goals, goal]);
    setNewGoal("");
    setNewGoalStart("");
    setNewGoalTarget("");
    setNewGoalUnit("");
  }
  function toggleGoal(i: number) {
    setGoals(goals.map((g, idx) => (idx === i ? { ...g, done: !g.done } : g)));
  }
  function setGoalCurrent(i: number, current: number) {
    setGoals(goals.map((g, idx) => (idx === i ? { ...g, current: Math.max(0, current) } : g)));
  }
  function cycleGoalConfidence(i: number) {
    setGoals(goals.map((g, idx) => (idx === i ? { ...g, confidence: nextConfidence(g.confidence) } : g)));
  }
  function removeGoal(i: number) {
    setGoals(goals.filter((_, idx) => idx !== i));
  }

  function onEnter(e: KeyboardEvent, fn: () => void) {
    if (e.key === "Enter") { e.preventDefault(); fn(); }
  }

  const primary = COLOR_PRIMARY[project.color];
  const totalTasks = doneCount + projectTasks.length;
  const pct = totalTasks > 0 ? Math.round((doneCount / totalTasks) * 100) : 0;
  const goalsDone = goals.filter((g) => g.done).length;
  const focusHours = focusMinutes > 0 ? (focusMinutes / 60).toFixed(1) : "0";

  return (
    <div className="fade-in w-full px-4 sm:px-7 py-6 sm:py-7">
      <BackLink onClick={() => navigate("/projects")} label={t("project.page.title")} />

      {/* Header — the project's identity, read-only. Name, emoji, category and
          colour change in one place: the Edit dialog (same as creating a
          project), so nothing on the page can be renamed by a stray click. */}
      <div className="flex items-center gap-3.5 mt-3 mb-6">
        <span
          aria-hidden="true"
          className="flex-shrink-0 flex items-center justify-center w-12 h-12 rounded-xl text-[24px]"
          style={{ background: primary, color: "var(--text-inverse)" }}
        >
          {project.emoji || "📁"}
        </span>
        <div className="flex-1 min-w-0">
          <h1 className="text-[20px] font-semibold text-text-primary leading-tight truncate" title={project.name}>
            {project.name}
          </h1>
          <div className="flex items-center gap-2 mt-1 text-[12.5px]">
            {project.category ? (
              <span className="inline-flex items-center rounded-md px-1.5 py-px text-text-secondary" style={{ background: "var(--bg-elevated)", border: "1px solid var(--border-faint)" }}>
                {project.category}
              </span>
            ) : (
              <span className="text-text-faint">{t("project.category.none")}</span>
            )}
            {project.status === "archived" && (
              <span className="text-text-faint">· {t("project.status.archived")}</span>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={() => setEditOpen(true)}
          aria-haspopup="dialog"
          aria-label={t("project.edit")}
          title={t("project.edit")}
          className="btn btn-secondary flex-shrink-0"
        >
          <IconEdit size={13} />
          <span className="hidden sm:inline">{t("project.editShort")}</span>
        </button>
      </div>

      {/* Toolbar — laid out like the Matrix's: the main action (New task, same
          button and same dialog as everywhere else) first, then the project's
          views, and the rarely used archive and delete behind ⋯. */}
      <div className="flex flex-wrap items-center gap-2 mb-6">
        <button
          type="button"
          className="btn btn-primary flex-shrink-0"
          onClick={() => openQuickCreate({ projectId: pid })}
        >
          <IconPlus size={14} />
          {t("action.newTask")}
        </button>
        {/* Notes live behind this button (no section on the page); a dot marks
            a project that has some. */}
        <button
          type="button"
          onClick={() => setNotesOpen(true)}
          aria-haspopup="dialog"
          aria-label={t("project.content.title")}
          data-has-notes={project.content ? "true" : "false"}
          className="btn btn-secondary relative flex-shrink-0"
        >
          <IconNote size={13} />
          {t("project.content.title")}
          {project.content && (
            <span
              aria-hidden="true"
              className="w-1.5 h-1.5 rounded-full"
              style={{ background: "var(--accent-primary)" }}
            />
          )}
        </button>
        <button
          type="button"
          onClick={() => setStagesOpen((v) => !v)}
          aria-expanded={stagesOpen}
          aria-controls="project-stages"
          aria-label={t("stage.toggle")}
          className="btn btn-secondary flex-shrink-0"
          style={stagesOpen ? { color: "var(--accent-primary)", background: "var(--accent-fog)", borderColor: "var(--accent-edge)" } : undefined}
        >
          <IconStages size={13} />
          {t("stage.toggle")}
          {(project.stages?.length ?? 0) > 0 && (
            <span className="tabular-nums text-[10.5px] opacity-70">{project.stages?.length}</span>
          )}
        </button>
        <TaskHistoryButton
          projectId={project.id}
          projectName={project.name}
          className="btn btn-secondary flex-shrink-0"
        />
        <button type="button" onClick={() => setBriefOpen(true)} className="btn btn-secondary flex-shrink-0">
          <IconShare size={13} />
          {t("project.brief.button")}
        </button>
        <div className="flex-1" />
        <div className="relative" ref={moreWrapRef}>
          <button
            type="button"
            onClick={() => setMoreOpen((v) => !v)}
            aria-haspopup="menu"
            aria-expanded={moreOpen}
            aria-label={t("project.more")}
            title={t("project.more")}
            className="btn btn-secondary flex-shrink-0"
            style={{ paddingLeft: 8, paddingRight: 8 }}
          >
            <IconMore size={14} />
          </button>
          {moreOpen && (
            <>
              <div
                role="menu"
                aria-label={t("project.more")}
                className="absolute right-0 top-full mt-1 z-[61] min-w-[200px] rounded-xl border py-1.5"
                style={{ background: "var(--bg-elevated)", borderColor: "var(--border-strong)", boxShadow: "var(--shadow-lifted)" }}
              >
                <MenuItem
                  label={project.status === "archived" ? t("project.unarchive") : t("project.archive")}
                  onSelect={() => {
                    setMoreOpen(false);
                    // Archiving is disruptive (hides the project) → confirm. Unarchiving
                    // is harmless, so it needs none.
                    if (project.status === "archived") update(project.id, { status: "active" });
                    else setConfirmKind("archive");
                  }}
                />
                <MenuItem
                  label={t("project.delete")}
                  icon={<IconTrash size={13} />}
                  danger
                  onSelect={() => { setMoreOpen(false); setConfirmKind("delete"); }}
                />
              </div>
            </>
          )}
        </div>
      </div>

      {/* Overview band — the whole picture at a glance (#246 PR2):
          progress ring + tasks done/total + goals + focus hours + status. */}
      <div
        className="grid grid-cols-4 sm:flex sm:flex-wrap items-center gap-x-6 gap-y-3 rounded-xl px-4 py-3 mb-6"
        style={{ background: "var(--bg-elevated)", border: "1px solid var(--border-default)" }}
      >
        {/* Phones: the ring takes the first row, the four numbers share the second */}
        <div className="col-span-4 sm:col-span-1 flex items-center gap-2.5">
          <ProgressRing pct={pct} color={primary} size={44} stroke={4} />
          <div className="leading-tight">
            <div className="text-lg font-semibold tabular-nums text-text-primary">{pct}%</div>
            <div className="text-[11px] text-text-muted">{t("project.progress.label")}</div>
          </div>
        </div>
        <OverviewStat label={t("project.tasks.title")} value={`${doneCount}/${totalTasks}`} />
        <OverviewStat label={t("project.overview.goals")} value={`${goalsDone}/${goals.length}`} icon="🎯" />
        <OverviewStat label={t("project.overview.focus")} value={`${focusHours}h`} />
        <OverviewStat
          label={t("project.overview.status")}
          value={project.status === "archived" ? t("project.status.archived") : t("project.status.active")}
        />
        {openValue.length > 0 && (
          <OverviewStat
            testId="overview-value"
            label={t("task.value")}
            value={formatValueTotals(openValue, locale)}
            color="var(--accent-primary)"
            className="col-span-4 sm:col-span-1"
          />
        )}
      </div>


      {/* Stages — the project's workflow, with how many tasks sit in each */}
      {stagesOpen && (
        <div id="project-stages">
          <Section title={t("stage.section")}>
            <ProjectStagesEditor project={project} tasks={projectTasks} />
          </Section>
        </div>
      )}

      {/* Tasks */}
      <Section
        title={t("project.tasks.title")}
        extra={
          <div className="flex items-center gap-2 normal-case tracking-normal">
            <button
              type="button"
              onClick={() => setAddExistingOpen(true)}
              className="text-[11px] font-medium text-text-muted hover:text-text-primary transition-colors"
            >
              {t("project.tasks.addExisting")}
            </button>
            <div className="flex items-center rounded-md overflow-hidden" style={{ border: "1px solid var(--border-default)" }}>
              {(["list", "board"] as const).map((v) => (
                <button
                  key={v}
                  onClick={() => setTaskView(v)}
                  aria-pressed={taskView === v}
                  className="text-[11px] font-medium px-2 py-0.5 transition-colors"
                  style={{
                    background: taskView === v ? "var(--bg-elevated)" : "transparent",
                    color: taskView === v ? "var(--text-primary)" : "var(--text-muted)",
                  }}
                >
                  {t(`project.view.${v}`)}
                </button>
              ))}
            </div>
          </div>
        }
      >
        {projectTasks.length === 0 && (
          <div
            className="flex flex-col items-center gap-2 rounded-xl px-4 py-6 mb-2 text-center"
            style={{ border: "1px dashed var(--border-default)" }}
          >
            <p className="text-sm text-text-muted">{t("project.tasks.empty")}</p>
            <button type="button" className="btn btn-secondary" onClick={() => openQuickCreate({ projectId: pid })}>
              <IconPlus size={13} />
              {t("action.newTask")}
            </button>
          </div>
        )}
        {projectTasks.length > 0 && taskView === "board" ? (
          <ProjectBoard tasks={projectTasks} />
        ) : (
          <ProjectTaskGroups
            project={project}
            tasks={projectTasks}
            onAddTask={(sectionId) => openQuickCreate({ projectId: pid, sectionId: sectionId ?? undefined })}
          />
        )}
      </Section>

      {/* Key goals — after the tasks: the work comes first, the targets it serves below */}
      <Section title={t("project.goals.title")}>
        {goals.length === 0 && <p className="text-xs text-text-faint mb-2">{t("project.goals.empty")}</p>}
        <div className="flex flex-col gap-1.5 mb-2">
          {goals.map((g, i) => (
            <GoalItem
              key={i}
              goal={g}
              deleteLabel={t("common.delete")}
              onToggle={() => toggleGoal(i)}
              onRemove={() => setPendingGoalRemove(i)}
              onSetCurrent={(v) => setGoalCurrent(i, v)}
              onCycleConfidence={() => cycleGoalConfidence(i)}
            />
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <input
            value={newGoal}
            onChange={(e) => setNewGoal(e.target.value)}
            onKeyDown={(e) => onEnter(e, addGoal)}
            placeholder={t("project.goals.placeholder")}
            className="inline-input flex-1 min-w-[140px] text-sm"
          />
          <GroupedNumberInput
            value={newGoalStart}
            onValueChange={(v) => { setNewGoalStart(v); setGoalNumberError(null); }}
            onKeyDown={(e) => onEnter(e, addGoal)}
            placeholder={t("project.goals.start")}
            aria-label={t("project.goals.start")}
            aria-invalid={goalNumberError?.start || undefined}
            className="inline-input w-24 text-sm tabular-nums"
          />
          <GroupedNumberInput
            value={newGoalTarget}
            onValueChange={(v) => { setNewGoalTarget(v); setGoalNumberError(null); }}
            onKeyDown={(e) => onEnter(e, addGoal)}
            placeholder={t("project.goals.target")}
            aria-label={t("project.goals.target")}
            aria-invalid={goalNumberError?.target || undefined}
            className="inline-input w-24 text-sm tabular-nums"
          />
          <input
            value={newGoalUnit}
            onChange={(e) => setNewGoalUnit(e.target.value)}
            onKeyDown={(e) => onEnter(e, addGoal)}
            placeholder={t("project.goals.unit")}
            aria-label={t("project.goals.unit")}
            maxLength={12}
            className="inline-input w-16 text-sm"
          />
          <button onClick={addGoal} aria-label={t("project.goals.add")} className="text-text-secondary hover:text-text-primary transition-colors">
            <IconPlus size={16} />
          </button>
        </div>
        {goalNumberError && (
          <p role="alert" className="mt-1.5 text-xs" style={{ color: "var(--status-urgent)" }}>
            {t("project.goals.numberInvalid")}
          </p>
        )}
      </Section>

      {briefOpen && (
        <ProjectBriefCard
          project={project}
          brief={computeProjectBrief({
            project,
            tasks: tasks.filter((tk) => tk.project_id === pid),
            completed: completedHistory,
            today: new Date(),
          })}
          userName={userName}
          onClose={() => setBriefOpen(false)}
        />
      )}

      {addExistingOpen && (
        <AddExistingTaskModal projectId={pid} onClose={() => setAddExistingOpen(false)} />
      )}

      {editOpen && <ProjectFormModal project={project} onClose={() => setEditOpen(false)} />}

      {notesOpen && (
        <ProjectNotesModal
          value={project.content}
          onChange={(json) => update(pid, { content: json || undefined })}
          onClose={() => setNotesOpen(false)}
        />
      )}

      <ConfirmDialog
        open={confirmKind === "archive"}
        title={t("project.archiveConfirm.title")}
        message={t("project.archiveConfirm")}
        confirmLabel={t("project.archive")}
        onConfirm={() => { update(project.id, { status: "archived" }); setConfirmKind(null); }}
        onCancel={() => setConfirmKind(null)}
      />
      <ConfirmDialog
        open={confirmKind === "delete"}
        danger
        title={t("project.deleteConfirm.title")}
        message={t("project.deleteConfirm")}
        confirmLabel={t("project.delete")}
        onConfirm={() => { setConfirmKind(null); remove(project.id); navigate("/projects"); }}
        onCancel={() => setConfirmKind(null)}
      />
      <ConfirmDialog
        open={pendingGoalRemove !== null}
        danger
        title={t("project.goal.delete.confirm.title")}
        message={t("project.goal.delete.confirm")}
        detail={pendingGoalRemove !== null ? goals[pendingGoalRemove]?.text : undefined}
        confirmLabel={t("common.delete")}
        onConfirm={() => { if (pendingGoalRemove !== null) removeGoal(pendingGoalRemove); setPendingGoalRemove(null); }}
        onCancel={() => setPendingGoalRemove(null)}
      />
    </div>
  );
}

function MenuItem({ label, onSelect, danger, icon }: { label: string; onSelect: () => void; danger?: boolean; icon?: React.ReactNode }) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onSelect}
      className="w-full flex items-center gap-2 text-left px-3.5 py-2 text-[13px] font-medium hover:bg-subtle transition-colors"
      style={{ color: danger ? "var(--status-urgent)" : "var(--text-secondary)" }}
    >
      {icon}
      {label}
    </button>
  );
}

function BackLink({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <button onClick={onClick} className="flex items-center gap-1 text-xs text-text-secondary hover:text-text-primary transition-colors">
      <IconArrowLeft size={14} />
      {label}
    </button>
  );
}

/** A key-goal row: a numeric KPI (progress bar + editable current) when it has
 * a target, otherwise a plain checkbox objective. */
function GoalItem({
  goal,
  deleteLabel,
  onToggle,
  onRemove,
  onSetCurrent,
  onCycleConfidence,
}: {
  goal: ProjectGoal;
  deleteLabel: string;
  onToggle: () => void;
  onRemove: () => void;
  onSetCurrent: (v: number) => void;
  onCycleConfidence: () => void;
}) {
  const t = useT();
  const locale = useAppStore((s) => s.locale);
  // Default an unset current to the baseline (matching goalPct), so the editor
  // and the progress bar agree for a KPI goal that hasn't been checked in yet.
  const goalCurrent = goal.current ?? goal.start ?? 0;
  const [curDraft, setCurDraft] = useState(groupDigits(String(goalCurrent)));
  useEffect(() => { setCurDraft(groupDigits(String(goalCurrent))); }, [goalCurrent]);

  if (!isKpiGoal(goal)) {
    return (
      <div className="flex items-center gap-2 group">
        <button
          role="checkbox"
          aria-checked={goal.done}
          aria-label={goal.text}
          onClick={onToggle}
          className="flex-shrink-0 flex items-center justify-center w-[18px] h-[18px] rounded transition-all"
          style={{
            border: `1px solid ${goal.done ? "var(--accent-primary)" : "var(--border-strong)"}`,
            background: goal.done ? "var(--accent-primary)" : "transparent",
            color: "var(--text-inverse)",
          }}
        >
          {goal.done && <IconCheck size={11} strokeWidth={2.5} />}
        </button>
        <span className="flex-1 text-sm" style={{ color: goal.done ? "var(--text-faint)" : "var(--text-primary)", textDecoration: goal.done ? "line-through" : "none" }}>
          {goal.text}
        </span>
        <button
          onClick={onRemove}
          aria-label={`${deleteLabel}: ${goal.text}`}
          className="flex-shrink-0 opacity-0 group-hover:opacity-100 hover-reveal text-text-faint hover:text-text-secondary transition-opacity"
        >
          <IconClose size={13} />
        </button>
      </div>
    );
  }

  const pct = goalPct(goal);
  function commitCurrent() {
    const n = parseGroupedNumber(curDraft);
    // Blank or unreadable puts the stored value back — never a silent reset to 0.
    if (n === null || !Number.isFinite(n)) {
      setCurDraft(groupDigits(String(goalCurrent)));
      return;
    }
    if (n !== goalCurrent) onSetCurrent(n);
  }
  return (
    <div className="group rounded-lg p-2.5" style={{ background: "var(--bg-elevated)", border: "1px solid var(--border-default)" }}>
      <div className="flex items-center gap-2 mb-1.5">
        <span className="flex-1 text-sm font-medium text-text-primary truncate">{goal.text}</span>
        <button
          type="button"
          onClick={onCycleConfidence}
          aria-label={`${t("project.goal.confidence.set")}: ${goal.text}`}
          className="flex-shrink-0 flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium transition-colors"
          style={goal.confidence
            ? { border: `1px solid ${CONFIDENCE_COLOR[goal.confidence]}`, color: CONFIDENCE_COLOR[goal.confidence] }
            : { border: "1px dashed var(--border-strong)", color: "var(--text-faint)" }}
        >
          {goal.confidence && (
            <span className="rounded-full" style={{ width: 6, height: 6, background: CONFIDENCE_COLOR[goal.confidence] }} />
          )}
          {goal.confidence ? t(`project.goal.confidence.${goal.confidence}`) : t("project.goal.confidence.set")}
        </button>
        <span className="text-sm font-semibold tabular-nums" style={{ color: "var(--accent-primary)" }}>{pct}%</span>
        <button
          onClick={onRemove}
          aria-label={`${deleteLabel}: ${goal.text}`}
          className="flex-shrink-0 opacity-0 group-hover:opacity-100 hover-reveal text-text-faint hover:text-text-secondary transition-opacity"
        >
          <IconClose size={13} />
        </button>
      </div>
      <div className="h-2 rounded-full overflow-hidden mb-1.5" style={{ background: "var(--border-default)" }}>
        <div className="h-full rounded-full transition-all" style={{ width: `${pct}%`, background: "var(--accent-primary)" }} />
      </div>
      <div className="flex flex-wrap items-center gap-1 text-xs text-text-muted tabular-nums">
        {goal.start ? <span className="text-text-faint">{formatNumber(goal.start, locale)} →</span> : null}
        <GroupedNumberInput
          value={curDraft}
          onValueChange={setCurDraft}
          onBlur={commitCurrent}
          onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
          aria-label={goal.text}
          className="inline-input text-xs tabular-nums"
          style={{ width: `calc(${Math.max(4, curDraft.length)}ch + 18px)` }}
        />
        <span>/ {formatNumber(goal.target ?? 0, locale)}{goal.unit ? ` ${goal.unit}` : ""}</span>
      </div>
    </div>
  );
}

function OverviewStat({
  label,
  value,
  icon,
  color,
  testId,
  className = "",
}: {
  label: string;
  value: string;
  icon?: string;
  color?: string;
  testId?: string;
  className?: string;
}) {
  return (
    <div data-testid={testId} className={`leading-tight ${className}`}>
      <div className="text-lg font-semibold tabular-nums text-text-primary" style={color ? { color } : undefined}>
        {icon && <span className="mr-1">{icon}</span>}
        {value}
      </div>
      <div className="text-[11px] text-text-muted">{label}</div>
    </div>
  );
}

function Section({ title, children, extra }: { title: string; children: React.ReactNode; extra?: React.ReactNode }) {
  return (
    <section className="mt-7">
      <div data-section-header className="flex items-center justify-between gap-2 mb-2.5">
        <div className="text-[11px] font-semibold uppercase tracking-[0.1em] text-text-faint">{title}</div>
        {extra}
      </div>
      {children}
    </section>
  );
}
