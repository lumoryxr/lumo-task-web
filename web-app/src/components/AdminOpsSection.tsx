import { useCallback, useEffect, useState } from "react";
import type { AdminAuditEvent, AdminAuditQuery, AdminOpsOverview } from "@lumo/contracts";
import { api } from "@/api/client";
import { formatNumber } from "@/lib/numberFormat";
import { isApiError } from "@/api/ApiError";
import { toast } from "@/store/useToastStore";

type T = (k: string) => string;

/**
 * Admin view of how the site is doing: an operations overview (accounts, AI
 * calls and the shared quota, security events in the last 24 hours) and the
 * audit log with filters. Only mounted when the quota says the caller is an
 * admin (LUMO_ADMIN_EMAILS), so others never call these routes; the backend
 * refuses them anyway.
 */
export function AdminOpsSection({ t, locale }: { t: T; locale: string }) {
  return (
    <>
      <OpsOverview t={t} locale={locale} />
      <AuditLog t={t} locale={locale} />
    </>
  );
}

function fill(text: string, values: Record<string, string>): string {
  return Object.entries(values).reduce((s, [k, v]) => s.replace(`{${k}}`, v), text);
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-[96px]">
      <div className="text-[10.5px] text-text-muted">{label}</div>
      <div className="text-[14px] font-medium text-text-primary">{value}</div>
    </div>
  );
}

/**
 * Emails one test alert to the alert recipients, so an admin can see that
 * alert mail arrives without waiting for something to go wrong. The server
 * answers counts only (never the addresses) and allows one a minute.
 */
function TestAlertButton({ t }: { t: T }) {
  const [sending, setSending] = useState(false);
  const send = async () => {
    setSending(true);
    try {
      const r = await api.adminTestAlert();
      const counts = { sent: String(r.sent), recipients: String(r.recipients) };
      if (r.recipients === 0) toast.error(t("admin.ops.testAlertNoRecipients"));
      else if (r.sent < r.recipients) toast.error(fill(t("admin.ops.testAlertPartial"), counts));
      else toast.success(fill(t("admin.ops.testAlertSent"), counts));
    } catch (err) {
      const limited = isApiError(err) && err.code === "TEST_ALERT_LIMITED";
      toast.error(t(limited ? "admin.ops.testAlertLimited" : "admin.ops.testAlertError"));
    } finally {
      setSending(false);
    }
  };
  return (
    <button
      type="button"
      onClick={send}
      disabled={sending}
      className="text-[12px] px-2.5 py-1 rounded-lg text-text-secondary border border-border-faint disabled:opacity-50"
    >
      {t("admin.ops.testAlert")}
    </button>
  );
}

function OpsOverview({ t, locale }: { t: T; locale: string }) {
  const [data, setData] = useState<AdminOpsOverview | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let alive = true;
    setLoadError(false);
    api
      .adminOpsOverview()
      .then((r) => alive && setData(r))
      .catch(() => alive && setLoadError(true));
    return () => {
      alive = false;
    };
  }, [reload]);

  const fmt = (n: number) => formatNumber(n, locale as "en" | "zh");
  const pct = (r: number) => `${formatNumber(r * 100, locale as "en" | "zh", 1)}%`;

  return (
    <div className="mt-8">
      <div className="flex items-center mb-5">
        <h2 className="text-[15px] font-semibold text-text-primary">{t("admin.ops.title")}</h2>
        <div className="ml-auto flex items-center gap-2">
          <TestAlertButton t={t} />
          <button
            type="button"
            onClick={() => setReload((n) => n + 1)}
            className="text-[12px] px-2.5 py-1 rounded-lg text-text-secondary border border-border-faint"
          >
            {t("admin.ops.refresh")}
          </button>
        </div>
      </div>

      <div className="surface-card overflow-hidden">
        {loadError ? (
          <div className="px-5 py-4 text-[11.5px] text-text-muted">{t("admin.ops.loadError")}</div>
        ) : !data ? (
          <div className="px-5 py-4 text-[11.5px] text-text-muted">…</div>
        ) : (
          <>
            <section className="px-5 py-4">
              <h3 className="text-[12px] font-medium text-text-secondary mb-2">{t("admin.ops.users")}</h3>
              <div className="flex flex-wrap gap-4">
                <Stat label={t("admin.ops.usersTotal")} value={fmt(data.users.total)} />
                <Stat label={t("admin.ops.usersNew24h")} value={fmt(data.users.new24h)} />
                <Stat label={t("admin.ops.usersNew7d")} value={fmt(data.users.new7d)} />
                <Stat label={t("admin.ops.usersBound")} value={fmt(data.users.bound)} />
                <Stat label={t("admin.ops.usersAiActive")} value={fmt(data.users.aiActive24h)} />
              </div>
            </section>

            <section className="px-5 py-4 border-t border-border-faint">
              <h3 className="text-[12px] font-medium text-text-secondary mb-2">{t("admin.ops.ai")}</h3>
              <div className="flex flex-wrap gap-4">
                <Stat label={t("admin.ops.aiRequests")} value={fmt(data.ai24h.requests)} />
                <Stat label={t("admin.ops.aiErrorRate")} value={pct(data.ai24h.errorRate)} />
                <Stat
                  label={t("admin.ops.aiP95")}
                  value={data.ai24h.p95LatencyMs == null ? "—" : `${fmt(data.ai24h.p95LatencyMs)} ms`}
                />
                <Stat label={t("admin.ops.aiRefused")} value={fmt(data.ai24h.quotaRefused)} />
                <Stat label={t("admin.ops.aiCharged")} value={fmt(data.ai24h.chargedTokens)} />
              </div>
              <div className="mt-2 text-[11px] text-text-muted">
                {fill(t("admin.ops.aiBreakdown"), {
                  ok: fmt(data.ai24h.ok),
                  errors: fmt(data.ai24h.errors),
                  timeouts: fmt(data.ai24h.timeouts),
                  system: fmt(data.ai24h.bySource.system),
                  own: fmt(data.ai24h.bySource.own),
                })}
              </div>
              {data.ai24h.byFeature.length > 0 && (
                <div className="mt-1 text-[11px] text-text-muted">
                  {data.ai24h.byFeature.map((f) => `${f.feature} ${fmt(f.requests)}`).join(" · ")}
                </div>
              )}
              <div className="mt-2 text-[11.5px] text-text-secondary">
                {fill(t("admin.ops.quota"), {
                  dayUsed: fmt(data.quota.dayUsed),
                  dayLimit: fmt(data.quota.dayLimit),
                  monthUsed: fmt(data.quota.monthUsed),
                  monthLimit: fmt(data.quota.monthLimit),
                })}
              </div>
            </section>

            <section className="px-5 py-4 border-t border-border-faint">
              <h3 className="text-[12px] font-medium text-text-secondary mb-2">{t("admin.ops.topUsers")}</h3>
              {data.topAiUsers24h.length === 0 ? (
                <div className="text-[11.5px] text-text-muted">{t("admin.ops.topUsersEmpty")}</div>
              ) : (
                <ul className="space-y-1">
                  {data.topAiUsers24h.map((u) => (
                    <li key={u.userId} className="flex items-center gap-2 text-[12px]">
                      <span className="text-text-primary">{u.username || u.userId}</span>
                      <span className="ml-auto text-text-secondary">
                        {fill(t("admin.ops.topUserLine"), {
                          tokens: fmt(u.tokens),
                          requests: fmt(u.requests),
                        })}
                        {u.errors > 0 && ` · ${fill(t("admin.ops.topUserErrors"), { n: fmt(u.errors) })}`}
                        {u.quotaRefused > 0 && ` · ${fill(t("admin.ops.topUserRefused"), { n: fmt(u.quotaRefused) })}`}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="px-5 py-4 border-t border-border-faint">
              <h3 className="text-[12px] font-medium text-text-secondary mb-2">{t("admin.ops.security")}</h3>
              <div className="flex flex-wrap gap-4">
                <Stat label={t("admin.ops.secSigninFailed")} value={fmt(data.security24h.signinFailed)} />
                <Stat label={t("admin.ops.secLocked")} value={fmt(data.security24h.signinLocked)} />
                <Stat label={t("admin.ops.secSignups")} value={fmt(data.security24h.registrations)} />
                <Stat label={t("admin.ops.secIpLimited")} value={fmt(data.security24h.signupIpLimited)} />
                <Stat label={t("admin.ops.secDeleted")} value={fmt(data.security24h.accountsDeleted)} />
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  );
}

type Filters = Pick<AdminAuditQuery, "event" | "userId" | "ip">;

function AuditLog({ t, locale }: { t: T; locale: string }) {
  const [draft, setDraft] = useState<Filters>({});
  const [filters, setFilters] = useState<Filters>({});
  const [items, setItems] = useState<AdminAuditEvent[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [retention, setRetention] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);

  const load = useCallback(
    async (f: Filters, before?: string) => {
      setLoading(true);
      setLoadError(false);
      try {
        const r = await api.adminAudit({ ...f, before, limit: 50 });
        setItems((prev) => (before ? [...prev, ...r.items] : r.items));
        setCursor(r.nextCursor);
        setRetention(r.retentionDays);
      } catch {
        setLoadError(true);
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    void load(filters);
  }, [filters, load]);

  const when = (iso: string) =>
    new Date(iso).toLocaleString(locale === "zh" ? "zh-CN" : "en-US", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });

  const fields: Array<{ key: keyof Filters; label: string; width: string }> = [
    { key: "event", label: t("admin.audit.filterEvent"), width: "w-40" },
    { key: "userId", label: t("admin.audit.filterUser"), width: "w-40" },
    { key: "ip", label: t("admin.audit.filterIp"), width: "w-32" },
  ];

  return (
    <div className="mt-8">
      <h2 className="text-[15px] font-semibold text-text-primary mb-1">{t("admin.audit.title")}</h2>
      {retention != null && (
        <div className="text-[11px] text-text-muted mb-4">
          {fill(t("admin.audit.retention"), { days: String(retention) })}
        </div>
      )}

      <div className="surface-card overflow-hidden">
        <form
          className="px-5 py-4 flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const next: Filters = {};
            for (const { key } of fields) {
              const v = draft[key]?.trim();
              if (v) next[key] = v;
            }
            setFilters(next);
          }}
        >
          {fields.map(({ key, label, width }) => (
            <input
              key={key}
              aria-label={label}
              placeholder={label}
              value={draft[key] ?? ""}
              onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))}
              maxLength={64}
              className={`field ${width} text-[12px] rounded-lg px-3 py-1.5 bg-surface text-text-primary border border-border-faint`}
            />
          ))}
          <button
            type="submit"
            className="text-[12px] px-3 py-1.5 rounded-lg whitespace-nowrap"
            style={{ background: "var(--accent-fog)", color: "var(--accent-primary)" }}
          >
            {t("admin.audit.apply")}
          </button>
        </form>

        {loadError && (
          <div className="px-5 py-3 border-t border-border-faint text-[11.5px] text-text-muted">
            {t("admin.audit.loadError")}
          </div>
        )}

        {!loadError && !loading && items.length === 0 ? (
          <div className="px-5 py-4 border-t border-border-faint text-[11.5px] text-text-muted">
            {t("admin.audit.empty")}
          </div>
        ) : (
          <ul>
            {items.map((e) => {
              const details = Object.keys(e.details).length > 0 ? JSON.stringify(e.details) : "";
              return (
                <li key={e.id} className="border-t border-border-faint px-5 py-2.5">
                  <div className="flex items-center gap-2 flex-wrap text-[12px]">
                    <span className="font-mono text-text-primary">{e.event}</span>
                    <span className="text-text-secondary">{e.username || e.userId || t("admin.audit.anonymous")}</span>
                    {e.targetUserId && (
                      <span className="text-text-muted">
                        {fill(t("admin.audit.target"), { id: e.targetUserId })}
                      </span>
                    )}
                    <span className="ml-auto text-[11px] text-text-muted">{when(e.ts)}</span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-text-muted break-all">
                    {[e.ip, details].filter(Boolean).join(" · ")}
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {cursor && (
          <div className="px-5 py-3 border-t border-border-faint">
            <button
              type="button"
              disabled={loading}
              onClick={() => load(filters, cursor)}
              className="text-[12px] px-3 py-1.5 rounded-lg text-text-secondary border border-border-faint disabled:opacity-50"
            >
              {t("admin.audit.more")}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
