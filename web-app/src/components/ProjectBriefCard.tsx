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
import { formatValueTotals } from "@/lib/taskValue";
import { localDate, type BriefHealth, type BriefReason, type ProjectBrief } from "@/utils/projectBrief";
import type { GoalConfidence, Locale, Project, ProjectColor } from "@/types/task";

/** Poster width in CSS px: reads at full size on a phone, exported at 2×. */
const POSTER_WIDTH = 480;
/** How many items each list shows before "+N more" — a brief stays one screen. */
const LIMIT = { updates: 4, attention: 4, done: 5, upcoming: 4, goals: 4 } as const;
/** Longest progress note shown, in characters (html2canvas has no line-clamp). */
const NOTE_CHARS = 140;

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
/** Stage bar segments, in track order. */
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
 * The weekly project brief (项目周报) as an image to share with leadership:
 * health and a one-line summary first, then the four numbers that matter,
 * goals and where the work sits, the week's progress notes, risks with their
 * reasons and owners, what closed, and what is due next.
 *
 * Only the poster (`data-testid="project-brief-poster"`) is captured, so the
 * controls stay out of the image. It uses plain colour tokens and no SVG —
 * html2canvas can't parse `color-mix()` and draws inline SVG unreliably.
 */
export function ProjectBriefCard({ project, brief, userName, onClose, generatedAt }: Props) {
  const t = useT();
  const ls = useLocaleString();
  const locale = useAppStore((s) => s.locale);
  const people = usePeopleStore((s) => s.people);
  const personName = (id: string | null) => (id ? people.find((p) => p.id === id)?.name ?? null : null);
  const posterRef = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const dialogRef = useModalA11y<HTMLDivElement>(onClose);

  const fill = (key: string, vars: Record<string, string | number>) =>
    Object.entries(vars).reduce((s, [k, v]) => s.replace(`{${k}}`, String(v)), t(key));
  const more = (n: number) => (n > 0 ? fill("project.brief.more", { n }) : null);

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
  const stageTotal = brief.stages.reduce((n, s) => n + s.count, 0) + brief.unstaged;
  const showStages = brief.stages.length > 0 && stageTotal > 0;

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

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("project.brief.title")}
      ref={dialogRef}
      tabIndex={-1}
      className="fixed inset-0 z-[9999] overflow-y-auto"
      style={{ background: "rgba(0,0,0,0.72)", backdropFilter: "blur(4px)" }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        className="min-h-full flex flex-col items-center gap-4 px-4 py-6"
        onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      >
        {/* Controls — outside the captured poster. */}
        <div className="flex items-center justify-end gap-2" style={{ width: POSTER_WIDTH, maxWidth: "100%" }}>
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
            maxWidth: "100%",
            flexShrink: 0,
            background: "var(--bg-base)",
            border: "1px solid var(--border-default)",
            borderRadius: "var(--radius-xl)",
            overflow: "hidden",
            boxShadow: "var(--shadow-modal)",
            color: "var(--text-primary)",
          }}
        >
          {/* Header: who, when, health, bottom line. */}
          <div
            style={{
              padding: "24px 26px 20px",
              background: "linear-gradient(160deg, var(--accent-fog) 0%, var(--bg-base) 72%)",
              borderBottom: "1px solid var(--border-faint)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <div
                aria-hidden="true"
                style={{
                  width: 40, height: 40, borderRadius: "var(--radius-lg)", flexShrink: 0,
                  display: "flex", alignItems: "center", justifyContent: "center", fontSize: 20, lineHeight: "40px",
                  background: COLOR_PRIMARY[project.color], color: "var(--text-inverse)",
                }}
              >
                {project.emoji || "📁"}
              </div>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontSize: 11, lineHeight: "15px", color: "var(--text-muted)", letterSpacing: "0.04em" }}>
                  {t("project.brief.kicker")} · {weekLabel(brief.weekStart, brief.weekEnd, locale)}
                </div>
                <div style={{ fontSize: 20, lineHeight: "26px", fontWeight: 700, marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {project.name}
                </div>
              </div>
              <Pill color={health} strong>{t(`project.brief.health.${brief.health}`)}</Pill>
            </div>
            <p style={{ margin: "14px 0 0", fontSize: 13.5, lineHeight: "21px", color: "var(--text-secondary)" }}>{summary}</p>
          </div>

          <div style={{ padding: "18px 26px 22px", display: "flex", flexDirection: "column", gap: 20 }}>
            {/* The four numbers + overall progress bar. */}
            <div data-testid="brief-kpis">
              <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 8 }}>
                <Kpi value={`${brief.progressPct}%`} label={t("project.brief.kpi.progress")} color="var(--accent-primary)" />
                <Kpi value={String(doneWeek)} label={t("project.brief.kpi.done")} />
                <Kpi value={String(brief.openCount)} label={t("project.brief.kpi.open")} />
                <Kpi value={String(flagged)} label={t("project.brief.kpi.attention")} color={flagged > 0 ? health : undefined} />
              </div>
              <div style={{ marginTop: 14, height: 6, borderRadius: 999, background: "var(--bg-subtle)", overflow: "hidden" }}>
                <div style={{ width: `${brief.progressPct}%`, height: "100%", borderRadius: 999, background: "var(--accent-primary)" }} />
              </div>
              <div style={{ marginTop: 7, display: "flex", justifyContent: "space-between", gap: 12, fontSize: 11, lineHeight: "15px", color: "var(--text-muted)" }}>
                <span>{fill("project.brief.kpi.doneOf", { done: brief.doneTotal, total: brief.total })}</span>
                {brief.openValue.length > 0 && (
                  <span style={{ whiteSpace: "nowrap" }}>
                    {t("project.brief.value")}{" "}
                    <span style={{ color: "var(--text-primary)", fontWeight: 600 }}>{formatValueTotals(brief.openValue, locale)}</span>
                  </span>
                )}
              </div>
            </div>

            {brief.goals.length > 0 && (
              <Section label={t("project.brief.goals")} more={more(brief.goals.length - LIMIT.goals)}>
                {brief.goals.slice(0, LIMIT.goals).map((g, i) => {
                  const c = g.confidence ? CONFIDENCE_COLOR[g.confidence] : "var(--accent-primary)";
                  return (
                    <li key={i} style={{ listStyle: "none" }}>
                      <div style={{ display: "flex", alignItems: "baseline", gap: 10, fontSize: 12.5, lineHeight: "18px" }}>
                        <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{g.text}</span>
                        <span style={{ fontWeight: 600, color: c, fontVariantNumeric: "tabular-nums" }}>{g.pct}%</span>
                      </div>
                      <div style={{ marginTop: 5, height: 4, borderRadius: 999, background: "var(--bg-subtle)", overflow: "hidden" }}>
                        <div style={{ width: `${g.pct}%`, height: "100%", background: c }} />
                      </div>
                    </li>
                  );
                })}
              </Section>
            )}

            {showStages && (
              <Section label={t("project.brief.stages")}>
                <li style={{ listStyle: "none" }}>
                  <div style={{ display: "flex", height: 8, borderRadius: 999, overflow: "hidden", background: "var(--bg-subtle)" }}>
                    {brief.stages.map((s, i) =>
                      s.count > 0 ? <div key={s.id} style={{ width: `${(s.count / stageTotal) * 100}%`, background: STAGE_COLORS[i % STAGE_COLORS.length] }} /> : null,
                    )}
                  </div>
                  <div style={{ marginTop: 8, display: "flex", flexWrap: "wrap", gap: "4px 14px", fontSize: 11.5, lineHeight: "16px", color: "var(--text-secondary)" }}>
                    {brief.stages.map((s, i) => (
                      <span key={s.id} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                        <Dot color={STAGE_COLORS[i % STAGE_COLORS.length]} />
                        {s.name} <b style={{ color: "var(--text-primary)" }}>{s.count}</b>
                      </span>
                    ))}
                    {brief.unstaged > 0 && (
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                        <Dot color="var(--border-strong)" />
                        {t("project.brief.stage.none")} <b style={{ color: "var(--text-primary)" }}>{brief.unstaged}</b>
                      </span>
                    )}
                  </div>
                </li>
              </Section>
            )}

            <Section label={t("project.brief.updates")} more={more(brief.updates.length - LIMIT.updates)} empty={brief.updates.length === 0 ? t("project.brief.updates.empty") : null}>
              {brief.updates.slice(0, LIMIT.updates).map((u) => (
                <li key={u.noteId} style={{ listStyle: "none", paddingLeft: 11, borderLeft: "2px solid var(--accent-edge)" }}>
                  <div style={{ display: "flex", alignItems: "baseline", gap: 10 }}>
                    <span style={{ flex: 1, minWidth: 0, fontSize: 12.5, lineHeight: "18px", fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {ls(u.title)}
                    </span>
                    <span style={{ fontSize: 11, lineHeight: "16px", color: "var(--text-faint)", whiteSpace: "nowrap" }}>{monthDay(u.date, locale)}</span>
                  </div>
                  <div style={{ marginTop: 2, fontSize: 12, lineHeight: "18px", color: "var(--text-secondary)", wordBreak: "break-word" }}>
                    {clip(u.text, NOTE_CHARS)}
                  </div>
                </li>
              ))}
            </Section>

            <Section label={t("project.brief.attention")} more={more(brief.attention.length - LIMIT.attention)} empty={flagged === 0 ? t("project.brief.attention.empty") : null}>
              {brief.attention.slice(0, LIMIT.attention).map((r) => {
                const owner = personName(r.assigneeId);
                return (
                  <li key={r.taskId} style={{ listStyle: "none", display: "flex", gap: 10, alignItems: "flex-start" }}>
                    <span style={{ display: "flex", alignItems: "center", height: 18, flexShrink: 0 }}><Dot color={REASON_COLOR[r.reasons[0]]} /></span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 12.5, lineHeight: "18px", fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{ls(r.title)}</div>
                      <div style={{ marginTop: 4, display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                        {r.reasons.map((why) => (
                          <Pill key={why} color={REASON_COLOR[why]}>
                            {fill(`project.brief.reason.${why}`, { n: why === "overdue" ? r.overdueDays : r.successRate ?? 0 })}
                          </Pill>
                        ))}
                        {owner && <span style={{ fontSize: 11, lineHeight: "16px", color: "var(--text-muted)" }}>{owner}</span>}
                      </div>
                    </div>
                  </li>
                );
              })}
            </Section>

            <Section label={t("project.brief.done")} more={more(doneWeek - LIMIT.done)} empty={doneWeek === 0 ? t("project.brief.done.empty") : null}>
              {brief.doneThisWeek.slice(0, LIMIT.done).map((d) => (
                <li key={d.id} style={{ listStyle: "none", display: "flex", alignItems: "baseline", gap: 9, fontSize: 12.5, lineHeight: "18px" }}>
                  <span aria-hidden="true" style={{ color: "var(--status-success)", fontWeight: 700 }}>✓</span>
                  <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{ls(d.title)}</span>
                  <span style={{ fontSize: 11, color: "var(--text-faint)", whiteSpace: "nowrap" }}>{monthDay(d.date, locale)}</span>
                </li>
              ))}
            </Section>

            {brief.upcoming.length > 0 && (
              <Section label={t("project.brief.next")} more={more(brief.upcoming.length - LIMIT.upcoming)}>
                {brief.upcoming.slice(0, LIMIT.upcoming).map((u) => {
                  const owner = personName(u.assigneeId);
                  return (
                    <li key={u.taskId} style={{ listStyle: "none", display: "flex", alignItems: "baseline", gap: 10, fontSize: 12.5, lineHeight: "18px" }}>
                      <span style={{ width: 52, flexShrink: 0, fontSize: 11, color: "var(--accent-primary)", fontWeight: 600, whiteSpace: "nowrap" }}>{monthDay(u.due, locale)}</span>
                      <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{ls(u.title)}</span>
                      {owner && <span style={{ fontSize: 11, color: "var(--text-muted)", whiteSpace: "nowrap" }}>{owner}</span>}
                    </li>
                  );
                })}
              </Section>
            )}

            <ShareBrandFooter
              surface="share-brief"
              qrSize={40}
              caption={[fill("project.brief.generated", { date: generated }), userName].filter(Boolean).join(" · ")}
            />
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function Section({ label, more, empty, children }: { label: string; more?: string | null; empty?: string | null; children: ReactNode }) {
  return (
    <section aria-label={label}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
        <span aria-hidden="true" style={{ width: 3, height: 12, borderRadius: 2, background: "var(--accent-primary)" }} />
        <h3 style={{ margin: 0, fontSize: 11.5, lineHeight: "16px", fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--text-secondary)" }}>
          {label}
        </h3>
      </div>
      {empty ? (
        <p style={{ margin: 0, fontSize: 12, lineHeight: "18px", color: "var(--text-muted)" }}>{empty}</p>
      ) : (
        <ul style={{ margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 10 }}>{children}</ul>
      )}
      {more && <div style={{ marginTop: 8, fontSize: 11, lineHeight: "15px", color: "var(--text-faint)" }}>{more}</div>}
    </section>
  );
}

function Kpi({ value, label, color }: { value: string; label: string; color?: string }) {
  return (
    <div style={{ padding: "10px 10px 9px", borderRadius: "var(--radius-lg)", background: "var(--bg-surface)", border: "1px solid var(--border-faint)" }}>
      <div style={{ fontSize: 22, lineHeight: "26px", fontWeight: 700, color: color ?? "var(--text-primary)", fontVariantNumeric: "tabular-nums" }}>{value}</div>
      <div style={{ marginTop: 2, fontSize: 10.5, lineHeight: "14px", color: "var(--text-muted)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{label}</div>
    </div>
  );
}

function Pill({ color, strong, children }: { color: string; strong?: boolean; children: ReactNode }) {
  const style: CSSProperties = {
    display: "inline-flex", alignItems: "center", gap: 6, flexShrink: 0, whiteSpace: "nowrap",
    padding: strong ? "4px 10px" : "1px 7px",
    fontSize: strong ? 11.5 : 10.5, lineHeight: strong ? "16px" : "15px", fontWeight: 600,
    color, border: `1px solid ${color}`, borderRadius: 999, background: "var(--bg-subtle)",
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
