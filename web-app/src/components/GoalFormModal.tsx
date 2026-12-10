import { useState } from "react";
import { createPortal } from "react-dom";
import { useModalA11y } from "@/hooks/useModalA11y";
import { IconClose } from "@/components/icons";
import { useT } from "@/i18n/useT";
import type { ProjectGoal } from "@/types/task";
import { Spinner } from "@/components/Spinner";
import { FieldLabel } from "@/components/taskForm/FieldLabel";
import { GroupedNumberInput } from "@/components/GroupedNumberInput";
import { groupDigits, parseGroupedNumber } from "@/lib/numberFormat";
import { goalPct } from "@/utils/goalKpi";

interface GoalFormModalProps {
  /** The goal being edited; omitted to create a new one. */
  goal?: ProjectGoal;
  /** Persist the goal. The dialog shows a spinner until it settles, then closes. */
  onSave: (goal: ProjectGoal) => void | Promise<void>;
  onClose: () => void;
}

/** A field's number: blank → null, unreadable → NaN. */
function readNumber(raw: string): number | null {
  return parseGroupedNumber(raw);
}
const isBad = (n: number | null) => n !== null && !Number.isFinite(n);
const show = (n: number | undefined) => (n === undefined ? "" : groupDigits(String(n)));

/**
 * Create- or edit-a-key-goal dialog: name, target, unit, current value and an
 * optional starting value. A blank target makes a plain yes/no goal; a target
 * above 0 makes a KPI tracked from start to target. Numbers group while typing
 * and an unreadable one is flagged (never saved as blank/0), so what is shown
 * is what is stored.
 */
export function GoalFormModal({ goal, onSave, onClose }: GoalFormModalProps) {
  const t = useT();
  const dialogRef = useModalA11y<HTMLDivElement>(onClose);
  const isEdit = !!goal;
  const isKpi = typeof goal?.target === "number" && goal.target > 0;

  const [text, setText] = useState(goal?.text ?? "");
  const [target, setTarget] = useState(isKpi ? show(goal?.target) : "");
  const [unit, setUnit] = useState(isKpi ? goal?.unit ?? "" : "");
  const [current, setCurrent] = useState(isKpi ? show(goal?.current ?? goal?.start) : "");
  const [start, setStart] = useState(isKpi ? show(goal?.start) : "");
  const [busy, setBusy] = useState(false);

  const targetNum = readNumber(target);
  const currentNum = readNumber(current);
  const startNum = readNumber(start);
  const targetBad = isBad(targetNum) || (targetNum !== null && targetNum <= 0);
  const currentBad = isBad(currentNum);
  const startBad = isBad(startNum);
  const name = text.trim();
  const canSave = name !== "" && !targetBad && !currentBad && !startBad && !busy;

  function build(): ProjectGoal {
    const keep: Pick<ProjectGoal, "done" | "confidence"> = { done: goal?.done ?? false };
    if (goal?.confidence) keep.confidence = goal.confidence;
    if (targetNum === null) return { text: name, ...keep };
    const base = startNum !== null && startNum > 0 ? startNum : undefined;
    const next: ProjectGoal = {
      text: name,
      ...keep,
      target: targetNum,
      current: Math.max(0, currentNum ?? base ?? 0),
    };
    if (base !== undefined) next.start = base;
    if (unit.trim()) next.unit = unit.trim();
    return next;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSave) return;
    setBusy(true);
    try {
      await onSave(build());
      onClose();
    } finally {
      setBusy(false);
    }
  }

  const title = isEdit ? t("project.goal.edit") : t("project.goal.new");
  const preview = canSave && targetNum !== null ? goalPct(build()) : null;
  const numberStyle = { height: 38, fontSize: 13 };

  return createPortal(
    <div
      className="task-dialog-backdrop fade-in z-[200]"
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
        style={{ borderColor: "var(--border-default)", minHeight: "auto" }}
      >
        <form onSubmit={handleSubmit} className="flex flex-col min-h-0 flex-1">
          <header className="flex items-center gap-3 px-[18px] py-4 border-b border-border-faint flex-shrink-0">
            <div className="flex-1 min-w-0">
              <h2 className="text-[13px] font-semibold text-text-primary">{title}</h2>
              <p className="mt-0.5 text-[11.5px] text-text-muted truncate">{t("project.goal.field.hint")}</p>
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
            <div>
              <FieldLabel>{t("project.goal.field.name")}</FieldLabel>
              <input
                autoFocus
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder={t("project.goals.placeholder")}
                aria-label={t("project.goal.field.name")}
                maxLength={200}
                className="input"
                style={{ height: 40, fontSize: 14, fontWeight: 500 }}
              />
            </div>

            <div className="grid grid-cols-[1fr_96px] gap-3">
              <NumberField
                label={t("project.goals.target")}
                value={target}
                onChange={setTarget}
                invalid={targetBad}
                error={t("project.goal.field.targetInvalid")}
                style={numberStyle}
              />
              <div>
                <FieldLabel>{t("project.goals.unit")}</FieldLabel>
                <input
                  value={unit}
                  onChange={(e) => setUnit(e.target.value)}
                  placeholder={t("project.goal.field.unitPlaceholder")}
                  aria-label={t("project.goals.unit")}
                  maxLength={12}
                  className="input"
                  style={numberStyle}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <NumberField
                label={t("project.goal.field.current")}
                value={current}
                onChange={setCurrent}
                invalid={currentBad}
                error={t("project.goal.field.numberInvalid")}
                style={numberStyle}
              />
              <NumberField
                label={t("project.goal.field.start")}
                value={start}
                onChange={setStart}
                invalid={startBad}
                error={t("project.goal.field.numberInvalid")}
                style={numberStyle}
              />
            </div>

            {preview !== null && (
              <div data-testid="goal-preview" className="flex items-center gap-2.5 text-xs text-text-muted">
                <div className="flex-1 h-2 rounded-full overflow-hidden" style={{ background: "var(--border-default)" }}>
                  <div className="h-full rounded-full" style={{ width: `${preview}%`, background: "var(--accent-primary)" }} />
                </div>
                <span>{t("project.goal.preview")}</span>
                <span className="tabular-nums font-semibold" style={{ color: "var(--accent-primary)" }}>{preview}%</span>
              </div>
            )}
          </div>

          <footer className="flex items-center justify-end gap-2 px-[18px] py-3 border-t border-border-faint flex-shrink-0">
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              {t("project.cancel")}
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              style={{ minWidth: 76 }}
              disabled={!canSave}
              aria-busy={busy}
              aria-label={isEdit ? t("project.save") : t("project.goals.add")}
            >
              {busy ? <Spinner /> : isEdit ? t("project.save") : t("project.goals.add")}
            </button>
          </footer>
        </form>
      </div>
    </div>,
    document.body,
  );
}

function NumberField({
  label,
  value,
  onChange,
  invalid,
  error,
  style,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  invalid: boolean;
  error: string;
  style: React.CSSProperties;
}) {
  return (
    <div>
      <FieldLabel>{label}</FieldLabel>
      <GroupedNumberInput
        value={value}
        onValueChange={onChange}
        aria-label={label}
        aria-invalid={invalid || undefined}
        className="input tabular-nums"
        style={style}
      />
      {invalid && (
        <p role="alert" className="mt-1 text-[11px]" style={{ color: "var(--status-urgent)" }}>
          {error}
        </p>
      )}
    </div>
  );
}
