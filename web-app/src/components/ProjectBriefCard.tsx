import { useRef, useState, type CSSProperties, type ReactNode } from "react";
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
import { localDate, LOW_SUCCESS_RATE, type BriefHealth, type BriefReason, type BriefTaskRow, type ProjectBrief } from "@/utils/projectBrief";
import type { GoalConfidence, Locale, Project, ProjectColor } from "@/types/task";

/**
 * Poster width in CSS px: A4 at 96 dpi (210 mm), so the exported image (2×)
 * reads like a page — it prints and pastes into documents at the size people
 * expect. The page grows as long as the content needs.
 */
const POSTER_WIDTH = 794;
/** How many items each list shows before "+N more". */
const LIMIT = { tasks: 40, done: 20, subtasks: 12, goals: 12, attention: 5, people: 20 } as const;
/** Longest progress note shown, in characters (html2canvas has no line-clamp). */
const NOTE_CHARS = 160;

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
const CONFIDENCE_COLOR: Record<GoalConfidence, string> = HEALTH_COLOR;
const REASON_COLOR: Record<BriefReason, string> = {
  overdue: "var(--status-urgent)",
  high_risk: "var(--status-urgent)",
  low_success: "var(--status-warning)",
};
/** Stage bars, in track order. */
const STAGE_COLORS = ["var(--accent-primary)", "var(--status-info)", "var(--q2-color)", "var(--status-warning)", "var(--q3-color)", "var(--q4-color)"];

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

const ellipsis: CSSProperties = { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };
const num: CSSProperties = { fontVariantNumeric: "tabular-nums" };
const listStyle = (gap: number): CSSProperties => ({ margin: 0, padding: 0, display: "flex", flexDirection: "column", gap });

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
 * The weekly project brief (项目周报) as an A4-wide image to share:
 * health and a one-line summary, then
 *   A. the week in numbers and charts, with what needs attention,
 *   B. team goals and their progress,
 *   C. open tasks per stage,
 *   D. open tasks by group, with their key facts and latest progress note,
 *   E. what closed this week, subtasks included,
 *   F. work per person and what is planned next.
 *
 * Flat by design: solid fills and hairlines, no gradients or shadows. Only the
 * poster (`data-testid="project-brief-poster"`) is captured. It uses plain
 * colour tokens and no SVG — html2canvas can't parse `color-mix()` and draws
 * inline SVG unreliably — so every chart is built from divs.
 */
export function ProjectBriefCard({ project, brief, userName, onClose, generatedAt }: Props) {
  const t = useT();
  const ls = useLocaleString();
  const locale = useAppStore((s) => s.locale);
  const people = usePeopleStore((s) => s.people);
  const personName = (id: string | null) => (id ? people.find((p) => p.id === id)?.name ?? null : null);
  const names = (ids: string[]) => ids.map(personName).filter((x): x is string => !!x).join(", ") || t("project.brief.unassigned");
  const posterRef = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const dialogRef = useModalA11y<HTMLDivElement>(onClose);

  const fill: Fill = (key, vars) => Object.entries(vars).reduce((s, [k, v]) => s.replace(`{${k}}`, String(v)), t(key));
  const more = (n: number) => (n > 0 ? fill("project.brief.more", { n }) : null);
  const n = (v: number) => formatNumber(v, locale);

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
  const generated = fullDate(localDate(generatedAt ?? new Date()), locale);

  async function handleExport() {
    if (!posterRef.current || busy) return;
    setBusy(true);
    try {
      const how = await captureAndShare(posterRef.current, `${slug(project.name)}-brief-${brief.weekStart}.png`, t("project.brief.title"));
      if (how === "downloaded") toast.success(t("project.brief.saved"));
    } catch (e) {
      if (!isShareCancellation(e)) toast.error(t("stats.share.error"));
    } finally {
      setBusy(false);
    }
  }

  // A. Status split: closed / open and flagged / open and fine.
  const statusParts = [
    { key: "done", label: t("project.brief.status.done"), value: brief.doneTotal, color: "var(--status-success)" },
    { key: "flagged", label: t("project.brief.status.flagged"), value: flagged, color: "var(--status-warning)" },
    { key: "open", label: t("project.brief.status.open"), value: Math.max(0, brief.openCount - flagged), color: "var(--status-info)" },
  ];
  const statusTotal = statusParts.reduce((s, p) => s + p.value, 0);
  const dailyMax = Math.max(1, ...brief.daily.map((d) => d.count));

  // C. Stages, the unstaged bucket last.
  const stageRows =
    brief.stages.length > 0
      ? [
          ...brief.stages.map((s, i) => ({ key: s.id, name: s.name, count: s.count, color: STAGE_COLORS[i % STAGE_COLORS.length] })),
          ...(brief.unstaged > 0 ? [{ key: "_none", name: t("project.brief.stage.none"), count: brief.unstaged, color: "var(--border-strong)" }] : []),
        ]
      : [];
  const stageMax = Math.max(1, ...stageRows.map((s) => s.count));

  // D. Open tasks, capped across all groups.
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

  // F. Totals are the real totals (a shared task counts once).
  const subtasksDoneWeek = brief.doneThisWeek.reduce((s, d) => s + d.subtasks.filter((x) => x.completed).length, 0);
  const peopleMax = Math.max(1, ...brief.people.map((p) => Math.max(p.done, p.open)));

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
        <div className="flex items-center justify-end gap-2" style={{ width: POSTER_WIDTH }}>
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
          style={{
            width: POSTER_WIDTH,
            flexShrink: 0,
            background: "var(--bg-base)",
            border: "1px solid var(--border-default)",
            color: "var(--text-primary)",
          }}
        >
          {/* Header: a solid project-colour rule, who, when, health, bottom line. */}
          <div style={{ height: 6, background: COLOR_PRIMARY[project.color] }} />
          <div style={{ padding: "26px 40px 22px", borderBottom: "1px solid var(--border-default)" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
              <div
                aria-hidden="true"
                style={{
                  width: 44, height: 44, borderRadius: "var(--radius-md)", flexShrink: 0,
                  display: "flex", alignItems: "center", justifyContent: "center", fontSize: 22, lineHeight: "44px",
                  background: COLOR_PRIMARY[project.color], color: "var(--text-inverse)",
                }}
              >
                {project.emoji || "📁"}
              </div>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontSize: 12, lineHeight: "16px", color: "var(--text-muted)", letterSpacing: "0.04em" }}>
                  {t("project.brief.kicker")} · {weekLabel(brief.weekStart, brief.weekEnd, locale)}
                </div>
                <div style={{ fontSize: 24, lineHeight: "30px", fontWeight: 700, marginTop: 2, ...ellipsis }}>{project.name}</div>
              </div>
              <Pill color={health} strong>{t(`project.brief.health.${brief.health}`)}</Pill>
            </div>
            <p style={{ margin: "14px 0 0", fontSize: 14, lineHeight: "22px", color: "var(--text-secondary)" }}>{summary}</p>
          </div>

          <div style={{ padding: "24px 40px 28px", display: "flex", flexDirection: "column", gap: 28 }}>
            {/* A. Summary -------------------------------------------------- */}
            <Section label={t("project.brief.section.summary")} index="A">
              <div data-testid="brief-kpis" style={{ display: "grid", gridTemplateColumns: "repeat(6, minmax(0, 1fr))", gap: 10 }}>
                <Kpi
                  value={`${brief.progressPct}%`}
                  label={t("project.brief.kpi.progress")}
                  sub={fill("project.brief.kpi.doneOf", { done: n(brief.doneTotal), total: n(brief.total) })}
                  color="var(--accent-primary)"
                />
                <Kpi value={n(doneWeek)} label={t("project.brief.kpi.done")} />
                <Kpi value={n(brief.openCount)} label={t("project.brief.kpi.open")} />
                <Kpi value={n(flagged)} label={t("project.brief.kpi.attention")} color={flagged > 0 ? health : undefined} />
                <Kpi value={n(brief.nextCount)} label={t("project.brief.kpi.next")} />
                <Kpi value={brief.openValue.length > 0 ? formatValueTotals(brief.openValue, locale) : "—"} label={t("project.brief.value")} small />
              </div>

              <div style={{ marginTop: 16, display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)", gap: 16 }}>
                {/* Closed per day, Monday to Sunday. */}
                <Panel title={t("project.brief.chart.daily")}>
                  <div data-testid="brief-daily" style={{ display: "flex", alignItems: "flex-end", gap: 8, height: 112 }}>
                    {brief.daily.map((d) => (
                      <div
                        key={d.date}
                        data-testid="brief-daily-bar"
                        style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "flex-end", height: "100%" }}
                      >
                        <div style={{ fontSize: 11, lineHeight: "14px", fontWeight: 600, color: d.count > 0 ? "var(--text-primary)" : "var(--text-faint)", ...num }}>
                          {d.count}
                        </div>
                        <div
                          style={{
                            marginTop: 4, width: "100%", maxWidth: 30, borderRadius: 3,
                            height: d.count > 0 ? Math.max(4, Math.round((d.count / dailyMax) * 72)) : 2,
                            background: d.count > 0 ? "var(--accent-primary)" : "var(--border-default)",
                          }}
                        />
                        <div style={{ marginTop: 6, fontSize: 10.5, lineHeight: "14px", color: "var(--text-muted)" }}>{weekday(d.date, locale)}</div>
                      </div>
                    ))}
                  </div>
                </Panel>

                {/* Where every task stands. */}
                <Panel title={t("project.brief.chart.status")}>
                  <div data-testid="brief-status">
                    <div style={{ display: "flex", height: 14, borderRadius: 3, overflow: "hidden", background: "var(--bg-subtle)" }}>
                      {statusTotal > 0 &&
                        statusParts.map((p) =>
                          p.value > 0 ? <div key={p.key} style={{ width: `${(p.value / statusTotal) * 100}%`, background: p.color }} /> : null,
                        )}
                    </div>
                    <div style={{ marginTop: 14, display: "flex", flexDirection: "column", gap: 8 }}>
                      {statusParts.map((p) => (
                        <div key={p.key} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, lineHeight: "16px" }}>
                          <Dot color={p.color} />
                          <span style={{ flex: 1, color: "var(--text-secondary)" }}>{p.label}</span>
                          <b style={num}>{n(p.value)}</b>
                        </div>
                      ))}
                    </div>
                  </div>
                </Panel>
              </div>

              {/* Risks and blockers — the open tasks that need a decision. */}
              <div style={{ marginTop: 16 }}>
                <SubHeading>{t("project.brief.attention")}</SubHeading>
                {flagged === 0 ? (
                  <Empty>{t("project.brief.attention.empty")}</Empty>
                ) : (
                  <ul style={listStyle(6)}>
                    {brief.attention.slice(0, LIMIT.attention).map((r) => {
                      const owner = personName(r.assigneeId);
                      return (
                        <li key={r.taskId} style={{ listStyle: "none", display: "flex", alignItems: "center", gap: 10, fontSize: 12.5, lineHeight: "18px" }}>
                          <Dot color={REASON_COLOR[r.reasons[0]]} />
                          <span style={{ flex: 1, minWidth: 0, fontWeight: 600, ...ellipsis }}>{ls(r.title)}</span>
                          {r.reasons.map((why) => (
                            <Pill key={why} color={REASON_COLOR[why]}>
                              {fill(`project.brief.reason.${why}`, { n: why === "overdue" ? r.overdueDays : r.successRate ?? 0 })}
                            </Pill>
                          ))}
                          {owner && <span style={{ fontSize: 11.5, color: "var(--text-muted)", whiteSpace: "nowrap" }}>{owner}</span>}
                        </li>
                      );
                    })}
                  </ul>
                )}
                <More>{more(flagged - LIMIT.attention)}</More>
              </div>
            </Section>

            {/* B. Team goals + C. stages, side by side ------------------------ */}
            <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 3fr) minmax(0, 2fr)", gap: 28 }}>
              <Section label={t("project.brief.goals")} index="B">
                {brief.goals.length === 0 ? (
                  <Empty>{t("project.brief.goals.empty")}</Empty>
                ) : (
                  <ul style={listStyle(12)}>
                    {brief.goals.slice(0, LIMIT.goals).map((g, i) => {
                      const c = g.confidence ? CONFIDENCE_COLOR[g.confidence] : "var(--accent-primary)";
                      return (
                        <li key={i} style={{ listStyle: "none" }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, lineHeight: "18px" }}>
                            <span style={{ flex: 1, minWidth: 0, fontWeight: 600, ...ellipsis }}>{g.text}</span>
                            {g.confidence && <Pill color={c}>{t(`project.goal.confidence.${g.confidence}`)}</Pill>}
                            <span style={{ fontWeight: 700, color: c, ...num }}>{g.pct}%</span>
                          </div>
                          <div style={{ marginTop: 6, height: 6, borderRadius: 3, background: "var(--bg-subtle)", overflow: "hidden" }}>
                            <div style={{ width: `${g.pct}%`, height: "100%", background: c }} />
                          </div>
                          <div style={{ marginTop: 4, fontSize: 11, lineHeight: "15px", color: "var(--text-muted)", ...num }}>
                            {g.kpi
                              ? `${n(g.current ?? 0)} / ${n(g.target ?? 0)}${g.unit ? ` ${g.unit}` : ""}`
                              : g.done
                                ? t("project.brief.goal.achieved")
                                : t("project.brief.goal.notYet")}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
                <More>{more(brief.goals.length - LIMIT.goals)}</More>
              </Section>

              <Section label={t("project.brief.stages")} index="C">
                {stageRows.length === 0 ? (
                  <Empty>{t("project.brief.stages.empty")}</Empty>
                ) : (
                  <ul style={listStyle(9)}>
                    {stageRows.map((s) => (
                      <li
                        key={s.key}
                        data-testid="brief-stage"
                        style={{ listStyle: "none", display: "grid", gridTemplateColumns: "88px minmax(0, 1fr) 28px", alignItems: "center", gap: 8, fontSize: 12, lineHeight: "16px" }}
                      >
                        <span style={{ color: "var(--text-secondary)", ...ellipsis }}>{s.name}</span>
                        <span style={{ display: "block", height: 10, borderRadius: 2, background: "var(--bg-subtle)", overflow: "hidden" }}>
                          <span style={{ display: "block", height: "100%", width: `${(s.count / stageMax) * 100}%`, background: s.color }} />
                        </span>
                        <b style={{ textAlign: "right", ...num }}>{s.count}</b>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>
            </div>

            {/* D. Current tasks by group --------------------------------------- */}
            <Section label={t("project.brief.tasks")} index="D">
              {shownGroups.length === 0 ? (
                <Empty>{t("project.brief.tasks.empty")}</Empty>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                  {shownGroups.map((g) => (
                    <div key={g.id ?? "_none"}>
                      <div style={{ display: "flex", alignItems: "baseline", gap: 8, paddingBottom: 6, borderBottom: "1px solid var(--border-default)" }}>
                        <span style={{ fontSize: 12.5, lineHeight: "18px", fontWeight: 700 }}>{g.name ?? t("project.brief.group.none")}</span>
                        <span style={{ fontSize: 11, color: "var(--text-faint)", ...num }}>{g.tasks.length}</span>
                      </div>
                      <ul style={{ margin: 0, padding: 0 }}>
                        {g.shown.map((r) => (
                          <TaskRowItem key={r.taskId} row={r} owners={names(r.assigneeIds)} title={ls(r.title)} fill={fill} locale={locale} />
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
              <More>{more(openRows - shownRows)}</More>
            </Section>

            {/* E. Completed this week, with subtasks --------------------------- */}
            <Section label={t("project.brief.done")} index="E">
              {doneWeek === 0 ? (
                <Empty>{t("project.brief.done.empty")}</Empty>
              ) : (
                <ul style={listStyle(10)}>
                  {brief.doneThisWeek.slice(0, LIMIT.done).map((d) => {
                    const owner = personName(d.assigneeId);
                    const subDone = d.subtasks.filter((x) => x.completed).length;
                    return (
                      <li key={d.id} style={{ listStyle: "none", paddingBottom: 10, borderBottom: "1px solid var(--border-faint)" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 9, fontSize: 12.5, lineHeight: "18px" }}>
                          <span aria-hidden="true" style={{ color: "var(--status-success)", fontWeight: 700 }}>✓</span>
                          <span style={{ flex: 1, minWidth: 0, fontWeight: 600, ...ellipsis }}>{ls(d.title)}</span>
                          {d.subtasks.length > 0 && (
                            <span style={{ fontSize: 11, color: "var(--text-muted)", whiteSpace: "nowrap", ...num }}>
                              {fill("project.brief.task.subtasks", { done: subDone, total: d.subtasks.length })}
                            </span>
                          )}
                          {owner && <span style={{ fontSize: 11, color: "var(--text-muted)", whiteSpace: "nowrap" }}>{owner}</span>}
                          <span style={{ fontSize: 11, color: "var(--text-faint)", whiteSpace: "nowrap" }}>{monthDay(d.date, locale)}</span>
                        </div>
                        {d.subtasks.length > 0 && (
                          <div style={{ marginTop: 6, paddingLeft: 20, display: "flex", flexWrap: "wrap", gap: "4px 16px" }}>
                            {d.subtasks.slice(0, LIMIT.subtasks).map((st) => (
                              <span
                                key={st.id}
                                data-done={st.completed ? "true" : "false"}
                                style={{
                                  display: "inline-flex", alignItems: "center", gap: 5, fontSize: 11.5, lineHeight: "16px",
                                  color: st.completed ? "var(--text-secondary)" : "var(--text-faint)",
                                }}
                              >
                                <span aria-hidden="true" style={{ color: st.completed ? "var(--status-success)" : "var(--text-faint)" }}>
                                  {st.completed ? "✓" : "○"}
                                </span>
                                <span>{st.title}</span>
                              </span>
                            ))}
                            {d.subtasks.length > LIMIT.subtasks && (
                              <span style={{ fontSize: 11, color: "var(--text-faint)" }}>{more(d.subtasks.length - LIMIT.subtasks)}</span>
                            )}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
              <More>{more(doneWeek - LIMIT.done)}</More>
            </Section>

            {/* F. People: done, on hand and planned ---------------------------- */}
            <Section label={t("project.brief.people")} index="F">
              {brief.people.length === 0 ? (
                <Empty>{t("project.brief.people.empty")}</Empty>
              ) : (
                <div style={{ border: "1px solid var(--border-default)", borderRadius: "var(--radius-sm)", overflow: "hidden" }}>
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
              qrSize={44}
              caption={[fill("project.brief.generated", { date: generated }), userName].filter(Boolean).join(" · ")}
            />
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** One open task: title, owners and progress; its facts as chips; then the latest note. */
function TaskRowItem({ row: r, owners, title, fill, locale }: { row: BriefTaskRow; owners: string; title: string; fill: Fill; locale: Locale }) {
  const t = useT();
  return (
    <li style={{ listStyle: "none", padding: "9px 0", borderBottom: "1px solid var(--border-faint)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 12.5, lineHeight: "18px" }}>
        <span style={{ flex: 1, minWidth: 0, fontWeight: 600, ...ellipsis }}>{title}</span>
        <span style={{ fontSize: 11.5, color: "var(--text-muted)", maxWidth: 220, ...ellipsis }}>{owners}</span>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6, width: 92, flexShrink: 0 }}>
          <span style={{ display: "block", flex: 1, height: 5, borderRadius: 3, background: "var(--bg-subtle)", overflow: "hidden" }}>
            <span style={{ display: "block", height: "100%", width: `${r.progress}%`, background: "var(--accent-primary)" }} />
          </span>
          <span style={{ fontSize: 11, fontWeight: 600, width: 30, textAlign: "right", ...num }}>{r.progress}%</span>
        </span>
      </div>
      <div style={{ marginTop: 5, display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
        {r.stage && <Pill color="var(--status-info)">{r.stage}</Pill>}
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
      <div style={{ marginTop: 6, display: "flex", gap: 8, fontSize: 11.5, lineHeight: "17px" }}>
        {r.latestNote ? (
          <>
            <span style={{ flexShrink: 0, color: "var(--accent-primary)", fontWeight: 600, whiteSpace: "nowrap" }}>{monthDay(r.latestNote.date, locale)}</span>
            <span style={{ color: "var(--text-secondary)", wordBreak: "break-word" }}>{clip(r.latestNote.text, NOTE_CHARS)}</span>
          </>
        ) : (
          <span style={{ color: "var(--text-faint)" }}>{t("project.brief.task.noNote")}</span>
        )}
      </div>
    </li>
  );
}

function PeopleRow({
  cells,
  head,
  total,
  testId,
  bars,
}: {
  cells: string[];
  head?: boolean;
  total?: boolean;
  testId?: string;
  bars?: { done: number; open: number };
}) {
  const bar = (frac: number, color: string) => (
    <span aria-hidden="true" style={{ display: "block", marginTop: 3, height: 4, borderRadius: 2, background: "var(--bg-subtle)", overflow: "hidden" }}>
      <span style={{ display: "block", height: "100%", width: `${Math.round(frac * 100)}%`, background: color }} />
    </span>
  );
  return (
    <div
      data-testid={testId}
      style={{
        display: "grid",
        gridTemplateColumns: "minmax(0, 2fr) repeat(4, minmax(0, 1fr))",
        gap: 12,
        padding: "8px 14px",
        fontSize: head ? 10.5 : 12.5,
        lineHeight: head ? "14px" : "18px",
        fontWeight: head || total ? 700 : 400,
        color: head ? "var(--text-muted)" : "var(--text-primary)",
        letterSpacing: head ? "0.04em" : undefined,
        background: head || total ? "var(--bg-subtle)" : "transparent",
        borderTop: head ? undefined : "1px solid var(--border-faint)",
      }}
    >
      {cells.map((c, i) => (
        <div key={i} style={{ textAlign: i === 0 ? "left" : "right", ...(i === 0 ? ellipsis : num) }}>
          {c}
          {bars && i === 1 && bar(bars.done, "var(--status-success)")}
          {bars && i === 3 && bar(bars.open, "var(--status-info)")}
        </div>
      ))}
    </div>
  );
}

function Section({ label, index, children }: { label: string; index: string; children: ReactNode }) {
  return (
    <section aria-label={label}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12, paddingBottom: 8, borderBottom: "2px solid var(--text-primary)" }}>
        <span aria-hidden="true" style={{ fontSize: 11, lineHeight: "16px", fontWeight: 700, color: "var(--accent-primary)" }}>{index}</span>
        <h3 style={{ margin: 0, fontSize: 13, lineHeight: "16px", fontWeight: 700, letterSpacing: "0.04em", color: "var(--text-primary)" }}>{label}</h3>
      </div>
      {children}
    </section>
  );
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div style={{ padding: "12px 14px", border: "1px solid var(--border-default)", borderRadius: "var(--radius-sm)" }}>
      <SubHeading>{title}</SubHeading>
      {children}
    </div>
  );
}

function SubHeading({ children }: { children: ReactNode }) {
  return <div style={{ marginBottom: 10, fontSize: 11, lineHeight: "15px", fontWeight: 600, color: "var(--text-muted)" }}>{children}</div>;
}

function Empty({ children }: { children: ReactNode }) {
  return <p style={{ margin: 0, fontSize: 12, lineHeight: "18px", color: "var(--text-muted)" }}>{children}</p>;
}

function More({ children }: { children: string | null }) {
  return children ? <div style={{ marginTop: 8, fontSize: 11, lineHeight: "15px", color: "var(--text-faint)" }}>{children}</div> : null;
}

function Kpi({ value, label, sub, color, small }: { value: string; label: string; sub?: string; color?: string; small?: boolean }) {
  return (
    <div style={{ padding: "10px 12px", borderRadius: "var(--radius-sm)", background: "var(--bg-subtle)" }}>
      <div style={{ fontSize: small ? 16 : 22, lineHeight: "26px", fontWeight: 700, color: color ?? "var(--text-primary)", ...num, ...ellipsis }}>{value}</div>
      <div style={{ marginTop: 2, fontSize: 10.5, lineHeight: "14px", color: "var(--text-muted)", ...ellipsis }}>{label}</div>
      {sub && <div style={{ fontSize: 10, lineHeight: "13px", color: "var(--text-faint)", ...ellipsis }}>{sub}</div>}
    </div>
  );
}

function Pill({ color, strong, children }: { color: string; strong?: boolean; children: ReactNode }) {
  const style: CSSProperties = {
    display: "inline-flex", alignItems: "center", gap: 6, flexShrink: 0, whiteSpace: "nowrap",
    padding: strong ? "4px 10px" : "1px 7px",
    fontSize: strong ? 12 : 10.5, lineHeight: strong ? "16px" : "15px", fontWeight: 600,
    color, border: `1px solid ${color}`, borderRadius: 999, background: "transparent",
  };
  return (
    <span style={style}>
      {strong && <Dot color={color} />}
      {children}
    </span>
  );
}

function Dot({ color }: { color: string }) {
  return <span aria-hidden="true" style={{ display: "inline-block", width: 7, height: 7, borderRadius: 999, background: color, flexShrink: 0 }} />;
}
