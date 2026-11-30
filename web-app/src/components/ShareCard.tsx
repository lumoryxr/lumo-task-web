import { useRef, useState } from "react";
import { ShareBrandFooter } from "@/components/ShareBrandFooter";
import { useT } from "@/i18n/useT";
import { toast } from "@/store/useToastStore";
import { isShareCancellation } from "@/utils/share";

const DAY_KEYS = [
  "stats.day.sun", "stats.day.mon", "stats.day.tue", "stats.day.wed",
  "stats.day.thu", "stats.day.fri", "stats.day.sat",
];

interface ShareCardProps {
  tasksCompleted: number;
  /** Last week's completed tasks, for the "vs last week" chip. */
  prevTasksCompleted: number;
  focusHours: string;
  currentStreak: number;
  /** Habit check-ins logged this week. */
  habitCheckIns: number;
  byDay: number[];
  userName: string;
  weekLabel: string;
}

/** Poster size: a fixed portrait card, so the exported image is the same everywhere. */
const POSTER_WIDTH = 360;

/**
 * The weekly recap as a shareable poster (exported to PNG with html2canvas):
 * the week's tasks as the hero number with a "vs last week" chip, three tiles
 * (focus hours, streak, habit check-ins), the week as labelled bars with the
 * best day highlighted, and the scan-to-open brand footer.
 *
 * Only plain colour tokens are used inside the poster — html2canvas can't
 * parse `color-mix()`, so tints here use the accent's fog/glow/edge tokens.
 */
export function ShareCard({
  tasksCompleted,
  prevTasksCompleted,
  focusHours,
  currentStreak,
  habitCheckIns,
  byDay,
  userName,
  weekLabel,
}: ShareCardProps) {
  const t = useT();
  const cardRef = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<"idle" | "downloaded">("idle");

  const maxDay = Math.max(...byDay, 1);
  const best = byDay.some((n) => n > 0) ? byDay.indexOf(Math.max(...byDay)) : -1;
  const delta = tasksCompleted - prevTasksCompleted;

  async function handleShare() {
    if (!cardRef.current || busy) return;
    setBusy(true);
    try {
      const { default: html2canvas } = await import("html2canvas");
      const canvas = await html2canvas(cardRef.current, {
        useCORS: true,
        scale: 2,
        backgroundColor: null,
        logging: false,
      });
      const blob = await new Promise<Blob>((res, rej) =>
        canvas.toBlob(
          (b) => (b ? res(b) : rej(new Error("Canvas export failed"))),
          "image/png"
        )
      );
      const file = new File([blob], "lumo-weekly.png", { type: "image/png" });

      if (
        typeof navigator.share === "function" &&
        navigator.canShare?.({ files: [file] })
      ) {
        await navigator.share({ files: [file], title: t("stats.share.title") });
      } else {
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "lumo-weekly.png";
        a.click();
        URL.revokeObjectURL(url);
        setFeedback("downloaded");
        setTimeout(() => setFeedback("idle"), 2500);
      }
    } catch (e) {
      // A dismissed share sheet is a normal cancellation; anything else is a
      // real export failure the user should know about.
      if (!isShareCancellation(e)) toast.error(t("stats.share.error"));
    } finally {
      setBusy(false);
    }
  }

  const btnLabel =
    busy
      ? t("stats.share.busy")
      : feedback === "downloaded"
      ? t("stats.share.downloaded")
      : t("stats.share.btn");

  const tiles = [
    { icon: "⏱", value: `${focusHours}h`, label: t("stats.share.focusUnit") },
    { icon: "🔥", value: String(currentStreak), label: t("stats.share.streakUnit") },
    { icon: "✅", value: String(habitCheckIns), label: t("stats.share.habitsUnit") },
  ];

  return (
    <div className="flex flex-col items-center">
      {/* Captured area — the poster */}
      <div
        ref={cardRef}
        data-share-card
        className="relative overflow-hidden rounded-[24px] p-6 max-w-full"
        style={{
          width: POSTER_WIDTH,
          background:
            "radial-gradient(120% 70% at 100% 0%, var(--accent-glow) 0%, transparent 55%), " +
            "radial-gradient(90% 60% at 0% 100%, var(--accent-fog) 0%, transparent 60%), " +
            "linear-gradient(165deg, var(--bg-elevated) 0%, var(--bg-base) 100%)",
          border: "1px solid var(--accent-edge)",
          boxShadow: "var(--shadow-lifted)",
        }}
      >
        {/* Header: brand eyebrow + week */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="lumo-glyph flex-shrink-0" style={{ width: 14, height: 14 }}>
              <span className="halo" />
              <span className="core" />
            </span>
            <span className="text-[10.5px] font-semibold uppercase tracking-[0.16em] text-text-muted whitespace-nowrap">
              {t("stats.share.eyebrow")}
            </span>
          </div>
          {/* Plain text, no pill: html2canvas draws text a few px low, which a
              filled box would make visible in the exported image. */}
          <span className="text-[11px] font-semibold leading-[16px] tabular-nums whitespace-nowrap" style={{ color: "var(--accent-primary)" }}>
            {weekLabel}
          </span>
        </div>
        <div className="mt-5 text-[14px] font-semibold text-text-secondary">
          {t("stats.share.whose").replace("{name}", userName)}
        </div>

        {/* Hero: tasks done + vs last week */}
        <div className="mt-2">
          <span
            data-testid="share-hero"
            className="block text-[68px] font-bold leading-none tabular-nums"
            style={{ color: "var(--accent-primary)", letterSpacing: "-0.04em" }}
          >
            {tasksCompleted}
          </span>
          <div className="mt-4 flex flex-wrap items-baseline gap-x-2 text-[13px] leading-[18px]">
            <span className="font-medium text-text-primary">{t("stats.share.tasksDone")}</span>
            <span
              data-testid="share-delta"
              className="font-semibold tabular-nums"
              style={{ color: delta > 0 ? "var(--accent-primary)" : "var(--text-muted)" }}
            >
              {delta === 0 ? t("stats.share.flat") : `${delta > 0 ? "▲" : "▼"} ${delta > 0 ? "+" : "−"}${Math.abs(delta)} ${t("stats.share.vsLast")}`}
            </span>
          </div>
        </div>

        {/* Three tiles */}
        <div className="mt-5 grid grid-cols-3 gap-2">
          {tiles.map((tile) => (
            <div
              key={tile.label}
              data-testid="share-tile"
              className="rounded-[14px] px-2.5 py-2.5"
              style={{ background: "var(--bg-surface)", border: "1px solid var(--border-faint)" }}
            >
              <div className="text-[13px] leading-[16px]" aria-hidden="true">{tile.icon}</div>
              <div className="mt-1.5 text-[19px] font-bold leading-[24px] text-text-primary tabular-nums">{tile.value}</div>
              <div className="text-[10px] leading-[14px] text-text-muted">{tile.label}</div>
            </div>
          ))}
        </div>

        {/* The week, day by day */}
        <div
          className="mt-4 rounded-[14px] px-3 pt-3 pb-2.5"
          style={{ background: "var(--bg-surface)", border: "1px solid var(--border-faint)" }}
        >
          <div className="flex items-center justify-between text-[10.5px] text-text-muted">
            <span className="font-semibold uppercase tracking-[0.12em]">{t("stats.share.thisWeek")}</span>
            {best >= 0 && (
              <span>
                {t("stats.share.bestDay")} · <span className="font-semibold text-text-primary">{t(DAY_KEYS[best])}</span>
              </span>
            )}
          </div>
          <div className="mt-2 grid grid-cols-7 gap-1.5 items-end" style={{ height: 96 }}>
            {byDay.map((count, i) => (
              <div
                key={i}
                data-testid="share-bar"
                data-best={i === best ? "true" : "false"}
                className="flex flex-col items-center justify-end gap-1.5 h-full"
              >
                <span
                  className="block h-[14px] text-[10px] font-semibold tabular-nums leading-[14px]"
                  style={{ color: i === best ? "var(--accent-primary)" : count > 0 ? "var(--text-secondary)" : "var(--text-faint)" }}
                >
                  {count}
                </span>
                <div
                  className="w-full rounded-[6px]"
                  style={{
                    height: count === 0 ? 4 : Math.max(8, (count / maxDay) * 64),
                    background: i === best ? "var(--accent-primary)" : count > 0 ? "var(--accent-dim)" : "var(--bg-elevated)",
                    boxShadow: i === best ? "0 0 14px var(--accent-glow)" : "none",
                  }}
                />
              </div>
            ))}
          </div>
          <div className="mt-1.5 grid grid-cols-7 gap-1.5">
            {DAY_KEYS.map((k, i) => (
              <span
                key={k}
                className="text-center text-[9.5px]"
                style={{ color: i === best ? "var(--text-primary)" : "var(--text-faint)", fontWeight: i === best ? 600 : 400 }}
              >
                {t(k)}
              </span>
            ))}
          </div>
        </div>

        {/* Brand footer — QR + real domain, so a screenshot is a way in */}
        <div className="mt-4">
          <ShareBrandFooter surface="share-weekly" />
        </div>
      </div>

      {/* Share button — outside the captured area */}
      <button
        type="button"
        onClick={handleShare}
        disabled={busy}
        aria-label={t("stats.share.btn")}
        aria-busy={busy}
        className="btn btn-primary mt-4"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8" />
          <polyline points="16 6 12 2 8 6" />
          <line x1="12" y1="2" x2="12" y2="15" />
        </svg>
        {btnLabel}
      </button>
    </div>
  );
}
