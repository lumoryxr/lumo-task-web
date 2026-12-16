import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { ConnectedAiApps } from "../ConnectedAiApps";

vi.mock("@/i18n/useT", () => ({
  useT: () => (key: string) => key,
  t: (key: string) => key,
}));

vi.mock("@/store/useAppStore", () => ({
  useAppStore: (sel: (s: { locale: string }) => unknown) => sel({ locale: "en" }),
}));

vi.mock("@/hooks/useModalA11y", () => ({
  useModalA11y: () => ({ current: null }),
}));

const mockToastSuccess = vi.fn();
vi.mock("@/store/useToastStore", () => ({
  toast: { success: (...a: unknown[]) => mockToastSuccess(...a), error: vi.fn() },
}));

const mockPresentError = vi.fn();
vi.mock("@/lib/presentError", () => ({
  presentError: (...a: unknown[]) => mockPresentError(...a),
}));

const mockList = vi.fn();
const mockRevoke = vi.fn();
const mockUrl = vi.fn();
vi.mock("@/api/client", () => ({
  api: {
    listOAuthGrants: (...a: unknown[]) => mockList(...a),
    revokeOAuthGrant: (...a: unknown[]) => mockRevoke(...a),
    mcpServerUrl: (...a: unknown[]) => mockUrl(...a),
  },
}));

const GRANT = {
  id: "g_1",
  client: { id: "lumo_client_1", name: "Claude", redirectHost: "claude.ai" },
  access: "write" as const,
  createdAt: "2026-12-14T10:00:00.000Z",
  lastUsedAt: null,
};

describe("ConnectedAiApps", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUrl.mockResolvedValue("https://task.lumoryxr.com/mcp");
  });

  it("shows the MCP address with a copy button", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    mockList.mockResolvedValue([]);
    render(<ConnectedAiApps />);
    expect(await screen.findByText("https://task.lumoryxr.com/mcp")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "account.aiApps.copy" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("https://task.lumoryxr.com/mcp"));
    expect(await screen.findByRole("button", { name: "account.aiApps.copied" })).toBeInTheDocument();
  });

  it("shows an empty state when nothing is connected", async () => {
    mockList.mockResolvedValue([]);
    render(<ConnectedAiApps />);
    expect(await screen.findByText("account.aiApps.none")).toBeInTheDocument();
  });

  it("lists connected apps with their access", async () => {
    mockList.mockResolvedValue([GRANT, { ...GRANT, id: "g_2", access: "read", client: { ...GRANT.client, name: null, redirectHost: "chatgpt.com" } }]);
    render(<ConnectedAiApps />);
    expect(await screen.findByText("Claude")).toBeInTheDocument();
    // A nameless app falls back to the host it returns to.
    expect(screen.getAllByText("chatgpt.com").length).toBeGreaterThan(0);
    expect(screen.getByText("account.aiApps.write")).toBeInTheDocument();
    expect(screen.getByText("account.aiApps.read")).toBeInTheDocument();
  });

  it("disconnects an app after confirming", async () => {
    mockList.mockResolvedValue([GRANT]);
    mockRevoke.mockResolvedValue(undefined);
    render(<ConnectedAiApps />);
    await screen.findByText("Claude");
    fireEvent.click(screen.getByRole("button", { name: "account.aiApps.revoke" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "account.aiApps.revoke" }));
    await waitFor(() => expect(mockRevoke).toHaveBeenCalledWith("g_1"));
    await waitFor(() => expect(screen.queryByText("Claude")).not.toBeInTheDocument());
    expect(mockToastSuccess).toHaveBeenCalledWith("account.aiApps.revoked");
  });

  it("keeps the app and reports a failed disconnect", async () => {
    mockList.mockResolvedValue([GRANT]);
    mockRevoke.mockRejectedValue(new Error("boom"));
    render(<ConnectedAiApps />);
    await screen.findByText("Claude");
    fireEvent.click(screen.getByRole("button", { name: "account.aiApps.revoke" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "account.aiApps.revoke" }));
    await waitFor(() => expect(mockPresentError).toHaveBeenCalledWith(expect.any(Error), "account.aiApps.err.revoke"));
    expect(screen.getByText("Claude")).toBeInTheDocument();
  });

  it("offers a retry when the list fails to load", async () => {
    mockList.mockRejectedValueOnce(new Error("boom")).mockResolvedValueOnce([GRANT]);
    render(<ConnectedAiApps />);
    const retry = await screen.findByRole("button", { name: "account.aiApps.retry" });
    expect(mockPresentError).toHaveBeenCalledWith(expect.any(Error), "account.aiApps.err.load");
    fireEvent.click(retry);
    expect(await screen.findByText("Claude")).toBeInTheDocument();
  });
});
