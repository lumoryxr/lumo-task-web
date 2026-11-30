import { useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { DogSvg } from "@/components/DogSvg";
import { IconCheck, IconClose, IconPause, IconPlay, IconPlus } from "@/components/icons";
import { TaskTitle } from "@/components/TaskTitle";
import { useModalA11y } from "@/hooks/useModalA11y";
import { useT, useLocaleString } from "@/i18n/useT";
import { fmtDuration, fmtMMSS } from "@/lib/format";
import { useAppStore } from "@/store/useAppStore";
import { useFocusStore } from "@/store/useFocusStore";
import { usePetStore } from "@/store/usePetStore";
import { useTasksStore } from "@/store/useTasksStore";
import type { Task } from "@/types/task";
import { computeAllTimeStats } from "@/utils/stats";

const DEFAULT_SECONDS = 25 * 60;
const EXTEND_SECONDS = 5 * 60;

/**
 * Focus mode as a full-screen overlay. It opens only from a task's Focus action
 * (see `useFocusStore.start`) and covers the whole app — sidebar and topbar
 * included. While it is open the app behind it is `inert` (no clicks, no Tab,
 * no screen-reader reach) and Escape does nothing: the only way out is the
 * Exit button, which asks first once a session is under way.
 */
export function FocusOverlay() {
  const taskId = useFocusStore((s) => s.taskId);
  const exit = useFocusStore((s) => s.exit);
  const tasks = useTasksStore((s) => s.tasks);
  const task = taskId ? tasks.find((x) => x.id === taskId && !x.completed) : undefined;

  // The task was completed or deleted elsewhere: end the session.
  useEffect(() => {
    if (taskId && !task) exit();
  }, [taskId, task, exit]);

  if (!taskId || !task) return null;
  // Keyed by task so a new session always starts from a fresh timer.
  return createPortal(<FocusSession key={task.id} task={task} onExit={exit} />, document.body);
}

function FocusSession({ task, onExit }: { task: Task; onExit: () => void }) {
  const t = useT();
  const ls = useLocaleString();
  const locale = useAppStore((s) => s.locale);
  const complete = useTasksStore((s) => s.complete);
  const toggleSubtask = useTasksStore((s) => s.toggleSubtask);

  const initial = task.duration > 0 ? task.duration * 60 : DEFAULT_SECONDS;
  const [total, setTotal] = useState(initial);
  const [remaining, setRemaining] = useState(initial);
  const [paused, setPaused] = useState(false);
  const [confirmExit, setConfirmExit] = useState(false);
  const [completing, setCompleting] = useState(false);
  const [compact, setCompact] = useState(false);
  const [petBounce, setPetBounce] = useState(false);
  const isElectron = typeof window !== "undefined" && !!window.electronAPI;
  const finished = remaining === 0;
  const elapsed = total - remaining;

  // Lock the app behind the overlay: inert root + no page scroll.
  useEffect(() => {
    const root = document.getElementById("root");
    root?.setAttribute("inert", "");
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      root?.removeAttribute("inert");
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  // Focus trap + initial focus; Escape deliberately does not close.
  const dialogRef = useModalA11y<HTMLDivElement>(() => {}, true, { closeOnEscape: false });

  // The countdown: one tick a second while running.
  useEffect(() => {
    if (paused || finished) return;
    const id = setInterval(() => setRemaining((r) => Math.max(0, r - 1)), 1000);
    return () => clearInterval(id);
  }, [paused, finished]);

  // Time's up: a little celebration from the pet (and a streak milestone, if any).
  const celebrated = useRef(false);
  useEffect(() => {
    if (!finished || celebrated.current) return;
    celebrated.current = true;
    setPetBounce(true);
    const timer = setTimeout(() => setPetBounce(false), 1200);
    useTasksStore
      .getState()
      .fetchAllCompleted()
      .then((entries) => {
        const { currentStreak } = computeAllTimeStats(entries);
        if (currentStreak === 7 || currentStreak === 14 || currentStreak === 30) {
          usePetStore.getState().celebrate(`pet.streak.${currentStreak}`);
        }
      })
      .catch(() => {});
    return () => clearTimeout(timer);
  }, [finished]);

  function extend() {
    celebrated.current = false;
    setTotal((x) => x + EXTEND_SECONDS);
    setRemaining((r) => r + EXTEND_SECONDS);
    setPaused(false);
  }

  function leave() {
    if (compact) exitCompact();
    onExit();
  }

  /** Exit asks first once a session is under way and not yet finished. */
  function requestExit() {
    if (elapsed > 0 && !finished) setConfirmExit(true);
    else leave();
  }

  async function onComplete() {
    if (completing) return;
    setCompleting(true);
    try {
      await complete(task.id);
      leave();
    } catch {
      setCompleting(false); // the store already showed the error toast
    }
  }

  function enterCompact() {
    setCompact(true);
    window.electronAPI?.enterFocusMode();
  }

  function exitCompact() {
    setCompact(false);
    window.electronAPI?.exitFocusMode();
  }

  const progress = total > 0 ? elapsed / total : 0;
  const subtasks = task.subtasks ?? [];
  const subDone = subtasks.filter((s) => s.completed).length;

  // ── Desktop-pet compact window (Electron) ──────────────────────────────────
  if (compact) {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("focus.title")}
        ref={dialogRef}
        tabIndex={-1}
        onClick={exitCompact}
        className="fixed inset-0 z-[250] flex flex-col items-center justify-center gap-1.5 px-1 pb-3 pt-2 cursor-pointer select-none bg-base"
        style={{ WebkitAppRegion: "no-drag" } as CSSProperties}
      >
        <div
          title={t("focus.compact.restore")}
          style={{
            animation: petBounce ? "petBounce 0.4s ease-in-out 3" : undefined,
            filter: paused ? "grayscale(0.4)" : undefined,
          }}
        >
          <DogSvg mood={paused ? "idle" : remaining < 60 ? "excited" : "happy"} size={72} />
        </div>
        <div className="rounded-md border px-2 font-mono text-[13px] font-semibold tabular-nums text-text-secondary border-border-faint bg-elevated">
          {fmtMMSS(remaining)}
        </div>
        <div className="text-[11px] text-text-faint">{t("focus.compact.restore")}</div>
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); exitCompact(); requestExit(); }}
          className="mt-1 text-[10px] text-text-faint underline"
        >
          {t("focus.compact.exit")}
        </button>
      </div>
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("focus.title")}
      ref={dialogRef}
      tabIndex={-1}
      className="fade-in fixed inset-0 z-[250] flex flex-col outline-none"
      style={{
        background:
          "radial-gradient(70% 55% at 50% 45%, var(--accent-fog) 0%, transparent 70%), " +
          "radial-gradient(120% 80% at 50% 120%, var(--accent-fog) 0%, transparent 60%), var(--bg-base)",
      }}
    >
      {/* Header: the task, and the way out */}
      <header className="flex items-center gap-3 px-4 sm:px-8 py-3.5 sm:py-4 border-b border-border-faint flex-shrink-0">
        <span className="hidden sm:flex items-center gap-2 pr-3 mr-1 border-r border-border-faint">
          <span className="lumo-glyph flex-shrink-0" style={{ width: 14, height: 14 }}>
            <span className="halo" />
            <span className="core" />
          </span>
          <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-text-muted">{t("focus.title")}</span>
        </span>
        {task.quadrant !== "unclassified" && (
          <span className={`chip chip-${task.quadrant.toLowerCase()} flex-shrink-0`}>{task.quadrant}</span>
        )}
        <div className="flex-1 min-w-0">
          <div className="text-[14px] font-semibold text-text-primary leading-snug truncate">
            <TaskTitle text={ls(task.title)} />
          </div>
          <div className="text-[11.5px] text-text-muted truncate">
            {task.next_step ? ls(task.next_step) : `${t("focus.est")} ${fmtDuration(task.duration || 25, locale)}`}
          </div>
        </div>
        <span className="hidden md:flex items-center gap-1.5 text-[11px] text-text-faint flex-shrink-0">
          <span className="w-1.5 h-1.5 rounded-full" style={{ background: "var(--accent-primary)", boxShadow: "0 0 8px var(--accent-primary)" }} />
          {t("focus.dnd")}
        </span>
        {isElectron && (
          <button type="button" className="btn btn-ghost flex-shrink-0" onClick={enterCompact} title={t("focus.compact.enter")}>
            🐕 <span className="hidden sm:inline">{t("focus.compact.enter")}</span>
          </button>
        )}
        <button type="button" className="btn btn-secondary flex-shrink-0" onClick={requestExit} aria-label={t("focus.exit")}>
          <IconClose size={13} />
          <span className="hidden sm:inline">{t("focus.exit")}</span>
        </button>
      </header>

      {/* The timer, controls and the task's steps */}
      <main className="flex-1 min-h-0 overflow-y-auto">
        <div className="min-h-full flex flex-col items-center justify-center gap-6 px-4 py-8">
          <TimerRing progress={progress} paused={paused} finished={finished}>
            <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-text-faint">
              {finished
                ? t("focus.timesUp")
                : paused
                  ? t("focus.paused")
                  : `${t("focus.round")} ${task.pomos_done + 1} ${t("focus.of")} ${Math.max(task.pomos_total, task.pomos_done + 1)}`}
            </div>
            <div
              data-testid="focus-time"
              className="font-mono tabular-nums text-text-primary"
              style={{ fontSize: "clamp(56px, 15vw, 92px)", fontWeight: 200, lineHeight: 1.05, letterSpacing: "-0.04em" }}
            >
              {fmtMMSS(remaining)}
            </div>
            <div className="text-[11.5px] text-text-muted tabular-nums">
              {t("focus.actual")} {fmtMMSS(elapsed)}
            </div>
          </TimerRing>

          <div className="flex items-center gap-3">
            {finished ? (
              <button type="button" onClick={extend} className="btn btn-secondary rounded-full px-5" aria-label={t("focus.extend")}>
                <IconPlus size={13} />
                {t("focus.extend")}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setPaused((p) => !p)}
                aria-label={paused ? t("focus.resume") : t("focus.pause")}
                className="btn btn-secondary rounded-full px-5"
              >
                {paused ? <IconPlay size={13} /> : <IconPause size={13} />}
                {paused ? t("focus.resume") : t("focus.pause")}
              </button>
            )}
            <button
              type="button"
              onClick={onComplete}
              disabled={completing}
              aria-busy={completing}
              aria-label={t("focus.complete")}
              className="btn btn-primary btn-lg rounded-full px-7"
              style={{ boxShadow: "0 0 28px var(--accent-fog)" }}
            >
              <IconCheck size={15} />
              {t("focus.complete")}
            </button>
          </div>

          {subtasks.length > 0 && (
            <section
              aria-label={t("focus.subtasks")}
              className="w-full max-w-[440px] rounded-2xl border px-4 py-3"
              style={{ background: "var(--bg-surface)", borderColor: "var(--border-faint)" }}
            >
              <div className="flex items-center justify-between mb-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-text-faint">
                <span>{t("focus.subtasks")}</span>
                <span className="tabular-nums">{subDone}/{subtasks.length}</span>
              </div>
              <ul aria-label={t("focus.subtasks")} className="m-0 p-0 list-none flex flex-col">
                {subtasks.map((s) => (
                  <li key={s.id}>
                    <label className="flex items-center gap-2.5 py-1.5 cursor-pointer text-[13px]">
                      {/* The real checkbox stays for keyboard/screen readers; the
                          round check matches steps everywhere else in the app. */}
                      <input
                        type="checkbox"
                        checked={s.completed}
                        onChange={() => void toggleSubtask(task.id, s.id)}
                        aria-label={s.title}
                        className="peer sr-only"
                      />
                      <span
                        aria-hidden="true"
                        className="flex-shrink-0 flex items-center justify-center w-4 h-4 rounded-full border-[1.5px] transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--accent-primary)]"
                        style={{
                          borderColor: s.completed ? "var(--accent-primary)" : "var(--border-strong)",
                          background: s.completed ? "var(--accent-fog)" : "transparent",
                          color: "var(--accent-primary)",
                        }}
                      >
                        {s.completed && <IconCheck size={9} strokeWidth={2.5} />}
                      </span>
                      <span className={s.completed ? "line-through text-text-faint" : "text-text-secondary"}>{s.title}</span>
                    </label>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </main>

      <ConfirmDialog
        open={confirmExit}
        title={t("focus.exit.title")}
        message={t("focus.exit.message")}
        confirmLabel={t("focus.exit.confirm")}
        cancelLabel={t("focus.exit.cancel")}
        onConfirm={() => { setConfirmExit(false); leave(); }}
        onCancel={() => setConfirmExit(false)}
      />
    </div>
  );
}

/** The progress ring around the time: fills clockwise as the session runs. */
function TimerRing({
  progress,
  paused,
  finished,
  children,
}: {
  progress: number;
  paused: boolean;
  finished: boolean;
  children: React.ReactNode;
}) {
  const R = 160;
  const C = 2 * Math.PI * R;
  const angle = (-90 + progress * 360) * (Math.PI / 180);
  return (
    <div className="relative flex-shrink-0" style={{ width: "min(360px, 78vw)", aspectRatio: "1 / 1" }}>
      <div
        className="absolute rounded-full"
        style={{
          inset: "-6%",
          background: "radial-gradient(circle, var(--accent-glow) 0%, transparent 65%)",
          opacity: paused ? 0.25 : finished ? 1 : 0.8,
          transition: "opacity 600ms var(--ease-default)",
        }}
      />
      <svg viewBox="0 0 380 380" className="absolute inset-0 w-full h-full" aria-hidden="true">
        <defs>
          <linearGradient id="focusRingGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="var(--accent-primary)" />
            <stop offset="100%" stopColor="var(--accent-dim)" />
          </linearGradient>
        </defs>
        <circle cx="190" cy="190" r={R} fill="none" stroke="var(--border-default)" strokeWidth="2" opacity="0.6" />
        <circle
          cx="190"
          cy="190"
          r={R}
          fill="none"
          stroke="url(#focusRingGrad)"
          strokeWidth="4"
          strokeLinecap="round"
          strokeDasharray={C}
          strokeDashoffset={(1 - progress) * C}
          transform="rotate(-90 190 190)"
          style={{ filter: "drop-shadow(0 0 8px var(--accent-primary))", transition: "stroke-dashoffset 1s linear" }}
        />
        <circle
          cx={190 + R * Math.cos(angle)}
          cy={190 + R * Math.sin(angle)}
          r="6"
          fill="var(--accent-primary)"
          style={{ filter: "drop-shadow(0 0 6px var(--accent-primary))" }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5">{children}</div>
    </div>
  );
}
