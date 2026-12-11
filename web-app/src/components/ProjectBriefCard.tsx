import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useT, useLocaleString } from "@/i18n/useT";
import { useAppStore } from "@/store/useAppStore";
import { usePeopleStore } from "@/store/usePeopleStore";
import { toast } from "@/store/useToastStore";
import { captureAndShare, isShareCancellation } from "@/utils/share";
import { useModalA11y } from "@/hooks/useModalA11y";
import { ShareBrandFooter } from "@/components/ShareBrandFooter";
import { IconClose } from "@/components/icons";
import { formatValue, formatValueTotals } from "@/lib/taskValue";
import { formatNumber } from "@/lib/numberFormat";
import { briefExportScale, briefPosterWidth } from "@/utils/briefLayout";
import { localDate, LOW_SUCCESS_RATE, type BriefHealth, type BriefReason, type BriefTaskRow, type ProjectBrief } from "@/utils/projectBrief";
import type { Locale, Person, Project, ProjectColor } from "@/types/task";

/**
 * The poster is as wide as the window it opens in ({@link briefPosterWidth}) and
 * exported at that screen's resolution or sharper ({@link briefExportScale}), so
 * the image matches what the person sees. Side padding of the page:
 */
const PAD = 32;
/**
 * Type scale, in px: compact, document-like body text (13 px) so a wide page
 * holds a lot; headings step up modestly.
 */
const FS = { micro: 10.5, caption: 11, small: 12, body: 13, lead: 14, h2: 16, title: 28, kpi: 24, display: 30 } as const;
/** Line height for a font size (≈1.4, rounded to whole px so html2canvas doesn't clip). */
const lh = (size: number, ratio = 1.4) => `${Math.round(size * ratio)}px`;
/** Poster wide enough to put groups / completed tasks side by side. */
const WIDE = 1400;
/** How many items each list shows before "+N more". */
const LIMIT = { tasks: 60, done: 30, subtasks: 12, attention: 8, people: 20 } as const;
/** Longest progress note shown, in characters (html2canvas has no line-clamp). */
const NOTE_CHARS = 200;

const COLOR_PRIMARY: Record<ProjectColor, string> = {
  green: "var(--accent-primary)",
  cyan: "var(--status-info)",
  amber: "var(--status-warning)",
  red: "var(--status-urgent)",
};
const HEALTH_COLOR: Record<BriefHealth, string> = {
  on_track: "var(--status-success)",
  at_risk: "var(--status-warning)",
  off_track: "var(--status-urgent)",
};
const REASON_COLOR: Record<BriefReason, string> = {
  overdue: "var(--status-urgent)",
  high_risk: "var(--status-urgent)",
  low_success: "var(--status-warning)",
};
/** One colour per stage, in track order — the same in the stage chart and on each task. */
const STAGE_COLORS = ["var(--status-info)", "var(--q2-color)", "var(--accent-primary)", "var(--status-warning)", "var(--q3-color)", "var(--q4-color)"];
const stageColor = (i: number | null) => (i === null ? "var(--border-strong)" : STAGE_COLORS[i % STAGE_COLORS.length]);

// ── Dates ─────────────────────────────────────────────────────────────────────

function parts(date: string) {
  const [y, m, d] = date.split("-").map(Number);
  return { y, m, d, month: new Date(y, m - 1, d).toLocaleString("en-US", { month: "short" }) };
}

/** "Dec 9" / "12月9日". */
function monthDay(date: string, locale: Locale): string {
  const p = parts(date);
  return locale === "zh" ? `${p.m}月${p.d}日` : `${p.month} ${p.d}`;
}

/** "Dec 10, 2026" / "2026年12月10日". */
function fullDate(date: string, locale: Locale): string {
  const p = parts(date);
  return locale === "zh" ? `${p.y}年${p.m}月${p.d}日` : `${p.month} ${p.d}, ${p.y}`;
}

/** "Mon" / "周一". */
function weekday(date: string, locale: Locale): string {
  const p = parts(date);
  return new Date(p.y, p.m - 1, p.d).toLocaleDateString(locale === "zh" ? "zh-CN" : "en-US", { weekday: "short" });
}

/** "Dec 7 – 13, 2026", "Nov 30 – Dec 6, 2026" / "2026年12月7日 – 13日". */
function weekLabel(start: string, end: string, locale: Locale): string {
  const a = parts(start);
  const b = parts(end);
  if (locale === "zh") {
    if (a.y !== b.y) return `${fullDate(start, locale)} – ${fullDate(end, locale)}`;
    return a.m === b.m ? `${a.y}年${a.m}月${a.d}日 – ${b.d}日` : `${a.y}年${a.m}月${a.d}日 – ${b.m}月${b.d}日`;
  }
  if (a.y !== b.y) return `${fullDate(start, locale)} – ${fullDate(end, locale)}`;
  return a.m === b.m ? `${a.month} ${a.d} – ${b.d}, ${a.y}` : `${a.month} ${a.d} – ${b.month} ${b.d}, ${a.y}`;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const slug = (name: string) =>
  name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "") || "project";

// ── Shared styles ─────────────────────────────────────────────────────────────

const ellipsis: CSSProperties = { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };
const num: CSSProperties = { fontVariantNumeric: "tabular-nums" };
const card: CSSProperties = {
  background: "var(--bg-surface)",
  border: "1px solid var(--border-faint)",
  borderRadius: "var(--radius-lg)",
};
const listStyle = (gap: number): CSSProperties => ({ margin: 0, padding: 0, display: "flex", flexDirection: "column", gap });
const caption: CSSProperties = { fontSize: FS.caption, lineHeight: lh(FS.caption), color: "var(--text-muted)" };
const track = (height: number): CSSProperties => ({ height, borderRadius: 999, background: "var(--bg-subtle)", overflow: "hidden" });
const bar = (pct: number, color: string): CSSProperties => ({ height: "100%", width: `${pct}%`, borderRadius: 999, background: color });

type Fill = (key: string, vars: Record<string, string | number>) => string;

// ── Card ──────────────────────────────────────────────────────────────────────

interface Props {
  project: Project;
  brief: ProjectBrief;
  userName: string;
  onClose: () => void;
  /** When the brief is generated (defaults to now). */
  generatedAt?: Date;
}

/**
 * The weekly project brief (项目周报) as a high-resolution image to share, as
 * wide as the window it is opened in: health and a one-line summary, then
 *   1. the week in numbers and charts, with what needs attention,
 *   2. open tasks by group: key facts and latest note on the left, where each
 *      sits in the flow (stage, step) and how far along (%) on the right,
 *   3. what closed this week, subtasks included,
 *   4. work per person and what is planned next.
 * Compact type and tight spacing keep it dense; on a wide window groups and
 * completed tasks flow into columns.
 *
 * Flat by design: solid fills, soft cards and hairlines, no gradients or
 * shadows. Only the poster (`data-testid="project-brief-poster"`) is captured.
 * It uses plain colour tokens and no SVG — html2canvas can't parse
 * `color-mix()` and draws inline SVG unreliably — so every chart is divs.
 */
export function ProjectBriefCard({ project, brief, userName, onClose, generatedAt }: Props) {
  const t = useT();
  const ls = useLocaleString();
  const locale = useAppStore((s) => s.locale);
  const people = usePeopleStore((s) => s.people);
  const person = (id: string | null) => (id ? people.find((p) => p.id === id) ?? null : null);
  const personName = (id: string | null) => person(id)?.name ?? null;
  const names = (ids: string[]) => ids.map(personName).filter((x): x is string => !!x).join(", ") || t("project.brief.unassigned");
  const posterRef = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const dialogRef = useModalA11y<HTMLDivElement>(onClose);
  const [posterWidth, setPosterWidth] = useState(() => briefPosterWidth(window.innerWidth));
  useEffect(() => {
    const onResize = () => setPosterWidth(briefPosterWidth(window.innerWidth));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  const wide = posterWidth >= WIDE;
  /** Columns for task groups and for completed tasks — more on a wider page. */
  const groupCols = posterWidth >= 2000 ? 3 : wide ? 2 : 1;
  const doneCols = posterWidth >= 1800 ? 4 : posterWidth >= 1200 ? 3 : 2;

  const fill: Fill = (key, vars) => Object.entries(vars).reduce((s, [k, v]) => s.replace(`{${k}}`, String(v)), t(key));
  const more = (n: number) => (n > 0 ? fill("project.brief.more", { n }) : null);
  const n = (v: number) => formatNumber(v, locale);
  const pctOf = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

  const doneWeek = brief.doneThisWeek.length;
  const flagged = brief.attention.length;
  const summary =
    [
      doneWeek === 0
        ? t("project.brief.summary.none")
        : doneWeek === 1
          ? t("project.brief.summary.doneOne")
          : fill("project.brief.summary.done", { n: doneWeek }),
      fill("project.brief.summary.progress", { pct: brief.progressPct }),
      flagged === 0
        ? t("project.brief.summary.clear")
        : flagged === 1
          ? t("project.brief.summary.attentionOne")
          : fill("project.brief.summary.attention", { n: flagged }),
    ].join(t("project.brief.summary.sep")) + t("project.brief.summary.end");

  const health = HEALTH_COLOR[brief.health];
  const accent = COLOR_PRIMARY[project.color];
  const generated = fullDate(localDate(generatedAt ?? new Date()), locale);
  const today = localDate(generatedAt ?? new Date());

  async function handleExport() {
    if (!posterRef.current || busy) return;
    setBusy(true);
    try {
      const how = await captureAndShare(posterRef.current, `${slug(project.name)}-brief-${brief.weekStart}.png`, t("project.brief.title"), {
        scale: briefExportScale(posterWidth, window.devicePixelRatio),
      });
      if (how === "downloaded") toast.success(t("project.brief.saved"));
    } catch (e) {
      if (!isShareCancellation(e)) toast.error(t("stats.share.error"));
    } finally {
      setBusy(false);
    }
  }

  // 1. Status split: closed / open and flagged / open and fine.
  const statusParts = [
    { key: "done", label: t("project.brief.status.done"), value: brief.doneTotal, color: "var(--status-success)" },
    { key: "flagged", label: t("project.brief.status.flagged"), value: flagged, color: "var(--status-warning)" },
    { key: "open", label: t("project.brief.status.open"), value: Math.max(0, brief.openCount - flagged), color: "var(--status-info)" },
  ];
  const statusTotal = statusParts.reduce((s, p) => s + p.value, 0);
  const dailyMax = Math.max(1, ...brief.daily.map((d) => d.count));

  // 2. Open tasks, capped across all groups.
  let budget: number = LIMIT.tasks;
  const shownGroups = brief.groups
    .map((g) => {
      const shown = g.tasks.slice(0, Math.max(0, budget));
      budget -= shown.length;
      return { ...g, shown };
    })
    .filter((g) => g.shown.length > 0);
  const openRows = brief.groups.reduce((s, g) => s + g.tasks.length, 0);
  const shownRows = shownGroups.reduce((s, g) => s + g.shown.length, 0);

  // 4. Totals are the real totals (a shared task counts once).
  const subtasksDoneWeek = brief.doneThisWeek.reduce((s, d) => s + d.subtasks.filter((x) => x.completed).length, 0);
  const peopleMax = Math.max(1, ...brief.people.map((p) => Math.max(p.done, p.open)));

  // Risks and blockers — the open tasks that need a decision. Beside the
  // charts on a wide page, under them otherwise.
  const attentionCard = (
    <div style={{ ...card, marginTop: wide ? 0 : 10, padding: "12px 14px" }}>
      <SubHeading>{t("project.brief.attention")}</SubHeading>
      {flagged === 0 ? (
        <Empty>{t("project.brief.attention.empty")}</Empty>
      ) : (
        <ul style={listStyle(5)}>
          {brief.attention.slice(0, LIMIT.attention).map((r) => {
            const owner = personName(r.assigneeId);
            return (
              <li
                key={r.taskId}
                style={{
                  listStyle: "none", display: "flex", alignItems: "center", gap: 8, fontSize: FS.body, lineHeight: lh(FS.body),
                  padding: "6px 10px", borderRadius: "var(--radius-sm)", background: "var(--bg-subtle)",
                  borderLeft: `3px solid ${REASON_COLOR[r.reasons[0]]}`,
                }}
              >
                <span style={{ flex: 1, minWidth: 0, fontWeight: 600, ...ellipsis }}>{ls(r.title)}</span>
                {r.reasons.map((why) => (
                  <Pill key={why} color={REASON_COLOR[why]}>
                    {fill(`project.brief.reason.${why}`, { n: why === "overdue" ? r.overdueDays : r.successRate ?? 0 })}
                  </Pill>
                ))}
                {owner && <span style={{ fontSize: FS.small, color: "var(--text-muted)", whiteSpace: "nowrap" }}>{owner}</span>}
              </li>
            );
          })}
        </ul>
      )}
      <More>{more(flagged - LIMIT.attention)}</More>
    </div>
  );

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("project.brief.title")}
      ref={dialogRef}
      tabIndex={-1}
      className="fixed inset-0 z-[9999] overflow-auto"
      style={{ background: "rgba(0,0,0,0.72)", backdropFilter: "blur(4px)" }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        className="min-h-full flex flex-col items-center gap-4 px-4 py-6"
        style={{ minWidth: "min-content" }}
        onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      >
        {/* Controls — outside the captured poster. */}
        <div className="flex items-center justify-end gap-2" style={{ width: posterWidth }}>
          <button type="button" onClick={handleExport} disabled={busy} className="btn btn-primary" style={{ minWidth: 112 }}>
            {busy ? t("project.brief.exporting") : t("project.brief.export")}
          </button>
          <button type="button" onClick={onClose} aria-label={t("qc.close")} title={t("qc.close")} className="btn btn-secondary" style={{ paddingLeft: 8, paddingRight: 8 }}>
            <IconClose size={14} />
          </button>
        </div>

        {/* ── The poster (captured to PNG) ─────────────────────────────── */}
        <div
          ref={posterRef}
          data-testid="project-brief-poster"
          style={{ width: posterWidth, flexShrink: 0, background: "var(--bg-base)", color: "var(--text-primary)", fontSize: FS.body, lineHeight: lh(FS.body) }}
        >
          {/* Masthead ------------------------------------------------------ */}
          <div style={{ background: "var(--bg-surface)", borderBottom: "1px solid var(--border-faint)" }}>
            <div style={{ height: 4, background: accent }} />
            <div style={{ padding: `22px ${PAD}px 14px`, display: "flex", alignItems: "center", gap: 16 }}>
              <div
                aria-hidden="true"
                style={{
                  width: 52, height: 52, borderRadius: "var(--radius-lg)", flexShrink: 0,
                  display: "flex", alignItems: "center", justifyContent: "center", fontSize: 26, lineHeight: "52px",
                  background: accent, color: "var(--text-inverse)",
                }}
              >
                {project.emoji || "📁"}
              </div>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontSize: FS.small, lineHeight: lh(FS.small), fontWeight: 700, letterSpacing: "0.1em", color: accent }}>
                  {t("project.brief.kicker")} · {weekLabel(brief.weekStart, brief.weekEnd, locale)}
                </div>
                <div style={{ fontSize: FS.title, lineHeight: lh(FS.title, 1.25), fontWeight: 800, letterSpacing: "-0.015em", marginTop: 2, ...ellipsis }}>
                  {project.name}
                </div>
              </div>
              <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 6, flexShrink: 0 }}>
                <Pill color={health} strong>{t(`project.brief.health.${brief.health}`)}</Pill>
                <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
                  <span style={{ fontSize: FS.display, lineHeight: lh(FS.display, 1.1), fontWeight: 800, color: "var(--accent-primary)", ...num }}>{brief.progressPct}%</span>
                  <span style={caption}>{t("project.brief.kpi.progress")}</span>
                </div>
              </div>
            </div>
            <div style={{ padding: `0 ${PAD}px 18px` }}>
              <div style={track(6)}>
                <div style={bar(brief.progressPct, "var(--accent-primary)")} />
              </div>
              <p
                style={{
                  margin: "12px 0 0", padding: "9px 14px", fontSize: FS.lead, lineHeight: lh(FS.lead, 1.5), color: "var(--text-primary)",
                  background: "var(--bg-subtle)", borderLeft: `3px solid ${health}`, borderRadius: "var(--radius-sm)",
                }}
              >
                {summary}
              </p>
            </div>
          </div>

          <div style={{ padding: `20px ${PAD}px 24px`, display: "flex", flexDirection: "column", gap: 24 }}>
            {/* 1. Summary -------------------------------------------------- */}
            <Section label={t("project.brief.section.summary")} index={1}>
              <div data-testid="brief-kpis" style={{ display: "grid", gridTemplateColumns: "repeat(6, minmax(0, 1fr))", gap: 10 }}>
                <Kpi
                  value={`${brief.progressPct}%`}
                  label={t("project.brief.kpi.progress")}
                  sub={fill("project.brief.kpi.doneOf", { done: n(brief.doneTotal), total: n(brief.total) })}
                  color="var(--accent-primary)"
                />
                <Kpi value={n(doneWeek)} label={t("project.brief.kpi.done")} color="var(--status-success)" />
                <Kpi value={n(brief.openCount)} label={t("project.brief.kpi.open")} color="var(--status-info)" />
                <Kpi value={n(flagged)} label={t("project.brief.kpi.attention")} color={flagged > 0 ? health : "var(--text-muted)"} />
                <Kpi value={n(brief.nextCount)} label={t("project.brief.kpi.next")} color="var(--q2-color)" />
                <Kpi value={brief.openValue.length > 0 ? formatValueTotals(brief.openValue, locale) : "—"} label={t("project.brief.value")} color="var(--status-warning)" small />
              </div>

              <div style={{ marginTop: 10, display: "grid", gridTemplateColumns: wide ? "minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1.4fr)" : "minmax(0, 1fr) minmax(0, 1fr)", gap: 10 }}>
                {/* Closed per day, Monday to Sunday. */}
                <Panel title={t("project.brief.chart.daily")} aside={n(doneWeek)}>
                  <div data-testid="brief-daily" style={{ display: "flex", alignItems: "flex-end", gap: 10, height: 112, borderBottom: "1px solid var(--border-default)" }}>
                    {brief.daily.map((d) => {
                      const isToday = d.date === today;
                      return (
                        <div
                          key={d.date}
                          data-testid="brief-daily-bar"
                          style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "flex-end", height: "100%", position: "relative" }}
                        >
                          <div style={{ fontSize: FS.caption, lineHeight: lh(FS.caption), fontWeight: 700, color: d.count > 0 ? "var(--text-primary)" : "var(--text-faint)", ...num }}>
                            {d.count}
                          </div>
                          <div
                            style={{
                              marginTop: 4, width: "100%", maxWidth: 30, borderRadius: "4px 4px 0 0",
                              height: d.count > 0 ? Math.max(6, Math.round((d.count / dailyMax) * 72)) : 3,
                              background: d.count > 0 ? "var(--accent-primary)" : "var(--bg-subtle)",
                            }}
                          />
                          <div
                            style={{
                              position: "absolute", top: "100%", marginTop: 5, fontSize: FS.caption, lineHeight: lh(FS.caption),
                              fontWeight: isToday ? 700 : 400, color: isToday ? "var(--text-primary)" : "var(--text-muted)", whiteSpace: "nowrap",
                            }}
                          >
                            {weekday(d.date, locale)}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <div style={{ height: 20 }} />
                </Panel>

                {/* Where every task stands. */}
                <Panel title={t("project.brief.chart.status")} aside={n(statusTotal)}>
                  <div data-testid="brief-status">
                    <div style={{ display: "flex", gap: 2, height: 16, borderRadius: "var(--radius-sm)", overflow: "hidden", background: "var(--bg-subtle)" }}>
                      {statusTotal > 0 &&
                        statusParts.map((p) =>
                          p.value > 0 ? <div key={p.key} style={{ width: `${(p.value / statusTotal) * 100}%`, background: p.color }} /> : null,
                        )}
                    </div>
                    <div style={{ marginTop: 14, display: "flex", flexDirection: "column", gap: 8 }}>
                      {statusParts.map((p) => (
                        <div key={p.key} style={{ display: "flex", alignItems: "center", gap: 10, fontSize: FS.body, lineHeight: lh(FS.body) }}>
                          <span aria-hidden="true" style={{ width: 10, height: 10, borderRadius: 3, background: p.color, flexShrink: 0 }} />
                          <span style={{ flex: 1, color: "var(--text-secondary)" }}>{p.label}</span>
                          <span style={{ display: "inline-flex", alignItems: "baseline", gap: 10 }}>
                            <b style={{ fontSize: FS.lead, ...num }}>{n(p.value)}</b>
                            <span style={{ ...caption, width: 36, textAlign: "right", ...num }}>{pctOf(p.value, statusTotal)}%</span>
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </Panel>
                {wide && attentionCard}
              </div>
              {!wide && attentionCard}
            </Section>

            {/* 2. Current tasks by group --------------------------------------- */}
            <Section label={t("project.brief.tasks")} index={2}>
              {shownGroups.length === 0 ? (
                <div style={{ ...card, padding: "12px 14px" }}><Empty>{t("project.brief.tasks.empty")}</Empty></div>
              ) : (
                <div data-testid="brief-groups" style={{ display: "grid", gridTemplateColumns: `repeat(${groupCols}, minmax(0, 1fr))`, alignItems: "start", gap: 10 }}>
                  {shownGroups.map((g) => (
                    <div key={g.id ?? "_none"} style={{ ...card, overflow: "hidden" }}>
                      <div
                        style={{
                          display: "flex", alignItems: "center", gap: 8, padding: "7px 14px",
                          background: "var(--bg-subtle)", borderBottom: "1px solid var(--border-faint)",
                        }}
                      >
                        <span style={{ fontSize: FS.lead, lineHeight: lh(FS.lead), fontWeight: 700 }}>{g.name ?? t("project.brief.group.none")}</span>
                        <span
                          style={{
                            fontSize: FS.micro, lineHeight: lh(FS.micro, 1.5), fontWeight: 700, padding: "0 9px", borderRadius: 999,
                            background: "var(--bg-surface)", color: "var(--text-secondary)", ...num,
                          }}
                        >
                          {g.tasks.length}
                        </span>
                      </div>
                      <ul style={{ margin: 0, padding: "0 14px" }}>
                        {g.shown.map((r, i) => (
                          <TaskRowItem
                            key={r.taskId}
                            row={r}
                            first={i === 0}
                            owners={names(r.assigneeIds)}
                            title={ls(r.title)}
                            stageTotal={brief.stages.length}
                            fill={fill}
                            locale={locale}
                          />
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
              <More>{more(openRows - shownRows)}</More>
            </Section>

            {/* 3. Completed this week, with subtasks --------------------------- */}
            <Section label={t("project.brief.done")} index={3}>
              {doneWeek === 0 ? (
                <div style={{ ...card, padding: "12px 14px" }}><Empty>{t("project.brief.done.empty")}</Empty></div>
              ) : (
                <ul style={{ margin: 0, padding: 0, display: "grid", gridTemplateColumns: `repeat(${doneCols}, minmax(0, 1fr))`, gap: 8 }}>
                  {brief.doneThisWeek.slice(0, LIMIT.done).map((d) => {
                    const owner = personName(d.assigneeId);
                    const subDone = d.subtasks.filter((x) => x.completed).length;
                    return (
                      <li key={d.id} style={{ ...card, listStyle: "none", padding: "10px 12px" }}>
                        <div style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
                          <span
                            aria-hidden="true"
                            style={{
                              width: 18, height: 18, borderRadius: 999, flexShrink: 0, marginTop: 1,
                              display: "flex", alignItems: "center", justifyContent: "center",
                              background: "var(--status-success)", color: "var(--text-inverse)", fontSize: FS.micro, lineHeight: "18px", fontWeight: 800,
                            }}
                          >
                            ✓
                          </span>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontSize: FS.lead, lineHeight: lh(FS.lead), fontWeight: 600, ...ellipsis }}>{ls(d.title)}</div>
                            <div style={{ ...caption, marginTop: 1, display: "flex", gap: 8, flexWrap: "wrap" }}>
                              <span>{monthDay(d.date, locale)}</span>
                              {owner && <span>{owner}</span>}
                              {d.subtasks.length > 0 && (
                                <span style={{ fontWeight: 600, color: "var(--text-secondary)", ...num }}>
                                  {fill("project.brief.task.subtasks", { done: subDone, total: d.subtasks.length })}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                        {d.subtasks.length > 0 && (
                          <div style={{ marginTop: 7, paddingTop: 7, borderTop: "1px solid var(--border-faint)", display: "flex", flexDirection: "column", gap: 2 }}>
                            {d.subtasks.slice(0, LIMIT.subtasks).map((st) => (
                              <span
                                key={st.id}
                                data-done={st.completed ? "true" : "false"}
                                style={{
                                  display: "flex", alignItems: "center", gap: 6, fontSize: FS.small, lineHeight: lh(FS.small),
                                  color: st.completed ? "var(--text-secondary)" : "var(--text-faint)",
                                }}
                              >
                                <span aria-hidden="true" style={{ width: 12, textAlign: "center", color: st.completed ? "var(--status-success)" : "var(--text-faint)" }}>
                                  {st.completed ? "✓" : "○"}
                                </span>
                                <span style={{ minWidth: 0, ...ellipsis }}>{st.title}</span>
                              </span>
                            ))}
                            {d.subtasks.length > LIMIT.subtasks && <span style={caption}>{more(d.subtasks.length - LIMIT.subtasks)}</span>}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
              <More>{more(doneWeek - LIMIT.done)}</More>
            </Section>

            {/* 4. People: done, on hand and planned ---------------------------- */}
            <Section label={t("project.brief.people")} index={4}>
              {brief.people.length === 0 ? (
                <div style={{ ...card, padding: "12px 14px" }}><Empty>{t("project.brief.people.empty")}</Empty></div>
              ) : (
                <div style={{ ...card, overflow: "hidden" }}>
                  <PeopleRow
                    head
                    cells={[
                      t("project.brief.people.name"),
                      t("project.brief.people.done"),
                      t("project.brief.people.subtasks"),
                      t("project.brief.people.open"),
                      t("project.brief.people.next"),
                    ]}
                  />
                  {brief.people.slice(0, LIMIT.people).map((p) => (
                    <PeopleRow
                      key={p.id ?? "_none"}
                      testId="brief-person"
                      avatar={<Avatar person={person(p.id)} />}
                      cells={[personName(p.id) ?? t("project.brief.unassigned"), n(p.done), n(p.subtasksDone), n(p.open), n(p.next)]}
                      bars={{ done: p.done / peopleMax, open: p.open / peopleMax }}
                    />
                  ))}
                  <PeopleRow
                    total
                    testId="brief-people-total"
                    cells={[t("project.brief.people.total"), n(doneWeek), n(subtasksDoneWeek), n(brief.openCount), n(brief.nextCount)]}
                  />
                </div>
              )}
            </Section>

            <ShareBrandFooter
              surface="share-brief"
              qrSize={56}
              caption={[fill("project.brief.generated", { date: generated }), userName].filter(Boolean).join(" · ")}
            />
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/**
 * One open task. Left: title, owners, facts as chips, latest note. Right:
 * where it is in the flow (stage and its step on the track) and how far along.
 */
function TaskRowItem({
  row: r,
  first,
  owners,
  title,
  stageTotal,
  fill,
  locale,
}: {
  row: BriefTaskRow;
  first: boolean;
  owners: string;
  title: string;
  stageTotal: number;
  fill: Fill;
  locale: Locale;
}) {
  const t = useT();
  const sc = stageColor(r.stageIndex);
  const done = r.progress >= 100;
  return (
    <li
      style={{
        listStyle: "none", display: "grid", gridTemplateColumns: "minmax(0, 1fr) 170px", gap: 14,
        padding: "9px 0", borderTop: first ? undefined : "1px solid var(--border-faint)",
      }}
    >
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: FS.lead, lineHeight: lh(FS.lead), fontWeight: 600, ...ellipsis }}>{title}</div>
        <div style={{ marginTop: 4, display: "flex", flexWrap: "wrap", alignItems: "center", gap: 5 }}>
          <span style={{ fontSize: FS.small, lineHeight: lh(FS.small), color: "var(--text-muted)", marginRight: 3 }}>{owners}</span>
          {r.due && <Pill color="var(--text-muted)">{fill("project.brief.task.due", { date: monthDay(r.due, locale) })}</Pill>}
          {r.overdueDays > 0 && <Pill color={REASON_COLOR.overdue}>{fill("project.brief.reason.overdue", { n: r.overdueDays })}</Pill>}
          {r.riskLevel === "high" && <Pill color={REASON_COLOR.high_risk}>{t("project.brief.reason.high_risk")}</Pill>}
          {r.successRate !== null && (
            <Pill color={r.successRate < LOW_SUCCESS_RATE ? REASON_COLOR.low_success : "var(--text-muted)"}>
              {fill("project.brief.reason.low_success", { n: r.successRate })}
            </Pill>
          )}
          {r.value && <Pill color="var(--accent-primary)">{formatValue(r.value.amount, r.value.currency, locale, { compact: true })}</Pill>}
          {r.subtasksTotal > 0 && (
            <Pill color="var(--text-muted)">{fill("project.brief.task.subtasks", { done: r.subtasksDone, total: r.subtasksTotal })}</Pill>
          )}
        </div>
        <div style={{ marginTop: 5, display: "flex", gap: 8, fontSize: FS.small, lineHeight: lh(FS.small, 1.45) }}>
          {r.latestNote ? (
            <>
              <span style={{ flexShrink: 0, color: "var(--accent-primary)", fontWeight: 700, whiteSpace: "nowrap" }}>{monthDay(r.latestNote.date, locale)}</span>
              <span style={{ color: "var(--text-secondary)", wordBreak: "break-word" }}>{clip(r.latestNote.text, NOTE_CHARS)}</span>
            </>
          ) : (
            <span style={{ color: "var(--text-faint)", fontStyle: "italic" }}>{t("project.brief.task.noNote")}</span>
          )}
        </div>
      </div>

      {/* Status: stage in the flow + percent done. */}
      <div data-testid="brief-task-status" style={{ display: "flex", flexDirection: "column", justifyContent: "center", gap: 6, paddingLeft: 14, borderLeft: "1px solid var(--border-faint)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
          <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: 999, background: sc, flexShrink: 0 }} />
          <span style={{ flex: 1, minWidth: 0, fontSize: FS.body, lineHeight: lh(FS.body), fontWeight: 700, color: r.stage ? "var(--text-primary)" : "var(--text-faint)", ...ellipsis }}>
            {r.stage ?? t("project.brief.stage.none")}
          </span>
          {r.stageIndex !== null && stageTotal > 0 && (
            <span style={{ fontSize: FS.caption, lineHeight: lh(FS.caption), color: "var(--text-muted)", ...num }}>{`${r.stageIndex + 1}/${stageTotal}`}</span>
          )}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <div style={{ ...track(6), flex: 1 }}>
            <div style={bar(r.progress, done ? "var(--status-success)" : "var(--accent-primary)")} />
          </div>
          <span style={{ width: 40, textAlign: "right", fontSize: FS.lead, lineHeight: lh(FS.lead, 1.2), fontWeight: 800, ...num }}>{r.progress}%</span>
        </div>
      </div>
    </li>
  );
}

/** The colour if the browser can paint it — a bad value would leave the initials on nothing. */
function validColor(c: string | undefined): string | null {
  if (!c) return null;
  if (typeof CSS === "undefined" || typeof CSS.supports !== "function") return c;
  return CSS.supports("color", c) ? c : null;
}

/** Initials over the person's colour (a neutral disc if it can't be painted); a dashed ring for "nobody". */
function Avatar({ person }: { person: Pick<Person, "initials" | "color"> | null }) {
  const size = 22;
  return person ? (
    <span
      aria-hidden="true"
      style={{
        width: size, height: size, borderRadius: 999, flexShrink: 0, display: "inline-flex", alignItems: "center", justifyContent: "center",
        background: validColor(person.color) ?? "var(--border-strong)", color: "var(--text-inverse)", fontSize: FS.micro, lineHeight: `${size}px`, fontWeight: 700,
      }}
    >
      {person.initials}
    </span>
  ) : (
    <span aria-hidden="true" style={{ width: size, height: size, borderRadius: 999, flexShrink: 0, border: "1.5px dashed var(--border-strong)" }} />
  );
}

function PeopleRow({
  cells,
  head,
  total,
  testId,
  avatar,
  bars,
}: {
  cells: string[];
  head?: boolean;
  total?: boolean;
  testId?: string;
  avatar?: ReactNode;
  bars?: { done: number; open: number };
}) {
  const miniBar = (frac: number, color: string) => (
    <span aria-hidden="true" style={{ display: "block", marginTop: 3, ...track(4) }}>
      <span style={{ display: "block", ...bar(Math.round(frac * 100), color) }} />
    </span>
  );
  const size = head ? FS.caption : FS.body;
  return (
    <div
      data-testid={testId}
      style={{
        display: "grid",
        gridTemplateColumns: "minmax(0, 2.2fr) repeat(4, minmax(0, 1fr))",
        alignItems: "center",
        gap: 16,
        padding: head ? "6px 14px" : "6px 14px",
        fontSize: size,
        lineHeight: lh(size),
        fontWeight: head || total ? 700 : 500,
        color: head ? "var(--text-muted)" : "var(--text-primary)",
        letterSpacing: head ? "0.04em" : undefined,
        background: head ? "var(--bg-subtle)" : "transparent",
        borderTop: head ? undefined : total ? "2px solid var(--border-default)" : "1px solid var(--border-faint)",
      }}
    >
      {cells.map((c, i) => (
        <div key={i} style={{ textAlign: i === 0 ? "left" : "right", ...(i === 0 ? {} : num) }}>
          {i === 0 && avatar ? (
            <span style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
              {avatar}
              <span style={{ minWidth: 0, ...ellipsis }}>{c}</span>
            </span>
          ) : (
            <span style={i === 0 ? { display: "block", ...ellipsis } : undefined}>{c}</span>
          )}
          {bars && i === 1 && miniBar(bars.done, "var(--status-success)")}
          {bars && i === 3 && miniBar(bars.open, "var(--status-info)")}
        </div>
      ))}
    </div>
  );
}

function Section({ label, index, children }: { label: string; index: number; children: ReactNode }) {
  return (
    <section aria-label={label}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
        <span
          aria-hidden="true"
          style={{
            width: 22, height: 22, borderRadius: "var(--radius-sm)", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center",
            background: "var(--accent-primary)", color: "var(--text-inverse)", fontSize: FS.small, lineHeight: "22px", fontWeight: 800,
          }}
        >
          {index}
        </span>
        <h3 style={{ margin: 0, fontSize: FS.h2, lineHeight: lh(FS.h2, 1.3), fontWeight: 800, letterSpacing: "-0.01em", color: "var(--text-primary)", whiteSpace: "nowrap" }}>
          {label}
        </h3>
        <span aria-hidden="true" style={{ flex: 1, height: 1, background: "var(--border-faint)" }} />
      </div>
      {children}
    </section>
  );
}

function Panel({ title, aside, children }: { title: string; aside?: string; children: ReactNode }) {
  return (
    <div style={{ ...card, padding: "12px 14px" }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8, marginBottom: 10 }}>
        <span style={{ fontSize: FS.body, lineHeight: lh(FS.body), fontWeight: 700, color: "var(--text-secondary)" }}>{title}</span>
        {aside && <span style={{ fontSize: FS.body, lineHeight: lh(FS.body), fontWeight: 700, color: "var(--text-muted)", ...num }}>{aside}</span>}
      </div>
      {children}
    </div>
  );
}

function SubHeading({ children }: { children: ReactNode }) {
  return <div style={{ marginBottom: 8, fontSize: FS.body, lineHeight: lh(FS.body), fontWeight: 700, color: "var(--text-secondary)" }}>{children}</div>;
}

function Empty({ children }: { children: ReactNode }) {
  return <p style={{ margin: 0, fontSize: FS.body, lineHeight: lh(FS.body), color: "var(--text-muted)" }}>{children}</p>;
}

function More({ children }: { children: string | null }) {
  return children ? <div style={{ marginTop: 6, fontSize: FS.small, lineHeight: lh(FS.small), color: "var(--text-faint)" }}>{children}</div> : null;
}

function Kpi({ value, label, sub, color, small }: { value: string; label: string; sub?: string; color: string; small?: boolean }) {
  const size = small ? 18 : FS.kpi;
  return (
    <div style={{ ...card, padding: "9px 12px 8px", borderTop: `3px solid ${color}` }}>
      <div style={{ fontSize: size, lineHeight: "30px", fontWeight: 800, color: "var(--text-primary)", ...num, ...ellipsis }}>{value}</div>
      <div style={{ marginTop: 1, fontSize: FS.small, lineHeight: lh(FS.small), fontWeight: 600, color: "var(--text-muted)", ...ellipsis }}>{label}</div>
      {sub && <div style={{ marginTop: 2, fontSize: FS.micro, lineHeight: lh(FS.micro), color: "var(--text-faint)", ...ellipsis }}>{sub}</div>}
    </div>
  );
}

function Pill({ color, strong, children }: { color: string; strong?: boolean; children: ReactNode }) {
  const size = strong ? FS.body : FS.micro;
  const style: CSSProperties = {
    display: "inline-flex", alignItems: "center", gap: 6, flexShrink: 0, whiteSpace: "nowrap",
    padding: strong ? "4px 12px" : "0 7px",
    fontSize: size, lineHeight: lh(size, 1.4), fontWeight: strong ? 700 : 600,
    color, border: `1px solid ${color}`, borderRadius: 999, background: "transparent",
  };
  return (
    <span style={style}>
      {strong && <span aria-hidden="true" style={{ display: "inline-block", width: 7, height: 7, borderRadius: 999, background: color, flexShrink: 0 }} />}
      {children}
    </span>
  );
}
