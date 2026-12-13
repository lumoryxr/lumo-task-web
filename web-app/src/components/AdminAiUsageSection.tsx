import { useEffect, useState } from "react";
import type { AdminAiUsageResponse, AdminAiUserUsage } from "@lumo/contracts";
import { api } from "@/api/client";
import { toast } from "@/store/useToastStore";
import { formatNumber } from "@/lib/numberFormat";

type T = (k: string) => string;

/**
 * Admin view of the shared AI quota: site total against the monthly cap, the
 * accounts that used it, and per-account controls (own monthly limit, back to
 * default, extra tokens this month). Only mounted when the quota says the
 * caller is an admin (LUMO_ADMIN_EMAILS), so others never call these routes.
 */
export function AdminAiUsageSection({ t, locale }: { t: T; locale: string }) {
  const [report, setReport] = useState<AdminAiUsageResponse | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [limitDraft, setLimitDraft] = useState<Record<string, string>>({});
  const [grantDraft, setGrantDraft] = useState<Record<string, string>>({});

  useEffect(() => {
    let alive = true;
    setLoadError(false);
    api
      .adminAiUsage(query || undefined)
      .then((r) => alive && setReport(r))
      .catch(() => alive && setLoadError(true));
    return () => {
      alive = false;
    };
  }, [query]);

  const fmt = (n: number) => formatNumber(n, locale as "en" | "zh");

  function replaceRow(row: AdminAiUserUsage) {
    setReport((r) => (r ? { ...r, users: r.users.map((u) => (u.user_id === row.user_id ? row : u)) } : r));
  }

  async function run(userId: string, fn: () => Promise<AdminAiUserUsage>) {
    if (busyId) return;
    setBusyId(userId);
    try {
      replaceRow(await fn());
      toast.success(t("ai.admin.saved"));
    } catch {
      toast.error(t("ai.admin.saveError"));
    } finally {
      setBusyId(null);
    }
  }

  function parseTokens(raw: string | undefined): number | null {
    const n = Number((raw ?? "").replace(/[,\s]/g, ""));
    return Number.isInteger(n) && n >= 0 ? n : null;
  }

  function limitText(u: AdminAiUserUsage): string {
    return u.limit == null ? t("ai.quota.unlimited") : `${fmt(u.used)} / ${fmt(u.limit)}`;
  }

  return (
    <div className="mt-8">
      <h2 className="text-[15px] font-semibold text-text-primary mb-5">{t("ai.admin.title")}</h2>

      <div className="surface-card overflow-hidden">
        {loadError ? (
          <div className="px-5 py-4 text-[11.5px] text-text-muted">{t("ai.admin.loadError")}</div>
        ) : !report ? (
          <div className="px-5 py-4 text-[11.5px] text-text-muted">…</div>
        ) : (
          <>
            <div className="px-5 py-4">
              <div className="text-[12.5px] text-text-primary">
                {t("ai.admin.site").replace("{used}", fmt(report.global.used)).replace("{limit}", fmt(report.global.limit))}
              </div>
              <div className="mt-1 text-[11px] text-text-muted">
                {t("ai.admin.defaults")
                  .replace("{verified}", fmt(report.defaults.verified))
                  .replace("{unverified}", fmt(report.defaults.unverified))}
              </div>
              <form
                className="mt-3 flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  setQuery(search.trim());
                }}
              >
                <input
                  aria-label={t("ai.admin.search")}
                  placeholder={t("ai.admin.search")}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  maxLength={100}
                  className="field flex-1 text-[12px] rounded-lg px-3 py-1.5 bg-surface text-text-primary border border-border-faint"
                />
                <button
                  type="submit"
                  className="text-[12px] px-3 py-1.5 rounded-lg whitespace-nowrap"
                  style={{ background: "var(--accent-fog)", color: "var(--accent-primary)" }}
                >
                  {t("ai.admin.find")}
                </button>
              </form>
            </div>

            {report.users.length === 0 ? (
              <div className="px-5 py-4 border-t border-border-faint text-[11.5px] text-text-muted">
                {t("ai.admin.empty")}
              </div>
            ) : (
              <ul>
                {report.users.map((u) => {
                  const busy = busyId === u.user_id;
                  const name = u.username || u.email || u.user_id;
                  return (
                    <li key={u.user_id} className="border-t border-border-faint px-5 py-3">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[12.5px] font-medium text-text-primary">{name}</span>
                        {u.email && u.username && (
                          <span className="text-[11px] text-text-muted">{u.email}</span>
                        )}
                        {u.override && (
                          <span className="text-[10.5px] px-1.5 rounded" style={{ background: "var(--accent-fog)", color: "var(--accent-primary)" }}>
                            {t("ai.admin.custom")}
                          </span>
                        )}
                        <span className="ml-auto text-[12px] text-text-secondary">{limitText(u)}</span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-text-muted">
                        {t("ai.admin.requests").replace("{n}", fmt(u.requests))}
                        {u.granted > 0 && ` · ${t("ai.admin.granted").replace("{n}", fmt(u.granted))}`}
                        {u.own_used > 0 && ` · ${t("ai.admin.ownUsed").replace("{n}", fmt(u.own_used))}`}
                        {!u.verified && ` · ${t("ai.admin.unverified")}`}
                      </div>
                      <div className="mt-2 flex items-center gap-2 flex-wrap">
                        <input
                          aria-label={`${t("ai.admin.limit")} — ${name}`}
                          placeholder={t("ai.admin.limit")}
                          inputMode="numeric"
                          value={limitDraft[u.user_id] ?? ""}
                          onChange={(e) => setLimitDraft((d) => ({ ...d, [u.user_id]: e.target.value }))}
                          className="field w-32 text-[12px] rounded-lg px-2 py-1 bg-surface text-text-primary border border-border-faint"
                        />
                        <button
                          type="button"
                          disabled={busy || parseTokens(limitDraft[u.user_id]) == null}
                          onClick={() => run(u.user_id, () => api.adminSetAiLimit(u.user_id, parseTokens(limitDraft[u.user_id])))}
                          className="text-[12px] px-2.5 py-1 rounded-lg disabled:opacity-50"
                          style={{ background: "var(--accent-fog)", color: "var(--accent-primary)" }}
                        >
                          {t("ai.admin.setLimit")}
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => run(u.user_id, () => api.adminSetAiLimit(u.user_id, null))}
                          className="text-[12px] px-2.5 py-1 rounded-lg text-text-secondary border border-border-faint disabled:opacity-50"
                        >
                          {t("ai.admin.unlimited")}
                        </button>
                        {u.override && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => run(u.user_id, () => api.adminResetAiLimit(u.user_id))}
                            className="text-[12px] px-2.5 py-1 rounded-lg text-text-secondary border border-border-faint disabled:opacity-50"
                          >
                            {t("ai.admin.reset")}
                          </button>
                        )}
                        <span className="w-2" />
                        <input
                          aria-label={`${t("ai.admin.grant")} — ${name}`}
                          placeholder={t("ai.admin.grant")}
                          inputMode="numeric"
                          value={grantDraft[u.user_id] ?? ""}
                          onChange={(e) => setGrantDraft((d) => ({ ...d, [u.user_id]: e.target.value }))}
                          className="field w-28 text-[12px] rounded-lg px-2 py-1 bg-surface text-text-primary border border-border-faint"
                        />
                        <button
                          type="button"
                          disabled={busy || !parseTokens(grantDraft[u.user_id])}
                          onClick={() => run(u.user_id, () => api.adminGrantAiTokens(u.user_id, parseTokens(grantDraft[u.user_id]) ?? 0))}
                          className="text-[12px] px-2.5 py-1 rounded-lg disabled:opacity-50"
                          style={{ background: "var(--accent-fog)", color: "var(--accent-primary)" }}
                        >
                          {t("ai.admin.addGrant")}
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </div>
    </div>
  );
}
