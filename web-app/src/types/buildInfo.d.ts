/**
 * Shape of the build info that vite.config.ts bakes into the bundle as
 * `__BUILD_INFO__` (see web-app/build-info.ts, which resolves it, and
 * src/lib/buildInfo.ts, which reads it).
 *
 * Ambient on purpose: it is shared by the app (tsconfig.json) and the build
 * config (tsconfig.node.json). A .d.ts has no emit, so it can sit in both
 * projects; a .ts file in both would be redirected to the node project's build
 * output and break `tsc --noEmit` (TS6305).
 */
interface LumoBuildInfo {
  /** Release version without the "v" ("3.1.5"), or null for an untagged build. */
  version: string | null;
  /** True when this exact build is that release (not commits after it). */
  release: boolean;
  /** Commits since the release tag, for a build made after it. */
  commitsSinceRelease: number;
  /** Full git commit SHA, or null when unknown. */
  commit: string | null;
  /** ISO time the bundle was built, or null. */
  buildTime: string | null;
}

declare const __BUILD_INFO__: LumoBuildInfo | undefined;
