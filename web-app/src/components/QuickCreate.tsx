import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { IconChevronRight, IconClose, IconSparkle } from "@/components/icons";
import { Spinner } from "@/components/Spinner";
import { useT } from "@/i18n/useT";
import { useAppStore } from "@/store/useAppStore";
import { useTasksStore } from "@/store/useTasksStore";
import { usePeopleStore } from "@/store/usePeopleStore";
import { useProjectsStore } from "@/store/useProjectsStore";
import { AssigneePicker } from "@/components/AssigneePicker";
import { DraftExitDialog } from "@/components/DraftExitDialog";
import { QuadrantPicker } from "@/components/taskForm/QuadrantPicker";
import { DuePicker } from "@/components/taskForm/DuePicker";
import { DurationStepper } from "@/components/taskForm/DurationStepper";
import { RecurrencePicker } from "@/components/taskForm/RecurrencePicker";
import { useTaskDraftsStore, type CreateDraft } from "@/store/useTaskDraftsStore";
import { ProjectSelect } from "@/components/ProjectSelect";
import { TagInput } from "@/components/TagInput";
import { RiskLevelPicker, SuccessRateField } from "@/components/taskForm/AssessmentFields";
import { ValueField } from "@/components/taskForm/ValueField";
import { formatValue } from "@/lib/taskValue";
import { ScheduledStartField } from "@/components/taskForm/ScheduledStartField";
import { ProjectPlacementFields } from "@/components/taskForm/ProjectPlacementFields";
import { FormGroupTitle } from "@/components/taskForm/FormGroupTitle";
import { FieldLabel } from "@/components/taskForm/FieldLabel";
import { derivePlanTags } from "@/utils/planFilters";
import { fmtDuration, fmtScheduledStart, toISODate } from "@/lib/format";
import type { Quadrant, TaskRecurrence, TaskRiskLevel, TaskValueCurrency } from "@/types/task";


interface QuickCreateProps {
  initialQuadrant?: Quadrant;
  initialTitle?: string;
  /** When set, the created task is filed under this project. */
  projectId?: string;
  /** Group inside `projectId` to file the task into (only while that project stays selected). */
  sectionId?: string;
  onClose: () => void;
  onCreated?: () => void;
}


/**
 * Modal for creating a task quickly. It closes only from its X (or Cancel):
 * Escape and clicks outside are ignored, so typed input is never lost by
 * accident. What is typed is saved as a draft as you go; closing with input
 * asks whether to keep it, and a kept draft is restored the next time the
 * form opens (even after a reload).
 */
export function QuickCreate({ initialQuadrant = "Q2", initialTitle, projectId, sectionId, onClose, onCreated }: QuickCreateProps) {
  const t = useT();
  const locale = useAppStore((s) => s.locale);
  const create = useTasksStore((s) => s.create);
  const parseTaskText = useTasksStore((s) => s.parseTaskText);
  const allTasks = useTasksStore((s) => s.tasks);
  const tagSuggestions = useMemo(() => derivePlanTags(allTasks), [allTasks]);
  const people = usePeopleStore((s) => s.people);
  const projects = useProjectsStore((s) => s.projects);

  const todayISO = toISODate(new Date());

  // What a fresh form holds in this context (where it was opened from).
  const defaults: CreateDraft = {
    title: initialTitle ?? "",
    quadrant: initialQuadrant,
    duration: 30,
    dueDate: todayISO,
    assigneeIds: [],
    recurrence: "none",
    tags: [],
    projectId: projectId ?? null,
    desc: "",
    successRate: null,
    riskLevel: null,
    valueAmount: null,
    valueCurrency: null,
    scheduledStart: "",
    sectionId: sectionId ?? null,
    stageId: null,
  };
  const saveCreateDraft = useTaskDraftsStore((s) => s.saveCreateDraft);
  const clearCreateDraft = useTaskDraftsStore((s) => s.clearCreateDraft);
  // An unfinished task from last time wins over the context defaults — unless
  // the form was opened with text of its own (e.g. typed in the command palette).
  const [restored, setRestored] = useState<CreateDraft | null>(() =>
    initialTitle ? null : useTaskDraftsStore.getState().createDraft,
  );
  // A draft saved by an older version lacks the newer fields: fill them in.
  const start: CreateDraft = restored ? { ...defaults, ...restored } : defaults;

  const [title, setTitle] = useState(start.title);
  const [busy, setBusy] = useState(false);
  const [quadrant, setQuadrant] = useState<Quadrant>(start.quadrant);
  const [duration, setDuration] = useState(start.duration);
  const [dueDate, setDueDate] = useState<string>(start.dueDate);
  const [assigneeIds, setAssigneeIds] = useState<string[]>(start.assigneeIds);
  const [recurrence, setRecurrence] = useState<TaskRecurrence>(start.recurrence);
  const [tags, setTags] = useState<string[]>(start.tags);
  // Owning project — prefilled from the `projectId` prop (e.g. when opened from
  // a project detail page) but user-selectable everywhere else (#211).
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(start.projectId);
  const [desc, setDesc] = useState(start.desc);
  const [successRate, setSuccessRate] = useState<number | null>(start.successRate);
  const [riskLevel, setRiskLevel] = useState<TaskRiskLevel | null>(start.riskLevel);
  const [valueAmount, setValueAmount] = useState<number | null>(start.valueAmount);
  const [valueCurrency, setValueCurrency] = useState<TaskValueCurrency | null>(start.valueCurrency);
  // An amount that can't be read blocks creating, so it is never saved as "no value".
  const [valueInvalid, setValueInvalid] = useState(false);
  const [scheduledStart, setScheduledStart] = useState(start.scheduledStart);
  const [sectionChoice, setSectionChoice] = useState<string | null>(start.sectionId);
  const [stageChoice, setStageChoice] = useState<string | null>(start.stageId);
  // Group and stage belong to the selected project: offer its own, and drop a
  // choice that isn't one of them. The group the form was opened into counts
  // even before the project's groups have loaded.
  const selectedProject = projects.find((p) => p.id === selectedProjectId);
  const projectSections = selectedProject?.sections ?? [];
  const projectStages = selectedProject?.stages ?? [];
  const effectiveSectionId =
    sectionChoice &&
    (projectSections.some((s) => s.id === sectionChoice) ||
      (selectedProjectId === (projectId ?? null) && sectionChoice === sectionId))
      ? sectionChoice
      : null;
  const effectiveStageId = stageChoice && projectStages.some((s) => s.id === stageChoice) ? stageChoice : null;
  const [exitOpen, setExitOpen] = useState(false);
  // "More options" starts folded, unless a restored draft set something there.
  const [moreOpen, setMoreOpen] = useState(
    () =>
      start.duration !== defaults.duration ||
      start.recurrence !== defaults.recurrence ||
      start.tags.length > 0 ||
      start.assigneeIds.length > 1 ||
      start.projectId !== defaults.projectId ||
      start.desc.trim() !== "" ||
      start.successRate !== null ||
      start.riskLevel !== null ||
      start.valueAmount !== null ||
      start.scheduledStart !== "" ||
      start.stageId !== null,
  );

  const snapshot: CreateDraft = {
    title, quadrant, duration, dueDate, assigneeIds, recurrence, tags, projectId: selectedProjectId,
    desc, successRate, riskLevel, valueAmount, valueCurrency, scheduledStart, sectionId: sectionChoice, stageId: stageChoice,
  };
  const snapshotKey = JSON.stringify(snapshot);

  // What is set under "More options", shown on its toggle while folded.
  const moreSummary: string[] = [];
  if (desc.trim()) moreSummary.push(t("edit.desc"));
  if (riskLevel) moreSummary.push(t(`task.risk.${riskLevel}`));
  if (successRate !== null) moreSummary.push(`${successRate}%`);
  if (valueAmount !== null && valueCurrency) moreSummary.push(formatValue(valueAmount, valueCurrency, locale, { compact: true }));
  if (scheduledStart) moreSummary.push(fmtScheduledStart(scheduledStart, locale));
  if (assigneeIds.length > 1) {
    moreSummary.push(t("qc.more.collaborators").replace("{n}", String(assigneeIds.length - 1)));
  }
  const projectName = selectedProjectId ? projects.find((p) => p.id === selectedProjectId)?.name : undefined;
  if (projectName) moreSummary.push(projectName);
  const sectionName = projectSections.find((s) => s.id === effectiveSectionId)?.name;
  if (sectionName && effectiveSectionId !== defaults.sectionId) moreSummary.push(sectionName);
  const stageName = projectStages.find((s) => s.id === effectiveStageId)?.name;
  if (stageName) moreSummary.push(stageName);
  if (duration !== defaults.duration) moreSummary.push(fmtDuration(duration, locale));
  if (recurrence !== "none") moreSummary.push(t(`task.recurrence.${recurrence}`));
  if (tags.length > 0) moreSummary.push(tags.map((tag) => `#${tag}`).join(" "));
  const dirty = snapshotKey !== JSON.stringify(defaults);

  // Save the draft as it changes (not on mount, so merely opening the form
  // never overwrites or clears a draft). Back at the defaults = nothing to keep.
  const lastSaved = useRef(snapshotKey);
  useEffect(() => {
    if (snapshotKey === lastSaved.current) return;
    lastSaved.current = snapshotKey;
    if (dirty) saveCreateDraft(JSON.parse(snapshotKey) as CreateDraft);
    else clearCreateDraft();
  }, [snapshotKey, dirty, saveCreateDraft, clearCreateDraft]);

  /** The X / Cancel: close at once if there is nothing to keep, else ask. */
  function requestClose() {
    if (dirty) setExitOpen(true);
    else onClose();
  }

  function resetToDefaults() {
    setTitle(defaults.title);
    setQuadrant(defaults.quadrant);
    setDuration(defaults.duration);
    setDueDate(defaults.dueDate);
    setAssigneeIds(defaults.assigneeIds);
    setRecurrence(defaults.recurrence);
    setTags(defaults.tags);
    setSelectedProjectId(defaults.projectId);
    setDesc(defaults.desc);
    setSuccessRate(defaults.successRate);
    setRiskLevel(defaults.riskLevel);
    setValueAmount(defaults.valueAmount);
    setValueCurrency(defaults.valueCurrency);
    setScheduledStart(defaults.scheduledStart);
    setSectionChoice(defaults.sectionId);
    setStageChoice(defaults.stageId);
    clearCreateDraft();
    setRestored(null);
  }
  const [aiMode, setAiMode] = useState(false);
  const [aiText, setAiText] = useState("");
  const [aiParsing, setAiParsing] = useState(false);

  // Keep refs to the latest callbacks so the keydown listener is registered
  // only once but always calls the current version (avoids stale closures).
  // Escape deliberately does nothing here: only the X closes the form.
  const submitRef = useRef(submit);
  const exitOpenRef = useRef(exitOpen);
  useEffect(() => { submitRef.current = submit; }, [submit]);
  useEffect(() => { exitOpenRef.current = exitOpen; }, [exitOpen]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !exitOpenRef.current) submitRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  async function handleAiParse() {
    if (!aiText.trim() || aiParsing) return;
    setAiParsing(true);
    try {
      const result = await parseTaskText(aiText.trim(), locale);
      setTitle(result.title);
      if (result.quadrant && result.quadrant !== "unclassified") {
        setQuadrant(result.quadrant as Quadrant);
      }
      if (result.due) {
        setDueDate(result.due);
      }
      if (result.duration) {
        setDuration(result.duration);
      }
      setAiMode(false);
    } catch {
      // Silently fall back — don't block the user
    } finally {
      setAiParsing(false);
    }
  }

  async function submit() {
    if (!title.trim() || busy || valueInvalid) return;
    setBusy(true);
    try {
      await create({
        title: { en: title.trim(), zh: title.trim() },
        quadrant,
        today: dueDate === todayISO,
        due: dueDate || null,
        duration,
        pomos_total: Math.max(1, Math.ceil(duration / 25)),
        assignee_ids: assigneeIds,
        recurrence,
        tags,
        desc: desc.trim() ? { en: desc.trim(), zh: desc.trim() } : null,
        success_rate: successRate,
        risk_level: riskLevel,
        value_amount: valueAmount,
        value_currency: valueAmount === null ? null : valueCurrency,
        scheduled_start: scheduledStart || null,
        ...(selectedProjectId ? { project_id: selectedProjectId } : {}),
        ...(effectiveSectionId ? { section_id: effectiveSectionId } : {}),
        ...(effectiveStageId ? { stage_id: effectiveStageId } : {}),
      });
      // Created: the draft has done its job.
      lastSaved.current = JSON.stringify(defaults);
      clearCreateDraft();
      onCreated?.();
    } finally {
      setBusy(false);
    }
  }

  return createPortal(
    // No click-outside close: a stray click must not throw away what was typed.
    <div
      className="task-dialog-backdrop fade-in z-[150]"
      style={{ background: "rgba(8, 11, 10, 0.6)", backdropFilter: "blur(6px)" }}
    >
      <div
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        className="task-dialog border rounded-[14px] bg-elevated shadow-lifted"
        style={{
          borderColor: "var(--accent-edge)",
          boxShadow: "var(--shadow-lifted), 0 0 60px var(--accent-fog)",
        }}
      >
        {/* Header */}
        <header className="flex items-start gap-3 px-[18px] py-4 border-b border-border-faint">
          <span className="lumo-glyph" style={{ width: 14, height: 14, marginTop: 3 }}>
            <span className="halo" />
            <span className="core" />
          </span>
          <div className="flex-1 min-w-0">
            <div className="text-[13px] font-semibold text-text-primary">{t("qc.title")}</div>
            <div className="mt-0.5 text-[11px] text-text-muted">
              {t("qc.subtitle")}
            </div>
          </div>
          <button
            onClick={() => setAiMode((v) => !v)}
            title={t("qc.ai")}
            className="flex-shrink-0 flex items-center gap-1 px-2 h-6 rounded-md text-[10px] font-semibold transition-colors"
            style={{
              background: aiMode ? "var(--accent-fog)" : "transparent",
              border: `1px solid ${aiMode ? "var(--accent-edge)" : "var(--border-default)"}`,
              color: aiMode ? "var(--accent-primary)" : "var(--text-muted)",
            }}
          >
            <IconSparkle size={10} />
            {t("qc.ai")}
          </button>
          <button
            onClick={requestClose}
            aria-label={t("qc.close")}
            title={t("qc.close")}
            className="flex-shrink-0 flex items-center justify-center w-6 h-6 rounded-md text-text-muted border border-border-default bg-transparent hover:bg-subtle hover:text-text-primary hover:border-border-strong transition-colors"
          >
            <IconClose size={12} />
          </button>
        </header>

        {restored && (
          <div
            role="status"
            className="flex items-center gap-2 px-[18px] py-2 text-[11.5px] border-b border-border-faint"
            style={{ background: "var(--accent-fog)", color: "var(--accent-primary)" }}
          >
            <span className="flex-1 min-w-0 truncate">{t("draft.restored")}</span>
            <button
              type="button"
              onClick={resetToDefaults}
              className="flex-shrink-0 rounded px-1.5 py-0.5 font-medium text-text-secondary hover:text-text-primary transition-colors"
            >
              {t("draft.clear")}
            </button>
          </div>
        )}

        {/* Body — the only part that scrolls; header and footer stay put */}
        <div className="task-dialog__body px-[18px] py-4 flex flex-col gap-4">
          {/* AI Parse input */}
          {aiMode && (
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-[0.08em] mb-1.5" style={{ color: "var(--accent-primary)" }}>
                {t("qc.ai")}
              </div>
              <div className="flex gap-2">
                <input
                  autoFocus
                  value={aiText}
                  onChange={(e) => setAiText(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") handleAiParse(); }}
                  placeholder={t("qc.ai.placeholder")}
                  className="input flex-1"
                  style={{ height: 40, fontSize: 13 }}
                />
                <button
                  onClick={handleAiParse}
                  disabled={!aiText.trim() || aiParsing}
                  className="flex-shrink-0 px-3 rounded-md text-[12px] font-semibold text-text-inverse disabled:opacity-50 transition-opacity"
                  style={{ background: "var(--accent-primary)" }}
                >
                  {aiParsing ? t("qc.ai.parsing") : t("qc.ai.parse")}
                </button>
              </div>
              <div className="mt-1 text-[10px] text-text-faint">{t("qc.ai.hint")}</div>
            </div>
          )}

          {/* Title */}
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-[0.08em] text-text-faint mb-1.5">
              {locale === "zh" ? "任务" : "Task"}
            </div>
            <input
              autoFocus={!aiMode}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t("qc.placeholder")}
              className="input"
              style={{ height: 40, fontSize: 14, fontWeight: 500 }}
            />
          </div>

          <QuadrantPicker value={quadrant} onChange={setQuadrant} />

          <DuePicker value={dueDate} onChange={setDueDate} />

          {/* Owner (主责任人) — one person; collaborators live under More options */}
          {people.length > 0 && (
            <AssigneePicker people={people} value={assigneeIds} onChange={setAssigneeIds} part="primary" />
          )}

          {/* More options: everything most tasks don't need. The toggle lists
              whatever is set inside, so nothing hides unnoticed. */}
          <div className="-mx-1">
            <button
              type="button"
              onClick={() => setMoreOpen((v) => !v)}
              aria-expanded={moreOpen}
              aria-controls="qc-more"
              className="w-full flex items-center gap-2 rounded-md px-1 py-1 text-left text-[12px] font-medium text-text-secondary hover:text-text-primary transition-colors"
            >
              <span
                aria-hidden="true"
                className="flex-shrink-0 text-text-faint transition-transform"
                style={{ transform: moreOpen ? "rotate(90deg)" : "none" }}
              >
                <IconChevronRight size={12} strokeWidth={2} />
              </span>
              <span className="flex-shrink-0">{t("qc.more")}</span>
              {!moreOpen && moreSummary.length > 0 && (
                <span className="flex-1 min-w-0 truncate text-[11px] font-normal" style={{ color: "var(--text-faint)" }}>
                  · {moreSummary.join(" · ")}
                </span>
              )}
            </button>
          </div>

          {moreOpen && (
            // Everything the task can carry, in the same groups and order as
            // the Edit form, so nothing has to wait for a later edit.
            <div id="qc-more" className="flex flex-col gap-4 -mt-1">
              <div>
                <FieldLabel>{t("edit.desc")}</FieldLabel>
                <textarea
                  value={desc}
                  onChange={(e) => setDesc(e.target.value)}
                  placeholder={t("edit.desc.placeholder")}
                  aria-label={t("edit.desc")}
                  rows={2}
                  className="input resize-y"
                  style={{ height: "auto", fontSize: 13, paddingTop: 8, paddingBottom: 8, lineHeight: "1.5" }}
                />
              </div>

              <FormGroupTitle>{t("edit.group.assessment")}</FormGroupTitle>
              <SuccessRateField value={successRate} onChange={setSuccessRate} />
              <RiskLevelPicker value={riskLevel} onChange={setRiskLevel} />
              <ValueField
                amount={valueAmount}
                currency={valueCurrency}
                onChange={(a, c) => { setValueAmount(a); setValueCurrency(c); }}
                onValidityChange={setValueInvalid}
              />

              <FormGroupTitle>{t("edit.group.schedule")}</FormGroupTitle>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <DurationStepper value={duration} onChange={setDuration} />
                <ScheduledStartField value={scheduledStart} onChange={setScheduledStart} />
              </div>
              <RecurrencePicker value={recurrence} onChange={setRecurrence} />

              <FormGroupTitle>{t("edit.group.organize")}</FormGroupTitle>
              {people.length > 0 && (
                <AssigneePicker people={people} value={assigneeIds} onChange={setAssigneeIds} part="collaborators" />
              )}

              {/* Project — single owning project (#211) */}
              {projects.length > 0 && (
                <div>
                  <FieldLabel>{t("project.select.label")}</FieldLabel>
                  <ProjectSelect
                    label={t("project.select.label")}
                    value={selectedProjectId}
                    onChange={setSelectedProjectId}
                    projects={projects}
                  />
                </div>
              )}
              <ProjectPlacementFields
                sections={projectSections}
                stages={projectStages}
                sectionId={effectiveSectionId}
                stageId={effectiveStageId}
                onSectionChange={setSectionChoice}
                onStageChange={setStageChoice}
              />

              {/* Tags */}
              <div>
                <FieldLabel>{t("edit.tags")}</FieldLabel>
                <TagInput
                  tags={tags}
                  onChange={setTags}
                  placeholder={t("edit.tags.placeholder")}
                  inputAriaLabel={t("edit.tags")}
                  suggestions={tagSuggestions}
                />
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <footer className="flex items-center justify-end gap-2 px-[18px] py-3 border-t border-border-faint">
          <button className="btn btn-ghost" onClick={requestClose}>{t("qc.cancel")}</button>
          <button className="btn btn-primary" style={{ minWidth: 76 }} disabled={!title.trim() || busy || valueInvalid} aria-busy={busy} aria-label={t("qc.create")} onClick={submit}>
            {busy ? <Spinner /> : t("qc.create")}
          </button>
        </footer>
      </div>
      <DraftExitDialog
        open={exitOpen}
        onKeep={() => {
          saveCreateDraft(snapshot);
          setExitOpen(false);
          onClose();
        }}
        onDiscard={() => {
          lastSaved.current = JSON.stringify(defaults);
          clearCreateDraft();
          setExitOpen(false);
          onClose();
        }}
        onContinue={() => setExitOpen(false)}
      />
    </div>,
    document.body,
  );
}
