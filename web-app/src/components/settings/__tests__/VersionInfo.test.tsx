import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { VersionInfo } from "../VersionInfo";
import type { BuildInfo } from "@/lib/buildInfo";

vi.mock("@/i18n/useT", () => ({
  useT: () => (k: string) => (k === "settings.version.since" ? "{n} commits after v{v}" : k),
}));
vi.mock("@/store/useAppStore", () => ({ useAppStore: (sel: (s: { locale: string }) => unknown) => sel({ locale: "en" }) }));

const SHA = "74c33e7a1b2c3d4e5f60718293a4b5c6d7e8f901";
const RELEASE: BuildInfo = { version: "3.1.5", release: true, commitsSinceRelease: 0, commit: SHA, buildTime: "2026-12-10T08:30:00.000Z" };

beforeEach(() => {
  Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
});

describe("VersionInfo (Settings → About)", () => {
  it("shows the release version with a link to its release notes", () => {
    render(<VersionInfo info={RELEASE} />);
    expect(screen.getByTestId("app-version")).toHaveTextContent("v3.1.5");
    expect(screen.getByRole("link", { name: /settings\.version\.notes/ })).toHaveAttribute(
      "href",
      "https://github.com/lumoryxr/lumo-task-web/releases/tag/v3.1.5",
    );
  });

  it("shows the commit (short) linking to it on GitHub", () => {
    render(<VersionInfo info={RELEASE} />);
    const link = screen.getByRole("link", { name: /74c33e7/ });
    expect(link).toHaveAttribute("href", `https://github.com/lumoryxr/lumo-task-web/commit/${SHA}`);
    expect(link).toHaveAttribute("title", SHA);
  });

  it("shows when it was built", () => {
    render(<VersionInfo info={RELEASE} />);
    expect(screen.getByTestId("app-build-time")).toHaveTextContent("2026");
  });

  it("a build made after a release says how far past it is, and links no release notes", () => {
    render(<VersionInfo info={{ ...RELEASE, release: false, commitsSinceRelease: 4 }} />);
    expect(screen.getByTestId("app-version")).toHaveTextContent("v3.1.5 +4");
    expect(screen.getByText("4 commits after v3.1.5")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /settings\.version\.notes/ })).toBeNull();
  });

  it("an untagged build says it is a development build, and an unknown commit says so", () => {
    render(<VersionInfo info={{ version: null, release: false, commitsSinceRelease: 0, commit: null, buildTime: null }} />);
    expect(screen.getByTestId("app-version")).toHaveTextContent("settings.version.dev");
    expect(screen.getAllByText("settings.version.unknown").length).toBeGreaterThan(0);
  });

  it("copies a one-line summary for bug reports", async () => {
    render(<VersionInfo info={RELEASE} />);
    fireEvent.click(screen.getByRole("button", { name: "settings.version.copy" }));
    await waitFor(() =>
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith("Lumo Task v3.1.5 · commit 74c33e7 · built 2026-12-10T08:30:00.000Z"),
    );
    expect(await screen.findByText("settings.version.copied")).toBeInTheDocument();
  });
});
