import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import type { AiQuota } from "@lumo/contracts";
import { api } from "@/api/client";
import { useAIStore } from "@/store/useAIStore";
import { t } from "@/i18n/useT";
import { AIConfigPanel } from "../SettingsPage";

vi.mock("@/store/useToastStore", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@/store/useToastStore")>();
  return { ...orig, toast: { ...orig.toast, error: vi.fn(), success: vi.fn() } };
});

const baseQuota: AiQuota = {
  source: "system",
  system_available: true,
  period: "2026-12",
  used: 1234,
  limit: 500_000,
  remaining: 498_766,
  resets_at: "2027-01-01T00:00:00.000Z",
  verified: true,
  own_used: 0,
  exhausted: null,
};

const configs = {
  openai:   { hasKey: false, model: "gpt-4o-mini", baseUrl: "https://api.openai.com/v1" },
  deepseek: { hasKey: true,  model: "deepseek-chat", baseUrl: "https://api.deepseek.com" },
  claude:   { hasKey: false, model: "", baseUrl: "" },
  custom:   { hasKey: false, model: "", baseUrl: "" },
};

function settings(over: Record<string, unknown> = {}) {
  return {
    ai_provider: "lumo", ai_provider_configs: configs, ai_quota: baseQuota, ai_cloud_enabled: true,
    ai_cloud_used: 0, ai_cloud_limit: 0, ...over,
  } as any;
}

function setup(state: Partial<ReturnType<typeof useAIStore.getState>>) {
  useAIStore.setState({ activeProvider: "lumo", providerConfigs: configs, quota: baseQuota, ...state });
  render(<AIConfigPanel t={t} locale="en" />);
}

beforeEach(() => {
  vi.spyOn(api, "patchSettings").mockResolvedValue(settings());
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("AI settings — public Lumo AI", () => {
  it("shows this month's usage against the limit", () => {
    setup({});
    expect(screen.getByText("1,234 / 500,000 tokens")).toBeTruthy();
    expect(screen.getByRole("progressbar")).toBeTruthy();
    expect(screen.getByText(/Resets Jan 1/)).toBeTruthy();
  });

  it("says plainly when the account's quota is used up", () => {
    setup({ quota: { ...baseQuota, used: 500_000, remaining: 0, exhausted: "user" } });
    expect(screen.getByText(/This month's free quota is used up/)).toBeTruthy();
  });

  it("asks unverified accounts to bind an email or GitHub", () => {
    setup({ quota: { ...baseQuota, verified: false, limit: 50_000 } });
    expect(screen.getByText(/Bind an email or GitHub/)).toBeTruthy();
  });

  it("asks an account with no free tier to bind first, not that it's used up", () => {
    setup({ quota: { ...baseQuota, verified: false, limit: 0, used: 0, remaining: 0, exhausted: "user" } });
    expect(screen.getByText(/to get Lumo's free monthly AI quota/)).toBeTruthy();
    expect(screen.queryByText(/This month's free quota is used up/)).toBeNull();
  });

  it("explains when Lumo AI isn't available on this server", () => {
    setup({ quota: { ...baseQuota, source: "none", system_available: false } });
    expect(screen.getByText(/Lumo AI isn't available here/)).toBeTruthy();
  });

  it("switches back to Lumo AI from an own key", async () => {
    setup({ activeProvider: "deepseek", quota: { ...baseQuota, source: "own", own_used: 42 } });
    expect(screen.getByText(/Using your own key · 42 tokens/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Lumo AI" }));
    fireEvent.click(screen.getByRole("button", { name: "Use Lumo AI" }));
    await waitFor(() => expect(api.patchSettings).toHaveBeenCalledWith({ ai_provider: "lumo" }));
    expect(useAIStore.getState().activeProvider).toBe("lumo");
  });
});

describe("AI settings — own key", () => {
  it("deletes a saved key after confirming", async () => {
    vi.mocked(api.patchSettings).mockResolvedValue(settings({
      ai_provider_configs: { ...configs, deepseek: { ...configs.deepseek, hasKey: false } },
    }));
    setup({ activeProvider: "deepseek", quota: { ...baseQuota, source: "own" } });
    fireEvent.click(screen.getByRole("button", { name: "Delete key" }));
    const dialog = screen.getByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete key" }));
    await waitFor(() =>
      expect(api.patchSettings).toHaveBeenCalledWith({ ai_configs_update: { provider: "deepseek", key: "" } }),
    );
    expect(useAIStore.getState().providerConfigs.deepseek.hasKey).toBe(false);
  });
});

describe("AI settings — admin", () => {
  it("shows everyone's usage only to an admin", async () => {
    vi.spyOn(api, "adminAiUsage").mockResolvedValue({
      period: "2026-12", resets_at: "2027-01-01T00:00:00.000Z", system_available: true,
      defaults: { verified: 500_000, unverified: 50_000, global: 20_000_000 },
      global: { used: 0, requests: 0, limit: 20_000_000 }, users: [],
    });
    vi.spyOn(api, "adminOpsOverview").mockRejectedValue(new Error("not in this test"));
    vi.spyOn(api, "adminAudit").mockResolvedValue({ items: [], nextCursor: null, retentionDays: 180 });
    setup({});
    expect(screen.queryByText("Everyone's Lumo AI usage (admin)")).toBeNull();
    expect(screen.queryByText("Audit log (admin)")).toBeNull();
    expect(api.adminAiUsage).not.toHaveBeenCalled();
    expect(api.adminAudit).not.toHaveBeenCalled();
    cleanup();
    setup({ quota: { ...baseQuota, is_admin: true } });
    expect(await screen.findByText("Everyone's Lumo AI usage (admin)")).toBeTruthy();
    expect(await screen.findByText("Operations overview (admin)")).toBeTruthy();
    expect(await screen.findByText("Audit log (admin)")).toBeTruthy();
  });
});
