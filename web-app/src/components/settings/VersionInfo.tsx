import { useEffect, useRef, useState } from "react";
import { IconArrowRight, IconCheck, IconCopy } from "@/components/icons";
import { useT } from "@/i18n/useT";
import { useAppStore } from "@/store/useAppStore";
import { commitUrl, releaseUrl, versionLabel, versionSummary, type BuildInfo } from "@/lib/buildInfo";
import { SettingsRow as Row } from "@/components/settings/SettingsSection";

const external = { target: "_blank", rel: "noopener noreferrer" } as const;
const linkClass =
  "inline-flex items-center gap-1 text-[12px] font-medium text-text-secondary hover:text-text-primary transition-colors";

/**
 * Settings → About: which build is running — the release version (the GitHub
 * tag, e.g. v3.1.5) with its release notes, the commit it was built from
 * (linked on GitHub), when it was built, and a one-click copy of all three for
 * bug reports.
 */
export function VersionInfo({ info }: { info: BuildInfo }) {
  const t = useT();
  const locale = useAppStore((s) => s.locale);
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
  }, []);

  const builtAt = info.buildTime
    ? new Date(info.buildTime).toLocaleString(locale === "zh" ? "zh-CN" : "en-US", {
        year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
      })
    : t("settings.version.unknown");
  // The release this build came after, when it is not that release itself.
  const afterRelease = !info.release && info.commitsSinceRelease > 0 ? info.version : null;

  async function copy() {
    try {
      await navigator.clipboard.writeText(versionSummary(info, t));
      setCopied(true);
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked (e.g. insecure context): nothing to do.
    }
  }

  return (
    <>
      <Row
        label={t("settings.version")}
        helper={afterRelease
          ? t("settings.version.since").replace("{n}", String(info.commitsSinceRelease)).replace("{v}", afterRelease)
          : t("settings.version.helper")}
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <span
            data-testid="app-version"
            className="inline-flex items-center rounded-full px-2.5 h-6 text-[12.5px] font-semibold tabular-nums"
            style={{ color: "var(--accent-primary)", background: "var(--accent-fog)", boxShadow: "inset 0 0 0 1px var(--accent-edge)" }}
          >
            {versionLabel(info, t)}
          </span>
          {info.version && info.release && (
            <a href={releaseUrl(info.version)} {...external} className={linkClass}>
              {t("settings.version.notes")}
              <IconArrowRight size={11} style={{ transform: "rotate(-45deg)" }} />
            </a>
          )}
          <button
            type="button"
            onClick={copy}
            aria-label={t("settings.version.copy")}
            title={t("settings.version.copy")}
            className="inline-flex items-center gap-1 rounded-md px-2 h-6 text-[11.5px] text-text-muted border border-border-default hover:text-text-primary hover:bg-subtle transition-colors"
          >
            {copied ? <IconCheck size={11} /> : <IconCopy size={11} />}
            <span aria-live="polite">{copied ? t("settings.version.copied") : t("settings.version.copyShort")}</span>
          </button>
        </div>
      </Row>
      <Row label={t("settings.version.commit")} helper={t("settings.version.commit.helper")}>
        {info.commit ? (
          <a href={commitUrl(info.commit)} {...external} title={info.commit} className={`${linkClass} font-mono`}>
            {info.commit.slice(0, 7)}
            <IconArrowRight size={11} style={{ transform: "rotate(-45deg)" }} />
          </a>
        ) : (
          <span className="text-[12px] text-text-faint">{t("settings.version.unknown")}</span>
        )}
      </Row>
      <Row label={t("settings.version.built")}>
        <span data-testid="app-build-time" className="text-[12px] text-text-secondary tabular-nums">{builtAt}</span>
      </Row>
    </>
  );
}
