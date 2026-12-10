/**
 * Build-time half of "which build is this": resolves the release version
 * (git tag vX.Y.Z), the commit and the build time, once, in vite.config.ts.
 * The result is baked into the bundle as `__BUILD_INFO__` and read in the app
 * by src/lib/buildInfo.ts (Settings → About).
 *
 * `git` is injected so this stays unit-testable (build-info.test.ts).
 */

const SEMVER = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;
const SHA = /^[0-9a-f]{7,40}$/i;

/** Runs `git <args>` and returns trimmed stdout, or null when it fails. */
export type GitRunner = (args: string[]) => string | null;

/**
 * Work out the build's version and commit.
 *
 * - A release build gets its version from `LUMO_APP_VERSION` (the release
 *   workflow passes the version it is releasing, e.g. "v3.1.6").
 * - Any other build (daily package, local, preview) takes the nearest
 *   `vX.Y.Z` tag and how many commits it is past it ("3.1.5 +4").
 * - A build without .git (Docker) gets `LUMO_GIT_DESCRIBE` from CI instead.
 * - The commit comes from `LUMO_GIT_SHA` / `GITHUB_SHA` / `RENDER_GIT_COMMIT`
 *   (CI / Render), else from git.
 */
export function resolveBuildInfo({
  env,
  git,
  now = new Date(),
}: {
  env: Record<string, string | undefined>;
  git: GitRunner;
  now?: Date;
}): LumoBuildInfo {
  const shaRaw =
    env.LUMO_GIT_SHA || env.GITHUB_SHA || env.RENDER_GIT_COMMIT || git(["rev-parse", "HEAD"]) || "";
  const commit = SHA.test(shaRaw.trim()) ? shaRaw.trim().toLowerCase() : null;
  const buildTime = now.toISOString();

  const explicit = (env.LUMO_APP_VERSION ?? "").trim().replace(/^[vV]/, "");
  if (explicit) {
    return SEMVER.test(explicit)
      ? { version: explicit, release: true, commitsSinceRelease: 0, commit, buildTime }
      : { version: null, release: false, commitsSinceRelease: 0, commit, buildTime };
  }

  // A build with no .git (e.g. inside Docker): CI passes `git describe --long`,
  // "v3.1.5-4-g74c33e7" = 4 commits after v3.1.5.
  const described = /^v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?)-(\d+)-g[0-9a-f]+$/.exec((env.LUMO_GIT_DESCRIBE ?? "").trim());
  if (described) {
    const commitsSinceRelease = Number(described[2]);
    return { version: described[1], release: commitsSinceRelease === 0, commitsSinceRelease, commit, buildTime };
  }

  const tag = git(["describe", "--tags", "--abbrev=0", "--match", "v[0-9]*.[0-9]*.[0-9]*"]);
  const version = tag ? tag.trim().replace(/^v/, "") : "";
  if (tag && SEMVER.test(version)) {
    const since = Number(git(["rev-list", `${tag.trim()}..HEAD`, "--count"]) ?? "NaN");
    const commitsSinceRelease = Number.isFinite(since) && since > 0 ? since : 0;
    return { version, release: commitsSinceRelease === 0, commitsSinceRelease, commit, buildTime };
  }

  return { version: null, release: false, commitsSinceRelease: 0, commit, buildTime };
}

