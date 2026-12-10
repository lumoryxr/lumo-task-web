import { useEffect, useRef, useState, type ReactNode } from "react";
import { CountdownThemeArt } from "@/components/CountdownThemeArt";
import { IconEdit, IconMore, IconTrash } from "@/components/icons";
import { useT } from "@/i18n/useT";
import { detectCountdownTheme } from "@/lib/countdownTheme";
import type { CountdownColor, CountdownEvent } from "@/types/task";
import { daysUntil, fmtDate, nextOccurrence } from "@/utils/countdown";
import { formatNumber } from "@/lib/numberFormat";

/** Each countdown colour is a theme token, so it follows light/dark and the accent. */
const COLOR: Record<CountdownColor, string> = {
  green: "var(--accent-primary)",
  cyan: "var(--status-info)",
  amber: "var(--status-warning)",
  red: "var(--status-urgent)",
};

/** `color` mixed into transparent at `pct`% (tokens are CSS variables, so no hex alpha). */
const tint = (color: string, pct: number) => `color-mix(in srgb, ${color} ${pct}%, transparent)`;

interface CountdownCardProps {
  event: CountdownEvent;
  locale: string;
  onEdit: (event: CountdownEvent) => void;
  onDelete: (id: string) => void;
  /**
   * `card` (default) — a grid card; `featured` — the large "Next up" spotlight
   * at the top of the page; `row` — a compact list row for past events.
   */
  variant?: "card" | "featured" | "row";
}

/**
 * One countdown. All three variants share the same pieces — the emoji on a
 * tile in the event's colour, the title and its date (with a Lunar badge),
 * the day count, and the ⋯ menu — so the page reads as one system.
 */
export function CountdownCard({ event, locale, onEdit, onDelete, variant = "card" }: CountdownCardProps) {
  const t = useT();
  const days = daysUntil(event.date, event.repeat, event.calendar);
  const color = COLOR[event.color] ?? COLOR.green;
  const theme = detectCountdownTheme(event);
  const isToday = days === 0;
  const isPast = days < 0;
  const unit = isToday
    ? t("countdown.today")
    : days === 1
      ? t("countdown.tomorrow")
      : isPast
        ? t("countdown.days.ago")
        : t("countdown.days.left");

  const date = (
    <span className="inline-flex items-center gap-1.5 min-w-0">
      <span className="truncate tabular-nums">{fmtDate(event.date, event.repeat, locale, event.calendar)}</span>
      {event.calendar === "lunar" && <LunarBadge label={t("countdown.badge.lunar")} />}
    </span>
  );
  const menu = <CardMenu label={t("countdown.menu.open")} onEdit={() => onEdit(event)} onDelete={() => onDelete(event.id)} t={t} />;

  if (variant === "row") {
    return (
      <li className="flex items-center gap-3 px-4 py-2.5 border-t border-border-faint first:border-t-0">
        <span aria-hidden="true" className="text-[18px] leading-none opacity-70 select-none">{event.emoji || "📅"}</span>
        <div className="flex-1 min-w-0">
          <div className="text-[13px] font-medium text-text-secondary truncate">{event.title}</div>
          <div className="text-[11.5px] text-text-faint">{date}</div>
        </div>
        <span className="flex-shrink-0 text-[12px] text-text-muted tabular-nums">
          <span data-testid="cd-days" className="font-semibold text-text-secondary">{formatNumber(Math.abs(days), locale)}</span> {unit}
        </span>
        {menu}
      </li>
    );
  }

  const emojiTile = (size: number) => (
    <span
      aria-hidden="true"
      className="flex-shrink-0 flex items-center justify-center rounded-xl select-none"
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * 0.5),
        background: tint(color, 16),
        boxShadow: `inset 0 0 0 1px ${tint(color, 30)}`,
        animation: isToday ? "cdFloat 2.5s ease-in-out infinite" : undefined,
      }}
    >
      {event.emoji || "📅"}
    </span>
  );

  const count = (big: number) =>
    isToday ? (
      <div className="font-semibold leading-none" style={{ fontSize: Math.round(big * 0.6), color }}>
        {t("countdown.today")}
      </div>
    ) : (
      <div className="flex items-baseline gap-2">
        <span
          data-testid="cd-days"
          className="font-semibold leading-none tabular-nums"
          style={{ fontSize: big, color, letterSpacing: "-0.03em" }}
        >
          {formatNumber(Math.abs(days), locale)}
        </span>
        <span className="text-[12.5px] font-medium text-text-muted">{unit}</span>
      </div>
    );

  if (variant === "featured") {
    const weekday = nextOccurrence(event).toLocaleDateString(locale === "zh" ? "zh-CN" : "en-US", { weekday: "long" });
    return (
      <section
        aria-label={t("countdown.next")}
        data-today={isToday ? "true" : undefined}
        className="surface-card relative overflow-hidden p-5 sm:p-6"
        style={{
          background: `radial-gradient(120% 140% at 100% 0%, ${tint(color, 16)}, transparent 60%), var(--bg-surface)`,
          borderColor: tint(color, 35),
        }}
      >
        <CountdownThemeArt theme={theme} color={color} size={150} opacity={0.07} />
        <div className="relative grid gap-5 sm:grid-cols-[1fr_auto] sm:items-end">
          <div className="min-w-0">
            <div className="flex items-center justify-between gap-3">
              <span
                className="inline-flex items-center rounded-full px-2.5 h-[22px] text-[11px] font-semibold uppercase tracking-[0.08em]"
                style={{ background: tint(color, 14), color }}
              >
                {t("countdown.next")}
              </span>
              <div className="sm:hidden">{menu}</div>
            </div>
            <div className="mt-4 flex items-center gap-3.5 min-w-0">
              {emojiTile(52)}
              <div className="min-w-0">
                <h2 className="text-[18px] sm:text-[20px] font-semibold text-text-primary leading-snug truncate" title={event.title}>
                  {event.title}
                </h2>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[12.5px] text-text-muted">
                  {date}
                  <span aria-hidden="true">·</span>
                  <span>{weekday}</span>
                </div>
              </div>
            </div>
            {event.note && <p className="mt-3 text-[12.5px] text-text-secondary line-clamp-2 max-w-[52ch]">{event.note}</p>}
          </div>
          <div className="flex items-end justify-between gap-3 sm:flex-col sm:items-end">
            <div className="hidden sm:block -mr-1.5 -mt-1">{menu}</div>
            {count(64)}
          </div>
        </div>
      </section>
    );
  }

  return (
    <article
      data-today={isToday ? "true" : undefined}
      className="surface-card relative overflow-hidden flex flex-col p-4 sm:min-h-[168px] transition-colors"
      style={
        isToday
          ? { background: `linear-gradient(180deg, ${tint(color, 12)}, transparent 75%), var(--bg-surface)`, borderColor: tint(color, 40) }
          : undefined
      }
    >
      <CountdownThemeArt theme={theme} color={color} size={96} opacity={0.08} />
      <div className="relative flex items-start gap-3">
        {emojiTile(40)}
        <div className="flex-1 min-w-0 pt-0.5">
          <div className="text-[14px] font-semibold text-text-primary truncate" title={event.title}>{event.title}</div>
          <div className="mt-0.5 text-[12px] text-text-muted">{date}</div>
        </div>
        <div className="-mr-1.5 -mt-0.5">{menu}</div>
      </div>
      {event.note && <p className="relative mt-2.5 text-[12px] text-text-muted truncate">{event.note}</p>}
      <div className="relative mt-auto pt-4">{count(40)}</div>
    </article>
  );
}

function LunarBadge({ label }: { label: string }) {
  return (
    <span className="flex-shrink-0 rounded px-1.5 text-[10px] font-medium leading-[16px] text-text-secondary border border-border-default bg-subtle">
      {label}
    </span>
  );
}

function CardMenu({
  label,
  onEdit,
  onDelete,
  t,
}: {
  label: string;
  onEdit: () => void;
  onDelete: () => void;
  t: (k: string) => string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function handleOutside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [open]);

  const item = (icon: ReactNode, text: string, onClick: () => void, danger?: boolean) => (
    <button
      type="button"
      role="menuitem"
      onClick={() => { setOpen(false); onClick(); }}
      className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-[13px] hover:bg-subtle transition-colors"
      style={{ color: danger ? "var(--status-urgent)" : "var(--text-secondary)" }}
    >
      {icon}
      <span>{text}</span>
    </button>
  );

  return (
    <div ref={ref} className="relative flex-shrink-0">
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); setOpen((v) => !v); }}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        className="p-1.5 rounded-md text-text-faint hover:text-text-secondary hover:bg-elevated transition-colors"
      >
        <IconMore size={15} />
      </button>
      {open && (
        <div
          role="menu"
          className="absolute right-0 top-full mt-1 z-20 min-w-[132px] rounded-lg border py-1"
          style={{ background: "var(--bg-elevated)", borderColor: "var(--border-strong)", boxShadow: "var(--shadow-lifted)" }}
        >
          {item(<IconEdit size={13} />, t("countdown.menu.edit"), onEdit)}
          {item(<IconTrash size={13} />, t("countdown.menu.delete"), onDelete, true)}
        </div>
      )}
    </div>
  );
}
