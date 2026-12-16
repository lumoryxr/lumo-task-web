import { useState, useEffect, type FormEvent } from "react";
import { useAppStore, type Accent } from "@/store/useAppStore";
import { api } from "@/api/client";
import { usePeopleStore } from "@/store/usePeopleStore";
import { MembersPanel } from "@/components/settings/MembersPanel";
import { SettingsSection as Panel, SettingsRow as Row } from "@/components/settings/SettingsSection";
import { useAIStore } from "@/store/useAIStore";
import { usePetStore } from "@/store/usePetStore";
import { useT } from "@/i18n/useT";
import { toast } from "@/store/useToastStore";
import { useAuthStore } from "@/store/useAuthStore";
import { reloadAllData } from "@/lib/reloadData";
import type { Locale } from "@/types/task";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Spinner } from "@/components/Spinner";
import { PET_SPECIES_LIST, PetSvg } from "@/components/PetSvg";
import { FeedbackPanel } from "@/components/FeedbackPanel";
import { VersionInfo } from "@/components/settings/VersionInfo";
import { getBuildInfo } from "@/lib/buildInfo";
import { DONATE_URL } from "@/config/app";
import { AdminAiUsageSection } from "@/components/AdminAiUsageSection";
import { AdminOpsSection } from "@/components/AdminOpsSection";
import { formatNumber } from "@/lib/numberFormat";
import { IconArrowRight } from "@/components/icons";
import type { SyncStatusResponse } from "@lumo/contracts";

const ACCENT_SWATCHES: Array<{ id: Accent; hex: string; labelKey: string }> = [
  { id: "green", hex: "#3DFFA0", labelKey: "accent.green" },
  { id: "cyan", hex: "#38D4D4", labelKey: "accent.cyan" },
  { id: "amber", hex: "#FFAA44", labelKey: "accent.amber" },
  { id: "graphite", hex: "#A0ADB0", labelKey: "accent.graphite" },
];

type TabId = "general" | "pet" | "members" | "ai" | "about" | "datasync";

export function SettingsPage() {
  const t = useT();
  const { accent, setAccent, locale, setLocale } = useAppStore();
  const { people, create: createPerson, update: updatePerson, remove: removePerson } = usePeopleStore();
  const { species, petName, setSpecies, setPetName, visible, toggleVisible, setPos } = usePetStore();

  const [activeTab, setActiveTab] = useState<TabId>("general");

  // Cloud sync is a desktop-only, local-first feature: the Electron build syncs
  // its local SQLite up to the cloud. The web build connects directly to its own
  // cloud DB (one deployment per customer), so "sync" doesn't apply there —
  // showing it only yields a NO_CLOUD_BASE error (#112). The Sync panel lives in
  // the "Data & Sync" tab and is gated to desktop below.
  const isElectron = typeof window !== "undefined" && !!window.electronAPI;

  const tabs: Array<{ id: TabId; label: string }> = [
    { id: "general",      label: t("settings.general") },
    { id: "pet",          label: t("settings.pet") },
    { id: "members",      label: t("settings.members") },
    { id: "ai",           label: t("ai.config.title") },
    { id: "about",        label: t("settings.about") },
    // Data & Sync is a desktop-only concern: the web build has no configurable
    // storage location and no cloud sync (sync is a per-deployment desktop
    // feature), so the whole tab is hidden on web rather than showing an empty
    // panel.
    ...(isElectron ? [{ id: "datasync" as TabId, label: t("settings.dataSync") }] : []),
  ];

  return (
    <div className="fade-in flex flex-col sm:flex-row h-full" style={{ minHeight: 0 }}>
      {/* ── Tab nav: a scrollable row on a phone, a left column from 640px ── */}
      <nav
        className="flex-shrink-0 flex flex-row sm:flex-col gap-1 sm:gap-0.5 px-3 py-2 sm:py-6 border-b sm:border-b-0 sm:border-r overflow-x-auto sm:overflow-x-visible sm:overflow-y-auto sm:w-[180px]"
        style={{
          borderColor: "var(--border-default)",
          background: "var(--bg-deep)",
        }}
      >
        {tabs.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className="flex-shrink-0 sm:w-full text-left px-3 py-2 rounded-lg text-[13px] whitespace-nowrap sm:truncate transition-colors"
              style={{
                background: active ? "var(--accent-fog)" : "transparent",
                color: active ? "var(--accent-primary)" : "var(--text-secondary)",
                fontWeight: active ? 600 : 400,
              }}
            >
              {tab.label}
            </button>
          );
        })}
      </nav>

      {/* ── Right content panel ──────────────────────────────────────── */}
      <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6 sm:py-8" style={{ minWidth: 0 }}>
        {/* Forms read best narrow; the Members grid gets room for more cards per row. */}
        <div style={{ maxWidth: activeTab === "members" ? 1040 : 640 }}>

          {activeTab === "general" && (
            <Panel title={t("settings.general")}>
              <Row label={t("settings.accent")}>
                <div className="flex gap-2">
                  {ACCENT_SWATCHES.map((sw) => (
                    <button
                      key={sw.id}
                      onClick={() => setAccent(sw.id)}
                      title={t(sw.labelKey)}
                      className="flex items-center justify-center rounded-full transition-transform"
                      style={{
                        width: 28,
                        height: 28,
                        background: sw.hex,
                        outline: accent === sw.id ? "2px solid var(--text-primary)" : "1px solid var(--border-default)",
                        outlineOffset: 2,
                        transform: accent === sw.id ? "scale(1.05)" : "scale(1)",
                      }}
                    />
                  ))}
                </div>
              </Row>
              <Row label={t("settings.language")}>
                <Segmented<Locale>
                  value={locale}
                  options={[
                    { value: "en", label: "English" },
                    { value: "zh", label: "中文" },
                  ]}
                  onChange={setLocale}
                />
              </Row>
            </Panel>
          )}

          {activeTab === "pet" && (
            <PetPanel
              species={species}
              petName={petName}
              visible={visible}
              onSpeciesChange={setSpecies}
              onNameChange={setPetName}
              onToggleVisible={toggleVisible}
              onResetPos={() => setPos({ x: window.innerWidth - 110, y: window.innerHeight - 180 })}
              t={t}
            />
          )}

          {activeTab === "members" && (
            <MembersPanel
              people={people}
              onCreate={createPerson}
              onUpdate={updatePerson}
              onRemove={removePerson}
            />
          )}

          {activeTab === "ai" && (
            <AIConfigPanel t={t} locale={locale} />
          )}

          {activeTab === "about" && (
            <div className="flex flex-col gap-8">
              <AboutPanel t={t} />
              <FeedbackPanel t={t} />
            </div>
          )}

          {isElectron && activeTab === "datasync" && (
            <div className="flex flex-col gap-8">
              <StoragePanel t={t} />
              <CloudEndpointPanel t={t} />
              <SyncPanel t={t} />
            </div>
          )}

        </div>
      </div>
    </div>
  );
}

/* ── Shared layout primitives ─────────────────────────────────────── */

/* ── About & Support ──────────────────────────────────────────────────
 * The one place for support: bug reports and feedback go to the project's
 * public issue tracker (account-free, monitored), and people who want to can
 * support Lumo's development. Plain external links, opened safely in a new tab. */
const GITHUB_ISSUES_URL = "https://github.com/lumoryxr/lumo-task-web/issues/new";

function AboutPanel({ t }: { t: (k: string) => string }) {
  return (
    <Panel title={t("settings.about")}>
      <VersionInfo info={getBuildInfo()} />
      <Row label={t("settings.about.reportBug")} helper={t("settings.about.reportBug.helper")}>
        <a
          href={GITHUB_ISSUES_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-block text-[12px] px-3 py-1.5 rounded-lg transition-colors whitespace-nowrap"
          style={{ background: "var(--accent-fog)", color: "var(--accent-primary)" }}
        >
          {t("settings.about.reportBug.action")}
        </a>
      </Row>
      {/* Lumo is free; this is a voluntary donation link, not a paid tier. */}
      <Row label={t("settings.about.donate")} helper={t("settings.about.donate.helper")}>
        <a
          href={DONATE_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 text-[12px] px-3 py-1.5 rounded-lg transition-colors whitespace-nowrap"
          style={{ background: "var(--accent-fog)", color: "var(--accent-primary)" }}
        >
          {t("settings.about.donate.action")}
          <IconArrowRight size={12} style={{ transform: "rotate(-45deg)" }} />
        </a>
      </Row>
    </Panel>
  );
}

/* ── Pet panel ────────────────────────────────────────────────────── */

function PetPanel({
  species,
  petName,
  visible,
  onSpeciesChange,
  onNameChange,
  onToggleVisible,
  onResetPos,
  t,
}: {
  species: import("@/components/PetSvg").PetSpecies;
  petName: string;
  visible: boolean;
  onSpeciesChange: (s: import("@/components/PetSvg").PetSpecies) => void;
  onNameChange: (name: string) => void;
  onToggleVisible: () => void;
  onResetPos: () => void;
  t: (k: string) => string;
}) {
  return (
    <div>
      <h2 className="text-[15px] font-semibold text-text-primary mb-5">{t("settings.pet")}</h2>
      <div className="surface-card overflow-hidden">
        {/* Visibility + reset */}
        <div className="px-5 py-3 flex items-center justify-between border-b border-border-faint">
          <div>
            <div className="text-[13px] font-medium text-text-primary">{t("settings.pet.show")}</div>
            <div className="text-[11px] text-text-faint mt-0.5">{t("settings.pet.show.helper")}</div>
          </div>
          <div className="flex items-center gap-3">
            <button
              onClick={onResetPos}
              className="text-[12px] px-3 py-1.5 rounded-lg transition-colors"
              style={{
                border: "1px solid var(--border-default)",
                background: "var(--bg-deep)",
                color: "var(--text-secondary)",
              }}
              onMouseEnter={(e) => { (e.currentTarget as HTMLElement).style.background = "var(--bg-subtle)"; }}
              onMouseLeave={(e) => { (e.currentTarget as HTMLElement).style.background = "var(--bg-deep)"; }}
            >
              {t("settings.pet.resetPos")}
            </button>
            <Toggle value={visible} onChange={onToggleVisible} ariaLabel={t("settings.pet.show")} />
          </div>
        </div>
        {/* Species selector */}
        <div className="px-5 py-4 border-b border-border-faint">
          <div className="text-[13px] font-medium text-text-primary mb-3">{t("settings.pet.species")}</div>
          <div className="flex gap-3 flex-wrap">
            {PET_SPECIES_LIST.map((s) => (
              <button
                key={s.value}
                onClick={() => onSpeciesChange(s.value)}
                className="flex flex-col items-center gap-1.5 rounded-xl p-3 transition-all"
                style={{
                  border: species === s.value ? "2px solid var(--accent-primary)" : "1px solid var(--border-default)",
                  background: species === s.value ? "var(--accent-fog)" : "var(--bg-deep)",
                  minWidth: 72,
                }}
              >
                <PetSvg species={s.value} mood={species === s.value ? "happy" : "idle"} size={44} />
                <span className="text-[11px] text-text-secondary">
                  {t(`settings.pet.species.${s.value}`)}
                </span>
              </button>
            ))}
          </div>
        </div>
        {/* Pet name */}
        <div className="px-5 py-4">
          <label className="text-[13px] font-medium text-text-primary block mb-1.5">
            {t("settings.pet.name")}
          </label>
          <input
            type="text"
            value={petName}
            onChange={(e) => onNameChange(e.target.value.slice(0, 20))}
            placeholder={t("settings.pet.name.placeholder")}
            className="field w-full text-[13px] text-text-primary bg-transparent rounded-lg px-3 py-2"
            style={{
              border: "1px solid var(--border-default)",
              background: "var(--bg-deep)",
              maxWidth: 240,
            }}
          />
          <p className="text-[11px] text-text-faint mt-1">
            {t("settings.pet.name.helper")}
          </p>
        </div>
      </div>
    </div>
  );
}

/* ── AI Config panel ──────────────────────────────────────────────── */

const PROVIDER_LABELS: Record<string, string> = {
  openai: "OpenAI",
  deepseek: "DeepSeek",
  claude: "Claude",
  custom: "Custom",
};
const PROVIDER_DEFAULTS: Record<string, { model: string; baseUrl: string }> = {
  openai:   { model: "gpt-4o-mini",               baseUrl: "https://api.openai.com/v1" },
  deepseek: { model: "deepseek-chat",             baseUrl: "https://api.deepseek.com" },
  claude:   { model: "claude-3-5-haiku-20241022", baseUrl: "" },
  custom:   { model: "",                          baseUrl: "" },
};

const INTL_TAG: Record<string, string> = { zh: "zh-CN", en: "en-US" };

function quotaDate(iso: string, locale: string): string {
  // resets_at is the first instant of next month in UTC; show that calendar day.
  const d = new Date(iso);
  return new Intl.DateTimeFormat(INTL_TAG[locale] ?? "en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(d);
}

/** The public Lumo AI's quota for this month: bar, numbers and what to do next. */
function LumoQuotaInfo({ t, locale }: { t: (k: string) => string; locale: string }) {
  const { quota } = useAIStore();
  const isDesktop = typeof window !== "undefined" && !!window.electronAPI?.isElectron;

  if (!quota || !quota.system_available) {
    return (
      <div className="text-[12px] text-text-muted">
        {isDesktop ? t("ai.quota.unavailable.desktop") : t("ai.quota.unavailable")}
      </div>
    );
  }

  const fmt = (n: number) => formatNumber(n, locale, 0);
  const resets = quotaDate(quota.resets_at, locale);
  const exhausted = quota.exhausted;

  if (quota.limit == null) {
    return (
      <div className="text-[12px] text-text-muted">
        {t("ai.quota.unlimited").replace("{used}", fmt(quota.used))}
      </div>
    );
  }

  const pct = quota.limit > 0 ? Math.min(100, (quota.used / quota.limit) * 100) : 100;
  const urgent = exhausted != null;
  return (
    <div>
      <div className="flex items-center justify-between mb-1.5">
        <span className="text-[12px] font-medium text-text-primary">{t("ai.quota.title")}</span>
        <span className="text-[11px] tabular-nums" style={{ color: urgent ? "var(--status-urgent)" : "var(--text-muted)" }}>
          {t("ai.quota.usage").replace("{used}", fmt(quota.used)).replace("{limit}", fmt(quota.limit))}
        </span>
      </div>
      <div
        className="h-1.5 rounded-full overflow-hidden"
        style={{ background: "var(--bg-subtle)" }}
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={quota.limit}
        aria-valuenow={Math.min(quota.used, quota.limit)}
        aria-label={t("ai.quota.title")}
      >
        <div
          className="h-full rounded-full transition-all"
          style={{ width: `${pct}%`, background: urgent ? "var(--status-urgent)" : "var(--accent-primary)" }}
        />
      </div>
      <div className="mt-1.5 text-[11px] text-text-muted">
        {quota.limit === 0 && !quota.verified
          ? t("ai.quota.bindFirst")
          : exhausted === "user"
          ? t("ai.quota.exhausted.user").replace("{date}", resets)
          : exhausted === "global"
            ? t("ai.quota.exhausted.global").replace("{date}", resets)
          : exhausted === "user_day"
            ? t("ai.quota.exhausted.userDay")
          : exhausted === "global_day"
            ? t("ai.quota.exhausted.globalDay")
            : `${t("ai.quota.hint")} ${t("ai.quota.resets").replace("{date}", resets)}`}
      </div>
      {!quota.verified && quota.limit !== 0 && (
        <div className="mt-1 text-[11px] text-text-muted">{t("ai.quota.unverified")}</div>
      )}
    </div>
  );
}

type AIView = "lumo" | "openai" | "deepseek" | "claude" | "custom";

export function AIConfigPanel({ t, locale }: { t: (k: string) => string; locale: string }) {
  const { activeProvider, providerConfigs, saveConfig, selectLumo, deleteKey, quota } = useAIStore();

  const [viewProvider, setViewProvider] = useState<AIView>(activeProvider);
  const [apiKey, setApiKey] = useState("");
  const [model, setModel]   = useState(activeProvider === "lumo" ? "" : providerConfigs[activeProvider]?.model ?? "");
  const [baseUrl, setBaseUrl] = useState(activeProvider === "lumo" ? "" : providerConfigs[activeProvider]?.baseUrl ?? "");
  const [showKey, setShowKey] = useState(false);
  const [testStatus, setTestStatus] = useState<"idle" | "ok" | "fail" | "loading">("idle");
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const isLumo = viewProvider === "lumo";
  const currentCfg = isLumo ? undefined : providerConfigs[viewProvider];
  const hasKey = currentCfg?.hasKey || apiKey.trim().length > 0;
  const isClaude = viewProvider === "claude";
  const lumoAvailable = quota?.system_available ?? false;

  function switchProvider(p: AIView) {
    setViewProvider(p);
    setApiKey("");
    setShowKey(false);
    setTestStatus("idle");
    if (p === "lumo") return;
    setModel(providerConfigs[p]?.model ?? PROVIDER_DEFAULTS[p]?.model ?? "");
    setBaseUrl(providerConfigs[p]?.baseUrl ?? PROVIDER_DEFAULTS[p]?.baseUrl ?? "");
  }

  async function handleSave() {
    if (saving) return;
    setSaving(true);
    try {
      if (viewProvider === "lumo") {
        await selectLumo();
      } else {
        await saveConfig({
          provider: viewProvider,
          ...(apiKey.trim() ? { newKey: apiKey.trim() } : {}),
          model: model.trim() || null,
          baseUrl: baseUrl.trim() || null,
          setActive: true,
        });
      }
      setApiKey("");
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch {
      // toast already fired inside the store
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteKey() {
    if (viewProvider === "lumo") return;
    setConfirmDelete(false);
    try {
      await deleteKey(viewProvider);
      setApiKey("");
      toast.success(t("settings.ai.key.deleted"));
    } catch {
      // toast already fired inside deleteKey
    }
  }

  async function handleTest() {
    setTestStatus("loading");
    try {
      const store = useAIStore.getState();
      let ok: boolean;
      if (viewProvider === "lumo") {
        await store.selectLumo();
        const res = await api.petChat({ messages: [{ role: "user", content: "ping" }], context: { locale, userName: "Test" } });
        ok = !res.fallback;
        void store.refreshQuota();
      } else {
        ok = await store.testConnection({
          provider: viewProvider,
          key: apiKey.trim() || undefined,
          model: model.trim() || null,
          baseUrl: baseUrl.trim() || null,
          locale,
          userName: "Test",
        });
      }
      if (ok) {
        setTestStatus("ok");
      } else {
        setTestStatus("fail");
        toast.error(t("error.ai.test"), t("ai.config.test.fail"));
      }
    } catch (e) {
      setTestStatus("fail");
      toast.error(t("error.ai.test"), e instanceof Error ? e.message : String(e));
    }
  }

  const placeholderModel = isLumo ? "" : PROVIDER_DEFAULTS[viewProvider]?.model ?? "";
  const placeholderUrl   = isLumo ? "" : PROVIDER_DEFAULTS[viewProvider]?.baseUrl ?? "";
  const viewIsActive = activeProvider === viewProvider;

  return (
    <div>
      <h2 className="text-[15px] font-semibold text-text-primary mb-5">{t("ai.config.title")}</h2>
      <div className="surface-card overflow-hidden">

        <div className="settings-row items-center px-5 py-4">
          <div className="text-[13px] font-medium text-text-primary">{t("ai.config.provider")}</div>
          <div className="flex gap-1.5 flex-wrap">
            {(["lumo", "openai", "deepseek", "claude", "custom"] as const).map((p) => {
              const active = viewProvider === p;
              const inUse = activeProvider === p;
              const label = p === "lumo" ? t("ai.provider.lumo") : PROVIDER_LABELS[p];
              return (
                <button
                  key={p}
                  onClick={() => switchProvider(p)}
                  aria-pressed={active}
                  className="relative flex items-center gap-1.5 px-3 h-[28px] text-[12px] rounded-md border transition-colors"
                  style={{
                    background: active ? "var(--accent-fog)" : "var(--bg-surface)",
                    borderColor: active ? "var(--accent-edge)" : "var(--border-default)",
                    color: active ? "var(--accent-primary)" : "var(--text-secondary)",
                    fontWeight: active ? 600 : 400,
                  }}
                >
                  {inUse && (
                    <span
                      className="inline-block w-1.5 h-1.5 rounded-full flex-shrink-0"
                      style={{ background: "var(--accent-primary)" }}
                      aria-label={t("ai.quota.inUse")}
                    />
                  )}
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        {isLumo ? (
          <div className="px-5 py-4 border-t border-border-faint">
            <LumoQuotaInfo t={t} locale={locale} />
          </div>
        ) : (
          <>
            {viewIsActive && quota?.source === "own" && (
              <div className="px-5 py-3 border-t border-border-faint text-[11px] text-text-muted">
                {t("ai.quota.ownUsed").replace("{used}", formatNumber(quota.own_used, locale, 0))}
              </div>
            )}

            <div className="settings-row items-center px-5 py-4 border-t border-border-faint">
              <div className="text-[13px] font-medium text-text-primary">{t("ai.config.apiKey")}</div>
              <div className="flex items-center gap-2">
                <input
                  type={showKey ? "text" : "password"}
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder={currentCfg?.hasKey
                    ? t("settings.ai.key.replacePlaceholder")
                    : (isClaude ? "sk-ant-..." : "sk-...")}
                  className="input flex-1"
                  style={{ height: 34, fontSize: 13 }}
                />
                {apiKey && (
                  <button
                    onClick={() => setShowKey(!showKey)}
                    className="text-[11px] text-text-muted hover:text-text-primary transition-colors px-1.5"
                  >
                    {showKey ? t("settings.ai.key.hide") : t("settings.ai.key.show")}
                  </button>
                )}
                {currentCfg?.hasKey && !apiKey && (
                  <button
                    onClick={() => setConfirmDelete(true)}
                    className="text-[11px] text-text-muted hover:text-text-primary transition-colors px-1.5"
                  >
                    {t("settings.ai.key.delete")}
                  </button>
                )}
              </div>
            </div>

            <div className="settings-row items-center px-5 py-4 border-t border-border-faint">
              <div className="text-[13px] font-medium text-text-primary">{t("ai.config.model")}</div>
              <input
                type="text"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder={placeholderModel}
                className="input"
                style={{ height: 34, fontSize: 13 }}
              />
            </div>

            {!isClaude && (
              <div className="settings-row items-center px-5 py-4 border-t border-border-faint">
                <div>
                  <div className="text-[13px] font-medium text-text-primary">{t("ai.config.baseUrl")}</div>
                  <div className="text-[11px] text-text-muted mt-0.5">{t("settings.ai.baseUrl.helper")}</div>
                </div>
                <input
                  type="text"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder={placeholderUrl || "https://..."}
                  className="input"
                  style={{ height: 34, fontSize: 13 }}
                />
              </div>
            )}
          </>
        )}

        <div className="flex items-center gap-3 px-5 py-4 border-t border-border-faint">
          <button
            onClick={handleTest}
            disabled={(isLumo ? !lumoAvailable : !hasKey) || testStatus === "loading"}
            aria-busy={testStatus === "loading"}
            className="btn btn-secondary inline-flex items-center gap-1.5"
            style={{ height: 32, fontSize: 12 }}
          >
            {testStatus === "loading" ? (
              <>
                <Spinner size={13} />
                {t("settings.ai.testing")}
              </>
            ) : (
              t("ai.config.test")
            )}
          </button>
          {testStatus === "ok" && (
            <span className="text-[12px] font-medium" style={{ color: "var(--accent-primary)" }}>
              ✓ {t("ai.config.test.ok")}
            </span>
          )}
          {testStatus === "fail" && (
            <span className="text-[12px] font-medium" style={{ color: "var(--status-urgent)" }}>
              ✗ {t("ai.config.test.fail")}
            </span>
          )}
          <div style={{ flex: 1 }} />
          <button
            onClick={handleSave}
            disabled={saving || (isLumo && (!lumoAvailable || viewIsActive))}
            className="btn btn-primary"
            style={{ height: 32, fontSize: 12 }}
          >
            {saved
              ? t("ai.config.saved")
              : isLumo
                ? (viewIsActive ? t("ai.quota.inUse") : t("ai.quota.use"))
                : t("ai.config.save")}
          </button>
        </div>

      </div>

      <ConfirmDialog
        open={confirmDelete}
        title={t("settings.ai.key.delete.title")}
        message={t("settings.ai.key.delete.body")}
        confirmLabel={t("settings.ai.key.delete")}
        danger
        onConfirm={handleDeleteKey}
        onCancel={() => setConfirmDelete(false)}
      />

      {quota?.is_admin && (
        <>
          <AdminAiUsageSection t={t} locale={locale} />
          <AdminOpsSection t={t} locale={locale} />
        </>
      )}
    </div>
  );
}

/* ── Storage panel ────────────────────────────────────────────────── */

function fmtBytes(bytes: number): string {
  if (bytes === 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// Rendered only inside the desktop-only Data & Sync tab, so this panel always
// runs in Electron (configurable DB path + reveal/move controls).
function StoragePanel({ t }: { t: (k: string) => string }) {
  const isMac = typeof navigator !== "undefined" && /mac/i.test(navigator.platform);
  const [info, setInfo] = useState<{ dbPath: string; dbSize: number } | null>(null);
  const [moving, setMoving] = useState(false);
  const [copied, setCopied] = useState(false);
  const [pendingDir, setPendingDir] = useState<string | null>(null);

  useEffect(() => {
    api.storageInfo()
      .then((d) => setInfo({ dbPath: d.dbPath, dbSize: d.dbSize }))
      .catch(() => setInfo(null));
  }, []);

  async function handleCopyPath() {
    if (!info) return;
    try {
      await navigator.clipboard.writeText(info.dbPath);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {}
  }

  async function handleChangeLocation() {
    if (!window.electronAPI) return;
    const newDir = await window.electronAPI.chooseDbFolder();
    if (!newDir) return;
    setPendingDir(newDir); // confirm via ConfirmDialog before moving
  }

  async function confirmMove() {
    const newDir = pendingDir;
    setPendingDir(null);
    if (!newDir || !window.electronAPI) return;
    setMoving(true);
    try {
      const result = await window.electronAPI.moveDbTo(newDir);
      if (!result.ok) {
        toast.error(t("settings.storage.move.error"), result.error ?? t("error.unknown"));
      }
    } finally {
      setMoving(false);
    }
  }

  const revealLabel = isMac ? t("settings.storage.reveal") : t("settings.storage.reveal.win");

  return (
    <div>
      <h2 className="text-[15px] font-semibold text-text-primary mb-5">{t("settings.storage")}</h2>
      <div className="surface-card overflow-hidden">
        <div className="settings-row items-start px-5 py-4 border-b border-border-faint">
          <div>
            <div className="text-[13px] font-medium text-text-primary leading-snug">
              {t("settings.storage.dbPath")}
            </div>
            <div className="text-[11.5px] text-text-muted mt-1 leading-relaxed max-w-[200px]">
              {t("settings.storage.dbPath.helper")}
            </div>
          </div>
          <div className="flex flex-col gap-2 min-w-0">
            {info ? (
              <div className="flex items-center gap-2 min-w-0">
                <code
                  className="flex-1 text-[11px] leading-relaxed truncate select-all"
                  style={{
                    color: "var(--text-secondary)",
                    background: "var(--bg-deep)",
                    border: "1px solid var(--border-faint)",
                    borderRadius: 6,
                    padding: "4px 8px",
                    fontFamily: "monospace",
                    minWidth: 0,
                  }}
                  title={info.dbPath}
                >
                  {info.dbPath}
                </code>
                <button
                  onClick={handleCopyPath}
                  className="flex-shrink-0 text-[11px] px-2.5 py-1.5 rounded-md transition-colors"
                  style={{
                    border: "1px solid var(--border-default)",
                    background: "var(--bg-deep)",
                    color: copied ? "var(--accent-primary)" : "var(--text-muted)",
                    whiteSpace: "nowrap",
                  }}
                >
                  {copied ? t("settings.storage.copied") : t("settings.storage.copy")}
                </button>
              </div>
            ) : (
              <span className="text-[12px] text-text-muted">{t("settings.storage.loading")}</span>
            )}
            {info && (
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-text-faint">{t("settings.storage.dbSize")}:</span>
                <span className="text-[11px] text-text-secondary tabular-nums">{fmtBytes(info.dbSize)}</span>
              </div>
            )}
            <div className="flex items-center gap-2 mt-1">
              <button
                onClick={handleChangeLocation}
                disabled={moving}
                className="btn btn-secondary"
                style={{ height: 30, fontSize: 12, opacity: moving ? 0.6 : 1 }}
              >
                {moving ? t("settings.storage.moving") : t("settings.storage.change")}
              </button>
              <button
                onClick={() => window.electronAPI?.showDbInFolder()}
                className="btn btn-secondary"
                style={{ height: 30, fontSize: 12 }}
              >
                {revealLabel}
              </button>
            </div>
          </div>
        </div>
        <div className="px-5 py-3 flex items-center gap-2">
          <span className="inline-block w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ background: "var(--accent-primary)" }} />
          <span className="text-[11.5px] text-text-muted">
            {t("settings.storage.localNote")}
          </span>
        </div>
      </div>

      <ConfirmDialog
        open={pendingDir !== null}
        title={t("settings.storage.confirm.title")}
        message={t("settings.storage.confirm")}
        detail={pendingDir ?? undefined}
        onConfirm={() => void confirmMove()}
        onCancel={() => setPendingDir(null)}
      />
    </div>
  );
}

/* ── Sync panel ───────────────────────────────────────────────────── */

/**
 * Cloud-sync settings — Obsidian-like flow over the in-backend sync client.
 *
 * The panel talks to the LOCAL backend's sync endpoints (`/sync/status|enable|
 * disable|now`), which are identical in web and electron — both processes run a
 * backend that owns the cloud connection. No Turso URL/token, no relaunch.
 *
 *  - enabled === false → "Enable cloud sync" button → reveals an email/password
 *    cloud sign-in form → `api.syncEnable`.
 *  - enabled === true  → enabled state + last-synced + last-error + "Sync now"
 *    (`api.syncNow`) + "Disable" (`api.syncDisable`).
 */
// Desktop-only. Governs WHICH cloud server the sync loop signs into — the
// official server by default, or a self-hoster's own. The value is persisted
// and applied by the Electron main process (it relaunches on save); this panel
// is just the editor.
function CloudEndpointPanel({ t }: { t: (k: string) => string }) {
  const [info, setInfo] = useState<{ endpoint: string; isCustom: boolean; defaultEndpoint: string } | null>(null);
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    // Optional-chain the METHOD too: a preload from an older build (or a test
    // stub) may expose electronAPI without this endpoint yet.
    window.electronAPI?.getCloudEndpoint?.()
      ?.then((d) => setInfo(d))
      .catch(() => setInfo(null));
  }, []);

  function startEdit() {
    setValue(info?.isCustom ? info.endpoint : "");
    setError(null);
    setEditing(true);
  }

  async function save(endpoint: string) {
    if (!window.electronAPI || saving) return;
    setSaving(true);
    setError(null);
    try {
      // On success the main process relaunches the app, so this never resolves.
      const result = await window.electronAPI.setCloudEndpoint(endpoint);
      if (!result.ok) {
        setError(result.error === "INVALID_ENDPOINT" ? t("settings.cloud.error.invalid") : t("settings.cloud.error.save"));
      }
    } catch {
      setError(t("settings.cloud.error.save"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <h2 className="text-[15px] font-semibold text-text-primary mb-5">{t("settings.cloud")}</h2>
      <div className="surface-card overflow-hidden">
        <div className="settings-row items-start px-5 py-4">
          <div>
            <div className="text-[13px] font-medium text-text-primary leading-snug">
              {t("settings.cloud.endpoint")}
            </div>
            <div className="text-[11.5px] text-text-muted mt-1 leading-relaxed max-w-[200px]">
              {t("settings.cloud.endpoint.helper")}
            </div>
          </div>
          <div className="flex flex-col gap-2 min-w-0" style={{ maxWidth: 360 }}>
            {!info ? (
              <span className="text-[12px] text-text-muted">{t("settings.storage.loading")}</span>
            ) : !editing ? (
              <>
                <div className="flex items-center gap-2 min-w-0">
                  <code
                    className="flex-1 text-[11px] leading-relaxed truncate select-all"
                    style={{
                      color: "var(--text-secondary)",
                      background: "var(--bg-deep)",
                      border: "1px solid var(--border-faint)",
                      borderRadius: 6,
                      padding: "4px 8px",
                      fontFamily: "monospace",
                      minWidth: 0,
                    }}
                    title={info.endpoint}
                  >
                    {info.endpoint}
                  </code>
                  <span
                    className="flex-shrink-0 text-[10.5px] px-2 py-1 rounded-md"
                    style={{
                      border: "1px solid var(--border-faint)",
                      color: info.isCustom ? "var(--accent-primary)" : "var(--text-faint)",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {info.isCustom ? t("settings.cloud.custom") : t("settings.cloud.default")}
                  </span>
                </div>
                <button onClick={startEdit} className="btn btn-secondary self-start" style={{ height: 30, fontSize: 12 }}>
                  {t("settings.storage.change")}
                </button>
              </>
            ) : (
              <form
                onSubmit={(e) => { e.preventDefault(); void save(value.trim()); }}
                className="flex flex-col gap-2"
              >
                <input
                  type="url"
                  inputMode="url"
                  autoComplete="off"
                  spellCheck={false}
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                  placeholder={t("settings.cloud.placeholder")}
                  className="field w-full text-[12px] rounded-lg px-3 py-2"
                  style={{ background: "var(--bg-deep)", border: "1px solid var(--border-default)", color: "var(--text-primary)", fontFamily: "monospace" }}
                />
                {error && (
                  <div className="text-[11.5px] leading-relaxed" style={{ color: "var(--danger, #ff6b6b)" }}>{error}</div>
                )}
                <div className="text-[11px] text-text-faint leading-relaxed">{t("settings.cloud.restartNote")}</div>
                <div className="flex items-center gap-2 flex-wrap">
                  <button type="submit" disabled={saving} className="btn btn-primary" style={{ height: 30, fontSize: 12, opacity: saving ? 0.6 : 1 }}>
                    {saving ? t("settings.cloud.saving") : t("settings.cloud.save")}
                  </button>
                  {info.isCustom && (
                    <button type="button" onClick={() => void save("")} disabled={saving} className="btn btn-secondary" style={{ height: 30, fontSize: 12 }}>
                      {t("settings.cloud.reset")}
                    </button>
                  )}
                  <button type="button" onClick={() => { setEditing(false); setError(null); }} disabled={saving} className="btn btn-secondary" style={{ height: 30, fontSize: 12 }}>
                    {t("settings.sync.cancel")}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function SyncPanel({ t }: { t: (k: string) => string }) {
  const userId = useAuthStore((s) => s.user.id);
  const [status, setStatus] = useState<SyncStatusResponse | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  const [connecting, setConnecting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [disabling, setDisabling] = useState(false);

  async function refresh() {
    try {
      setStatus(await api.syncStatus());
    } catch {
      /* leave previous status; transient backend hiccup */
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  /** Map a backend sync error to a concise, localised message. The api client
   *  attaches the backend error `code` and HTTP `status` to the thrown error. */
  function explainEnableError(err: unknown): string {
    const code = (err as { code?: string })?.code;
    const status = (err as { status?: number })?.status;
    if (code === "CLOUD_AUTH_FAILED" || status === 401) return t("settings.sync.error.signin");
    if (code === "NO_CLOUD_BASE") return t("settings.sync.error.notConfigured");
    if (code === "CLOUD_UNREACHABLE" || status === 502) return t("settings.sync.error.unreachable");
    return t("settings.sync.error.enable");
  }

  async function handleEnable(e: FormEvent) {
    e.preventDefault();
    if (connecting) return;
    setConnecting(true);
    setFormError(null);
    try {
      const next = await api.syncEnable(email.trim(), password);
      setStatus(next);
      setShowForm(false);
      setEmail("");
      setPassword("");
      // Enable runs a first full reconcile; any cloud rows it pulled are now in
      // the local DB. Re-hydrate the stores so they show without an app restart.
      try {
        await reloadAllData(userId);
      } catch {
        /* best-effort UI refresh; the data is safely in the local DB regardless */
      }
    } catch (err) {
      setFormError(explainEnableError(err));
    } finally {
      setConnecting(false);
    }
  }

  async function handleSyncNow() {
    if (syncing) return;
    setSyncing(true);
    try {
      const res = await api.syncNow();
      // Only re-hydrate when the cycle actually pulled cloud rows — otherwise the
      // stores are already current and a refetch would be wasted work / flicker.
      if (res.pulled > 0) {
        try {
          await reloadAllData(userId);
        } catch {
          /* best-effort UI refresh; pulled rows are safely in the local DB */
        }
      }
      await refresh();
    } catch {
      toast.error(t("settings.sync.error.trigger"), "");
      await refresh();
    } finally {
      setSyncing(false);
    }
  }

  async function handleDisable() {
    if (disabling) return;
    setDisabling(true);
    try {
      setStatus(await api.syncDisable());
    } catch {
      toast.error(t("settings.sync.error.disable"), "");
    } finally {
      setDisabling(false);
    }
  }

  function fmtRelative(iso: string | null) {
    if (!iso) return t("settings.sync.never");
    const diff = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
    if (diff < 60) return t("settings.sync.relative.justNow");
    if (diff < 3600) return t("settings.sync.relative.minAgo").replace("{n}", String(Math.floor(diff / 60)));
    return t("settings.sync.relative.hrAgo").replace("{n}", String(Math.floor(diff / 3600)));
  }

  const enabled = status?.enabled ?? false;
  const badgeLabel = enabled ? t("settings.sync.onBadge") : t("settings.sync.offBadge");
  const badgeColor = enabled ? "var(--accent-primary)" : "var(--text-faint)";

  return (
    <div>
      <h2 className="text-[15px] font-semibold text-text-primary mb-5">{t("settings.sync")}</h2>
      <div className="surface-card overflow-hidden">

        <div className="px-5 py-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="inline-block w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ background: badgeColor }} />
            <span className="text-[12px]" style={{ color: badgeColor }}>{badgeLabel}</span>
          </div>
          {enabled && (
            <span className="text-[11px] text-text-faint">
              {t("settings.sync.lastSync")}: {fmtRelative(status?.lastSyncedAt ?? null)}
            </span>
          )}
        </div>

        {enabled ? (
          // ── Enabled: synced state + sync-now / disable controls ──────────────
          <>
            <div className="px-5 py-4 border-t border-border-faint">
              <div className="text-[13px] font-medium text-text-primary">{t("settings.sync.title")}</div>
              <div className="text-[11.5px] text-text-muted mt-1 leading-relaxed">{t("settings.sync.enable.helper")}</div>
              {status?.lastError && (
                <div className="text-[11.5px] mt-2 leading-relaxed" style={{ color: "var(--danger, #ff6b6b)" }}>
                  {status.lastError}
                </div>
              )}
            </div>
            <div className="px-5 py-3 border-t border-border-faint flex items-center gap-2">
              <button onClick={handleSyncNow} disabled={syncing} className="btn btn-primary" style={{ height: 30, fontSize: 12, opacity: syncing ? 0.6 : 1 }}>
                {syncing ? t("settings.sync.syncing") : t("settings.sync.syncNow")}
              </button>
              <button onClick={handleDisable} disabled={disabling} className="btn btn-secondary" style={{ height: 30, fontSize: 12, opacity: disabling ? 0.6 : 1 }}>
                {disabling ? t("settings.sync.disabling") : t("settings.sync.disable")}
              </button>
            </div>
          </>
        ) : (
          // ── Disabled: one-click enable → cloud account sign-in form ──────────
          <div className="px-5 py-4 border-t border-border-faint">
            <div className="text-[13px] font-medium text-text-primary leading-snug">{t("settings.sync.enable")}</div>
            <div className="text-[11.5px] text-text-muted mt-1 leading-relaxed">{t("settings.sync.enable.helper")}</div>

            {!showForm ? (
              <button onClick={() => { setShowForm(true); setFormError(null); }} className="btn btn-primary mt-3" style={{ height: 30, fontSize: 12 }}>
                {t("settings.sync.enable.cta")}
              </button>
            ) : (
              <form onSubmit={handleEnable} className="mt-3 flex flex-col gap-3" style={{ maxWidth: 360 }}>
                <label className="flex flex-col gap-1">
                  <span className="text-[12px] text-text-secondary">{t("settings.sync.email")}</span>
                  <input
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={t("settings.sync.email.placeholder")}
                    required
                    className="field w-full text-[12px] rounded-lg px-3 py-2"
                    style={{ background: "var(--bg-deep)", border: "1px solid var(--border-default)", color: "var(--text-primary)" }}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[12px] text-text-secondary">{t("settings.sync.password")}</span>
                  <input
                    type="password"
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={t("settings.sync.password.placeholder")}
                    required
                    className="field w-full text-[12px] rounded-lg px-3 py-2"
                    style={{ background: "var(--bg-deep)", border: "1px solid var(--border-default)", color: "var(--text-primary)" }}
                  />
                </label>
                {formError && (
                  <div className="text-[11.5px] leading-relaxed" style={{ color: "var(--danger, #ff6b6b)" }}>{formError}</div>
                )}
                <div className="flex items-center gap-2">
                  <button type="submit" disabled={connecting || !email.trim() || !password} className="btn btn-primary" style={{ height: 30, fontSize: 12, opacity: connecting || !email.trim() || !password ? 0.6 : 1 }}>
                    {connecting ? t("settings.sync.connecting") : t("settings.sync.connect")}
                  </button>
                  <button type="button" onClick={() => { setShowForm(false); setFormError(null); }} disabled={connecting} className="btn btn-secondary" style={{ height: 30, fontSize: 12 }}>
                    {t("settings.sync.cancel")}
                  </button>
                </div>
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/* ── Shared primitives ────────────────────────────────────────────── */

function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (v: T) => void;
}) {
  return (
    <div
      className="inline-flex p-[3px] gap-0.5 rounded-lg border bg-deep"
      style={{ borderColor: "var(--border-default)" }}
    >
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            onClick={() => onChange(o.value)}
            className="px-4 h-[30px] text-xs font-medium rounded-[5px] transition-colors whitespace-nowrap"
            style={{
              background: on ? "var(--bg-elevated)" : "transparent",
              color: on ? "var(--text-primary)" : "var(--text-secondary)",
              boxShadow: on ? "inset 0 0 0 1px var(--border-default), 0 1px 2px rgba(0,0,0,0.4)" : "none",
            }}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

function Toggle({ value, onChange, disabled, ariaLabel }: { value: boolean; onChange: (v: boolean) => void; disabled?: boolean; ariaLabel: string }) {
  return (
    <button
      onClick={() => { if (!disabled) onChange(!value); }}
      disabled={disabled}
      role="switch"
      aria-checked={value}
      aria-label={ariaLabel}
      className="relative rounded-full transition-colors"
      style={{
        width: 36,
        height: 20,
        background: value ? "var(--accent-primary)" : "var(--border-default)",
        opacity: disabled ? 0.5 : 1,
        cursor: disabled ? "not-allowed" : "pointer",
      }}
    >
      <span
        className="absolute top-0.5 rounded-full bg-text-primary transition-all"
        style={{
          width: 16,
          height: 16,
          left: value ? 18 : 2,
          background: value ? "var(--text-inverse)" : "var(--text-primary)",
        }}
      />
    </button>
  );
}
