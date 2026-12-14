import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import type { AdminAuditEvent, AdminOpsOverview } from "@lumo/contracts";
import { api } from "@/api/client";
import { t } from "@/i18n/useT";
import { ApiError } from "@/api/ApiError";
import { AdminOpsSection } from "../AdminOpsSection";

const { toastSuccess, toastError } = vi.hoisted(() => ({ toastSuccess: vi.fn(), toastError: vi.fn() }));
vi.mock("@/store/useToastStore", () => ({ toast: { success: toastSuccess, error: toastError } }));

const overview: AdminOpsOverview = {
  generatedAt: "2026-12-14T10:00:00.000Z",
  users: { total: 1234, new24h: 5, new7d: 40, bound: 900, aiActive24h: 77 },
  ai24h: {
    requests: 300, ok: 280, errors: 15, timeouts: 5, quotaRefused: 12, errorRate: 0.0667,
    inputTokens: 90_000, outputTokens: 30_000, chargedTokens: 100_000, p95LatencyMs: 8200,
    bySource: { system: 250, own: 50 },
    byFeature: [{ feature: "chat", requests: 200, errors: 10 }],
  },
  quota: { period: "2026-12", monthUsed: 2_000_000, monthLimit: 20_000_000, day: "2026-12-14", dayUsed: 100_000, dayLimit: 1_000_000 },
  topAiUsers24h: [{ userId: "u1", username: "maya", requests: 40, tokens: 50_000, errors: 0, quotaRefused: 3 }],
  security24h: { signinFailed: 9, signinLocked: 1, registrations: 5, signupIpLimited: 2, accountsDeleted: 0 },
};

function event(id: string, over: Partial<AdminAuditEvent> = {}): AdminAuditEvent {
  return {
    id, ts: "2026-12-14T09:00:00.000Z", event: "auth.signin.fail", userId: null, username: null,
    targetUserId: null, ip: "203.0.113.9", requestId: null, details: { emailHash: "abc" }, ...over,
  };
}

beforeEach(() => {
  vi.spyOn(api, "adminOpsOverview").mockResolvedValue(overview);
  vi.spyOn(api, "adminAudit").mockResolvedValue({ items: [event("e1")], nextCursor: null, retentionDays: 180 });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  toastSuccess.mockReset();
  toastError.mockReset();
});

describe("AdminOpsSection", () => {
  it("shows the overview numbers", async () => {
    render(<AdminOpsSection t={t} locale="en" />);
    expect(await screen.findByText("1,234")).toBeTruthy();
    expect(screen.getByText("6.7%")).toBeTruthy();
    expect(screen.getByText("8,200 ms")).toBeTruthy();
    expect(screen.getByText("Site quota: today 100,000 / 1,000,000, this month 2,000,000 / 20,000,000 tokens")).toBeTruthy();
    expect(screen.getByText("maya")).toBeTruthy();
    expect(screen.getByText(/50,000 tokens, 40 calls · 3 refused/)).toBeTruthy();
    expect(screen.getByText("chat 200")).toBeTruthy();
  });

  it("refreshes the overview", async () => {
    render(<AdminOpsSection t={t} locale="en" />);
    await screen.findByText("1,234");
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(api.adminOpsOverview).toHaveBeenCalledTimes(2));
  });

  it("says so when the overview can't load", async () => {
    vi.mocked(api.adminOpsOverview).mockRejectedValue(new Error("boom"));
    render(<AdminOpsSection t={t} locale="en" />);
    expect(await screen.findByText("Couldn't load the overview.")).toBeTruthy();
  });

  it("lists audit events with how long they are kept", async () => {
    render(<AdminOpsSection t={t} locale="en" />);
    expect(await screen.findByText("auth.signin.fail")).toBeTruthy();
    expect(screen.getByText("not signed in")).toBeTruthy();
    expect(screen.getByText(/203\.0\.113\.9/)).toBeTruthy();
    expect(screen.getByText("Newest first. Events are kept for 180 days.")).toBeTruthy();
  });

  it("filters the audit log", async () => {
    render(<AdminOpsSection t={t} locale="en" />);
    await screen.findByText("auth.signin.fail");
    fireEvent.change(screen.getByLabelText("Event, e.g. auth. or admin."), { target: { value: " admin. " } });
    fireEvent.change(screen.getByLabelText("IP"), { target: { value: "203.0.113.9" } });
    fireEvent.click(screen.getByRole("button", { name: "Filter" }));
    await waitFor(() =>
      expect(api.adminAudit).toHaveBeenLastCalledWith({ event: "admin.", ip: "203.0.113.9", before: undefined, limit: 50 }),
    );
  });

  it("loads the next page", async () => {
    vi.mocked(api.adminAudit)
      .mockResolvedValueOnce({ items: [event("e1")], nextCursor: "c1", retentionDays: 180 })
      .mockResolvedValueOnce({
        items: [event("e2", { event: "admin.ai_quota.set", username: "root", targetUserId: "u9" })],
        nextCursor: null,
        retentionDays: 180,
      });
    render(<AdminOpsSection t={t} locale="en" />);
    fireEvent.click(await screen.findByRole("button", { name: "Load more" }));
    expect(await screen.findByText("admin.ai_quota.set")).toBeTruthy();
    expect(screen.getByText("auth.signin.fail")).toBeTruthy();
    expect(screen.getByText("on u9")).toBeTruthy();
    expect(api.adminAudit).toHaveBeenLastCalledWith({ before: "c1", limit: 50 });
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });
});

describe("AdminOpsSection · test alert", () => {
  async function press() {
    render(<AdminOpsSection t={t} locale="en" />);
    fireEvent.click(await screen.findByRole("button", { name: t("admin.ops.testAlert") }));
  }

  it("says how many alert addresses the test went to", async () => {
    const spy = vi.spyOn(api, "adminTestAlert").mockResolvedValue({ recipients: 2, sent: 2 });
    await press();
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledTimes(1));
    expect(spy).toHaveBeenCalledTimes(1);
    expect(toastSuccess.mock.calls[0][0]).toContain("2 of 2");
  });

  it("explains when no alert addresses are set", async () => {
    vi.spyOn(api, "adminTestAlert").mockResolvedValue({ recipients: 0, sent: 0 });
    await press();
    await waitFor(() => expect(toastError).toHaveBeenCalledWith(t("admin.ops.testAlertNoRecipients")));
  });

  it("flags a partial send", async () => {
    vi.spyOn(api, "adminTestAlert").mockResolvedValue({ recipients: 2, sent: 1 });
    await press();
    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
    expect(toastError.mock.calls[0][0]).toContain("1 of 2");
  });

  it("explains the once-a-minute limit", async () => {
    vi.spyOn(api, "adminTestAlert").mockRejectedValue(
      new ApiError("limited", { code: "TEST_ALERT_LIMITED", status: 429 }),
    );
    await press();
    await waitFor(() => expect(toastError).toHaveBeenCalledWith(t("admin.ops.testAlertLimited")));
  });

  it("reports any other failure", async () => {
    vi.spyOn(api, "adminTestAlert").mockRejectedValue(new Error("network"));
    await press();
    await waitFor(() => expect(toastError).toHaveBeenCalledWith(t("admin.ops.testAlertError")));
  });
});
