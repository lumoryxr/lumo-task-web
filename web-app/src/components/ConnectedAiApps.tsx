import { useCallback, useEffect, useState } from "react";
import type { OAuthGrantWire } from "@lumo/contracts";
import { useT } from "@/i18n/useT";
import { useAppStore } from "@/store/useAppStore";
import { api } from "@/api/client";
import { presentError } from "@/lib/presentError";
import { toast } from "@/store/useToastStore";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { SettingsRow, SettingsSection } from "@/components/settings/SettingsSection";

type Load = { kind: "loading" } | { kind: "error" } | { kind: "ready"; grants: OAuthGrantWire[] };

/**
 * Account → "Connected AI apps": the MCP address to paste into Claude,
 * ChatGPT, Cursor, ..., and every app the user has allowed in, with a
 * Disconnect that ends its access at once.
 */
export function ConnectedAiApps() {
  const t = useT();
  const locale = useAppStore((s) => s.locale);
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [mcpUrl, setMcpUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirm, setConfirm] = useState<OAuthGrantWire | null>(null);
  const [revoking, setRevoking] = useState<string | null>(null);

  const refresh = useCallback(() => {
    let active = true;
    api.listOAuthGrants().then(
      (grants) => { if (active) setLoad({ kind: "ready", grants }); },
      (e: unknown) => {
        if (!active) return;
        presentError(e, "account.aiApps.err.load");
        setLoad({ kind: "error" });
      },
    );
    return () => { active = false; };
  }, []);

  useEffect(() => refresh(), [refresh]);

  useEffect(() => {
    let active = true;
    api.mcpServerUrl().then(
      (url) => { if (active) setMcpUrl(url); },
      () => { /* the row just isn't shown */ },
    );
    return () => { active = false; };
  }, []);

  async function copyUrl() {
    if (!mcpUrl) return;
    try {
      await navigator.clipboard.writeText(mcpUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch (e) {
      presentError(e, "account.aiApps.err.copy");
    }
  }

  async function revoke(grant: OAuthGrantWire) {
    setConfirm(null);
    if (revoking) return;
    setRevoking(grant.id);
    try {
      await api.revokeOAuthGrant(grant.id);
      setLoad((prev) =>
        prev.kind === "ready" ? { kind: "ready", grants: prev.grants.filter((g) => g.id !== grant.id) } : prev,
      );
      toast.success(t("account.aiApps.revoked"));
    } catch (e) {
      presentError(e, "account.aiApps.err.revoke");
    } finally {
      setRevoking(null);
    }
  }

  const dateFmt = new Intl.DateTimeFormat(locale === "zh" ? "zh-CN" : "en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
  const fmt = (iso: string) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? iso : dateFmt.format(d);
  };

  return (
    <SettingsSection title={t("account.aiApps")}>
      {mcpUrl && (
        <SettingsRow label={t("account.aiApps.url")} helper={t("account.aiApps.url.desc")}>
          <div className="flex flex-wrap items-center justify-end gap-2.5">
            <code
              className="text-[12px] text-text-primary rounded-md"
              style={{ padding: "3px 8px", background: "var(--bg-deep)", border: "1px solid var(--border-faint)" }}
            >
              {mcpUrl}
            </code>
            <button type="button" className="btn btn-secondary" onClick={() => void copyUrl()}>
              {copied ? t("account.aiApps.copied") : t("account.aiApps.copy")}
            </button>
          </div>
        </SettingsRow>
      )}

      {load.kind === "loading" && (
        <SettingsRow label={t("account.aiApps.list")}>
          <span className="text-[12px] text-text-muted" role="status">{t("account.aiApps.loading")}</span>
        </SettingsRow>
      )}

      {load.kind === "error" && (
        <SettingsRow label={t("account.aiApps.list")}>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => { setLoad({ kind: "loading" }); refresh(); }}
          >
            {t("account.aiApps.retry")}
          </button>
        </SettingsRow>
      )}

      {load.kind === "ready" && load.grants.length === 0 && (
        <SettingsRow label={t("account.aiApps.list")} helper={t("account.aiApps.empty")}>
          <span className="text-[12px] text-text-muted">{t("account.aiApps.none")}</span>
        </SettingsRow>
      )}

      {load.kind === "ready" &&
        load.grants.map((grant) => {
          const name = grant.client.name?.trim() || grant.client.redirectHost;
          const accessLabel = grant.access === "write" ? t("account.aiApps.write") : t("account.aiApps.read");
          const used = grant.lastUsedAt
            ? t("account.aiApps.lastUsed").replace("{date}", fmt(grant.lastUsedAt))
            : t("account.aiApps.neverUsed");
          const helper = [
            grant.client.redirectHost,
            t("account.aiApps.since").replace("{date}", fmt(grant.createdAt)),
            used,
          ].join(" · ");
          return (
            <SettingsRow key={grant.id} label={name} helper={helper}>
              <div className="flex flex-wrap items-center justify-end gap-2.5">
                <span
                  className="inline-flex items-center rounded-full"
                  style={{
                    padding: "2px 8px",
                    fontSize: 10.5,
                    fontWeight: 600,
                    letterSpacing: "0.04em",
                    color: grant.access === "write" ? "var(--accent-primary)" : "var(--text-secondary)",
                    background: "var(--bg-deep)",
                    border: "1px solid var(--border-faint)",
                  }}
                >
                  {accessLabel}
                </span>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setConfirm(grant)}
                  disabled={revoking !== null}
                  aria-busy={revoking === grant.id}
                >
                  {revoking === grant.id ? t("account.aiApps.revoking") : t("account.aiApps.revoke")}
                </button>
              </div>
            </SettingsRow>
          );
        })}

      <ConfirmDialog
        open={confirm !== null}
        danger
        title={t("account.aiApps.revoke")}
        message={t("account.aiApps.revoke.confirm").replace(
          "{app}",
          confirm ? confirm.client.name?.trim() || confirm.client.redirectHost : "",
        )}
        confirmLabel={t("account.aiApps.revoke")}
        onConfirm={() => { if (confirm) void revoke(confirm); }}
        onCancel={() => setConfirm(null)}
      />
    </SettingsSection>
  );
}
