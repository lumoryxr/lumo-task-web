/**
 * Which build of Lumo is running: the release version (e.g. 3.1.5, the
 * GitHub tag v3.1.5), the git commit it was built from, and when.
 *
 * Resolved once at build time by web-app/build-info.ts (from vite.config.ts)
 * and baked into the bundle as `__BUILD_INFO__`; read here with `getBuildInfo()`.
 */

export type BuildInfo = LumoBuildInfo;

const REPO_URL = "https://github.com/lumoryxr/lumo-task-web";

/** The running build's info (a development fallback when not injected). */
export function getBuildInfo(): BuildInfo {
  if (typeof __BUILD_INFO__ !== "undefined" && __BUILD_INFO__) return __BUILD_INFO__;
  return { version: null, release: false, commitsSinceRelease: 0, commit: null, buildTime: null };
}

/** "v3.1.5", "v3.1.5 +4" (built after that release), or "Development build". */
export function versionLabel(info: BuildInfo, t: (k: string) => string): string {
  if (!info.version) return t("settings.version.dev");
  return info.release || info.commitsSinceRelease === 0 ? `v${info.version}` : `v${info.version} +${info.commitsSinceRelease}`;
}

export function commitUrl(sha: string): string {
  return `${REPO_URL}/commit/${sha}`;
}

export function releaseUrl(version: string): string {
  return `${REPO_URL}/releases/tag/v${version}`;
}

/** One line to paste into a bug report: "Lumo Task v3.1.5 · commit 74c33e7 · built …". */
export function versionSummary(info: BuildInfo, t: (k: string) => string): string {
  const parts = [`Lumo Task ${versionLabel(info, t)}`];
  if (info.commit) parts.push(`commit ${info.commit.slice(0, 7)}`);
  if (info.buildTime) parts.push(`built ${info.buildTime}`);
  return parts.join(" · ");
}
