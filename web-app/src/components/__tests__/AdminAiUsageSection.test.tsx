import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import type { AdminAiUsageResponse, AdminAiUserUsage } from "@lumo/contracts";
import { api } from "@/api/client";
import { t } from "@/i18n/useT";
import { AdminAiUsageSection } from "../AdminAiUsageSection";

vi.mock("@/store/useToastStore", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@/store/useToastStore")>();
  return { ...orig, toast: { ...orig.toast, error: vi.fn(), success: vi.fn() } };
});

const row: AdminAiUserUsage = {
  user_id: "u1", username: "maya", email: "maya@example.com", plan: "free", verified: true,
  used: 12_000, own_used: 0, requests: 7, limit: 500_000, override: null, granted: 0,
};

const report: AdminAiUsageResponse = {
  period: "2026-12", resets_at: "2027-01-01T00:00:00.000Z", system_available: true,
  defaults: { verified: 500_000, unverified: 50_000, global: 20_000_000 },
  global: { used: 12_000, requests: 7, limit: 20_000_000 },
  users: [row],
};

beforeEach(() => {
  vi.spyOn(api, "adminAiUsage").mockResolvedValue(report);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("AdminAiUsageSection", () => {
  it("shows the site total and each account's usage", async () => {
    render(<AdminAiUsageSection t={t} locale="en" />);
    expect(await screen.findByText("Whole site this month: 12,000 / 20,000,000 tokens")).toBeTruthy();
    expect(screen.getByText("maya")).toBeTruthy();
    expect(screen.getByText("12,000 / 500,000")).toBeTruthy();
    expect(screen.getByText(/7 requests/)).toBeTruthy();
  });

  it("sets an account's monthly limit", async () => {
    const set = vi.spyOn(api, "adminSetAiLimit").mockResolvedValue({
      ...row, limit: 1_000_000, override: { monthly_tokens: 1_000_000, note: null, updated_at: "x" },
    });
    render(<AdminAiUsageSection t={t} locale="en" />);
    fireEvent.change(await screen.findByLabelText("Monthly limit — maya"), { target: { value: "1,000,000" } });
    fireEvent.click(screen.getByRole("button", { name: "Set limit" }));
    await waitFor(() => expect(set).toHaveBeenCalledWith("u1", 1_000_000));
    expect(await screen.findByText("12,000 / 1,000,000")).toBeTruthy();
    expect(screen.getByText("Own limit")).toBeTruthy();
  });

  it("makes an account unlimited and adds extra tokens", async () => {
    const set = vi.spyOn(api, "adminSetAiLimit").mockResolvedValue({ ...row, limit: null });
    const grant = vi.spyOn(api, "adminGrantAiTokens").mockResolvedValue({ ...row, limit: 600_000, granted: 100_000 });
    render(<AdminAiUsageSection t={t} locale="en" />);
    fireEvent.click(await screen.findByRole("button", { name: "Unlimited" }));
    await waitFor(() => expect(set).toHaveBeenCalledWith("u1", null));
    fireEvent.change(screen.getByLabelText("Extra tokens — maya"), { target: { value: "100000" } });
    fireEvent.click(screen.getByRole("button", { name: "Add this month" }));
    await waitFor(() => expect(grant).toHaveBeenCalledWith("u1", 100_000));
    expect(await screen.findByText(/\+100,000 extra this month/)).toBeTruthy();
  });

  it("searches by username or email", async () => {
    render(<AdminAiUsageSection t={t} locale="en" />);
    await screen.findByText("maya");
    fireEvent.change(screen.getByLabelText("Find by username or email"), { target: { value: "lee" } });
    fireEvent.click(screen.getByRole("button", { name: "Find" }));
    await waitFor(() => expect(api.adminAiUsage).toHaveBeenLastCalledWith("lee"));
  });
});
