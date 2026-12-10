import { describe, it, expect } from "vitest";
import { resolveBuildInfo } from "./build-info";

const SHA = "74c33e7a1b2c3d4e5f60718293a4b5c6d7e8f901";
const NOW = new Date("2026-12-10T08:30:00Z");

/** A fake `git` that answers from a table (null = command failed). */
const gitFrom = (answers: Record<string, string | null>) => (args: string[]) => answers[args.join(" ")] ?? null;

describe("resolveBuildInfo (runs at build time)", () => {
  it("a release build takes the version it was released as, and the commit from CI", () => {
    const info = resolveBuildInfo({
      env: { LUMO_APP_VERSION: "v3.1.6", GITHUB_SHA: SHA },
      git: gitFrom({}),
      now: NOW,
    });
    expect(info).toEqual({ version: "3.1.6", release: true, commitsSinceRelease: 0, commit: SHA, buildTime: "2026-12-10T08:30:00.000Z" });
  });

  it("rejects a malformed release version rather than showing it", () => {
    const info = resolveBuildInfo({ env: { LUMO_APP_VERSION: "latest" }, git: gitFrom({}), now: NOW });
    expect(info.version).toBeNull();
    expect(info.release).toBe(false);
  });

  it("other builds use the nearest vX.Y.Z tag and count the commits since it", () => {
    const git = gitFrom({
      "rev-parse HEAD": SHA,
      "describe --tags --abbrev=0 --match v[0-9]*.[0-9]*.[0-9]*": "v3.1.5",
      "rev-list v3.1.5..HEAD --count": "4",
    });
    const info = resolveBuildInfo({ env: {}, git, now: NOW });
    expect(info).toMatchObject({ version: "3.1.5", release: false, commitsSinceRelease: 4, commit: SHA });
  });

  it("a build exactly on a release tag counts as that release", () => {
    const git = gitFrom({
      "rev-parse HEAD": SHA,
      "describe --tags --abbrev=0 --match v[0-9]*.[0-9]*.[0-9]*": "v3.1.5",
      "rev-list v3.1.5..HEAD --count": "0",
    });
    expect(resolveBuildInfo({ env: {}, git, now: NOW })).toMatchObject({ version: "3.1.5", release: true, commitsSinceRelease: 0 });
  });

  it("without git or tags it still knows it is a development build", () => {
    const info = resolveBuildInfo({ env: {}, git: gitFrom({}), now: NOW });
    expect(info).toEqual({ version: null, release: false, commitsSinceRelease: 0, commit: null, buildTime: "2026-12-10T08:30:00.000Z" });
  });

  it("a build without .git (Docker) takes `git describe --long` passed in by CI", () => {
    const info = resolveBuildInfo({ env: { LUMO_GIT_DESCRIBE: "v3.1.5-4-g74c33e7", LUMO_GIT_SHA: SHA }, git: gitFrom({}), now: NOW });
    expect(info).toMatchObject({ version: "3.1.5", release: false, commitsSinceRelease: 4, commit: SHA });
    const onTag = resolveBuildInfo({ env: { LUMO_GIT_DESCRIBE: "v3.1.5-0-g74c33e7" }, git: gitFrom({}), now: NOW });
    expect(onTag).toMatchObject({ version: "3.1.5", release: true, commitsSinceRelease: 0 });
  });

  it("reads the commit Render provides", () => {
    expect(resolveBuildInfo({ env: { RENDER_GIT_COMMIT: SHA }, git: gitFrom({}), now: NOW }).commit).toBe(SHA);
  });

  it("ignores a commit that is not a hex SHA", () => {
    expect(resolveBuildInfo({ env: { GITHUB_SHA: "main" }, git: gitFrom({}), now: NOW }).commit).toBeNull();
  });
});
