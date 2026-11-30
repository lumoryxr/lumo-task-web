import { describe, it, expect, vi, beforeEach } from "vitest";

// ── Mocks ─────────────────────────────────────────────────────────────────────

const mockPatchSettings = vi.fn();
const mockGetSettings = vi.fn();
vi.mock("@/api/client", () => ({
  api: {
    patchSettings: (...a: unknown[]) => mockPatchSettings(...a),
    getSettings: (...a: unknown[]) => mockGetSettings(...a),
  },
}));

import { useAppStore } from "../useAppStore";

const TOKEN_KEY = "lumo.token";

function resetStore() {
  useAppStore.setState({
    locale: "en",
    accent: "green",
  });
}

// ── Tests ───────────────────────────────────────────────────────────────────

describe("useAppStore appearance persistence", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.removeItem(TOKEN_KEY);
    mockPatchSettings.mockResolvedValue({});
    resetStore();
  });

  describe("when signed in (token present)", () => {
    beforeEach(() => localStorage.setItem(TOKEN_KEY, "tok"));

    it("setAccent updates state AND pushes to the backend", () => {
      useAppStore.getState().setAccent("amber");
      expect(useAppStore.getState().accent).toBe("amber");
      expect(mockPatchSettings).toHaveBeenCalledWith({ accent: "amber" });
    });

    it("setLocale pushes the locale", () => {
      useAppStore.getState().setLocale("zh");
      expect(mockPatchSettings).toHaveBeenCalledWith({ locale: "zh" });
    });

    it("density and reduced motion are gone (removed settings)", () => {
      const s = useAppStore.getState() as unknown as Record<string, unknown>;
      for (const k of ["density", "reducedMotion", "setDensity", "setReducedMotion"]) expect(k in s).toBe(false);
    });

    it("a failed push never reverts the applied local value", async () => {
      mockPatchSettings.mockRejectedValueOnce(new Error("network"));
      useAppStore.getState().setAccent("cyan");
      // microtask flush
      await Promise.resolve();
      expect(useAppStore.getState().accent).toBe("cyan");
    });
  });

  describe("when NOT signed in (local mode, no token)", () => {
    it("setAccent updates state locally but does NOT call the backend", () => {
      useAppStore.getState().setAccent("graphite");
      expect(useAppStore.getState().accent).toBe("graphite");
      expect(mockPatchSettings).not.toHaveBeenCalled();
    });

    it("setLocale stays local (onboarding picks before sign-in)", () => {
      useAppStore.getState().setLocale("zh");
      expect(useAppStore.getState().locale).toBe("zh");
      expect(mockPatchSettings).not.toHaveBeenCalled();
    });
  });

  describe("hydration from the account", () => {
    it("loadAppearance applies server prefs and does NOT echo them back", async () => {
      mockGetSettings.mockResolvedValue({
        locale: "zh",
        accent: "amber",
      });
      await useAppStore.getState().loadAppearance();
      const s = useAppStore.getState();
      expect(s.locale).toBe("zh");
      expect(s.accent).toBe("amber");
      // Hydration must not trigger a redundant PATCH of what we just fetched.
      expect(mockPatchSettings).not.toHaveBeenCalled();
    });

    it("loadAppearance keeps local prefs if the fetch fails", async () => {
      useAppStore.setState({ accent: "cyan" });
      mockGetSettings.mockRejectedValueOnce(new Error("offline"));
      await useAppStore.getState().loadAppearance();
      expect(useAppStore.getState().accent).toBe("cyan");
    });

    it("applyServerAppearance sets state without any push", () => {
      useAppStore.getState().applyServerAppearance({
        locale: "zh",
        accent: "graphite",
      });
      expect(useAppStore.getState().accent).toBe("graphite");
      expect(mockPatchSettings).not.toHaveBeenCalled();
    });
  });

  describe("persisted state from older versions", () => {
    it("drops the removed density / reduced-motion keys when migrating", async () => {
      const opts = (useAppStore as unknown as { persist: { getOptions: () => { version?: number; migrate?: (s: unknown, v: number) => unknown } } }).persist.getOptions();
      expect(opts.version).toBeGreaterThanOrEqual(1);
      const migrated = (await opts.migrate?.({ locale: "zh", accent: "cyan", density: "compact", reducedMotion: true, onboarded: true }, 0)) as Record<string, unknown>;
      expect(migrated).toEqual({ locale: "zh", accent: "cyan", onboarded: true });
    });
  });
});
