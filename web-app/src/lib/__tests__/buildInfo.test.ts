import { describe, it, expect } from "vitest";
import { versionLabel, commitUrl, releaseUrl, versionSummary, type BuildInfo } from "../buildInfo";

const SHA = "74c33e7a1b2c3d4e5f60718293a4b5c6d7e8f901";


describe("showing it", () => {
  const t = (k: string) => k;
  const base: BuildInfo = { version: "3.1.5", release: true, commitsSinceRelease: 0, commit: SHA, buildTime: "2026-12-10T08:30:00.000Z" };

  it("labels a release, a build after one, and an untagged build", () => {
    expect(versionLabel(base, t)).toBe("v3.1.5");
    expect(versionLabel({ ...base, release: false, commitsSinceRelease: 4 }, t)).toBe("v3.1.5 +4");
    expect(versionLabel({ ...base, version: null, release: false }, t)).toBe("settings.version.dev");
  });

  it("links the commit and the release on GitHub", () => {
    expect(commitUrl(SHA)).toBe(`https://github.com/lumoryxr/lumo-task-web/commit/${SHA}`);
    expect(releaseUrl("3.1.5")).toBe("https://github.com/lumoryxr/lumo-task-web/releases/tag/v3.1.5");
  });

  it("sums it up in one line to paste into a bug report", () => {
    expect(versionSummary(base, t)).toBe("Lumo Task v3.1.5 · commit 74c33e7 · built 2026-12-10T08:30:00.000Z");
    expect(versionSummary({ ...base, commit: null, buildTime: null }, t)).toBe("Lumo Task v3.1.5");
  });
});
