import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ApiError } from "@/api/ApiError";
import { OAuthConsentPage } from "../OAuthConsentPage";

vi.mock("@/components/AuthShell", () => ({
  AuthShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock("@/i18n/useT", () => ({
  useT: () => (key: string) => key,
  t: (key: string) => key,
}));

const mockPresentError = vi.fn();
vi.mock("@/lib/presentError", () => ({
  presentError: (...a: unknown[]) => mockPresentError(...a),
}));

vi.mock("@/store/useAuthStore", () => ({
  useAuthStore: (sel: (s: { user: unknown }) => unknown) =>
    sel({ user: { name: "Ada", username: "ada", email: "ada@example.com" } }),
}));

const mockGetRequest = vi.fn();
const mockDecide = vi.fn();
vi.mock("@/api/client", () => ({
  api: {
    getOAuthRequest: (...a: unknown[]) => mockGetRequest(...a),
    decideOAuthRequest: (...a: unknown[]) => mockDecide(...a),
  },
}));

const ID = "lumo_ar_AbCdEf123456_-xyzXYZ0987";
const assign = vi.fn();
const realLocation = window.location;

function request(requestedAccess: "read" | "write") {
  return {
    id: ID,
    client: { id: "lumo_client_1", name: "Claude", redirectHost: "claude.ai" },
    requestedAccess,
    expiresAt: "2026-12-14T17:00:00.000Z",
  };
}

function setup(query = `?request=${ID}`) {
  render(
    <MemoryRouter initialEntries={[`/oauth/consent${query}`]}>
      <OAuthConsentPage />
    </MemoryRouter>,
  );
}

describe("OAuthConsentPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(window, "location", { configurable: true, value: { ...realLocation, assign } });
  });

  afterEach(() => {
    Object.defineProperty(window, "location", { configurable: true, value: realLocation });
  });

  it("shows the expired state for a missing or malformed request id, without calling the API", () => {
    setup("?request=nope");
    expect(screen.getByText("oauth.consent.gone.title")).toBeInTheDocument();
    expect(mockGetRequest).not.toHaveBeenCalled();
  });

  it("shows a loading state while reading the request", () => {
    mockGetRequest.mockReturnValue(new Promise(() => {}));
    setup();
    expect(screen.getByText("oauth.consent.loading")).toBeInTheDocument();
  });

  it("shows the app, where it returns to and the signed-in account", async () => {
    mockGetRequest.mockResolvedValue(request("write"));
    setup();
    await screen.findByText("oauth.consent.title");
    expect(mockGetRequest).toHaveBeenCalledWith(ID);
    expect(screen.getByText("oauth.consent.host")).toBeInTheDocument();
    expect(screen.getByText("ada@example.com")).toBeInTheDocument();
  });

  it("defaults to what the app asked for and approves with the chosen access", async () => {
    mockGetRequest.mockResolvedValue(request("write"));
    mockDecide.mockResolvedValue({ redirectTo: "https://claude.ai/api/mcp/auth_callback?code=c&state=s" });
    setup();
    await screen.findByText("oauth.consent.title");
    const write = screen.getByRole("radio", { name: /oauth.consent.write/ });
    expect(write).toBeChecked();
    fireEvent.click(screen.getByRole("radio", { name: /oauth.consent.read/ }));
    fireEvent.click(screen.getByRole("button", { name: "oauth.consent.approve" }));
    await waitFor(() => expect(mockDecide).toHaveBeenCalledWith(ID, { approve: true, access: "read" }));
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith("https://claude.ai/api/mcp/auth_callback?code=c&state=s"),
    );
    expect(screen.getByText("oauth.consent.leaving")).toBeInTheDocument();
  });

  it("can't offer write access when the app only asked to read", async () => {
    mockGetRequest.mockResolvedValue(request("read"));
    setup();
    await screen.findByText("oauth.consent.title");
    expect(screen.getByRole("radio", { name: /oauth.consent.read/ })).toBeChecked();
    expect(screen.getByRole("radio", { name: /oauth.consent.write/ })).toBeDisabled();
    expect(screen.getByText("oauth.consent.write.notAsked")).toBeInTheDocument();
  });

  it("denies and sends the browser back to the app", async () => {
    mockGetRequest.mockResolvedValue(request("write"));
    mockDecide.mockResolvedValue({ redirectTo: "https://claude.ai/cb?error=access_denied" });
    setup();
    await screen.findByText("oauth.consent.title");
    fireEvent.click(screen.getByRole("button", { name: "oauth.consent.deny" }));
    await waitFor(() => expect(mockDecide).toHaveBeenCalledWith(ID, { approve: false }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("https://claude.ai/cb?error=access_denied"));
  });

  it("disables both buttons while a choice is being saved", async () => {
    mockGetRequest.mockResolvedValue(request("write"));
    mockDecide.mockReturnValue(new Promise(() => {}));
    setup();
    await screen.findByText("oauth.consent.title");
    fireEvent.click(screen.getByRole("button", { name: "oauth.consent.approve" }));
    const busy = await screen.findByRole("button", { name: "oauth.consent.approving" });
    expect(busy).toBeDisabled();
    expect(busy).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("button", { name: "oauth.consent.deny" })).toBeDisabled();
    expect(mockDecide).toHaveBeenCalledTimes(1);
  });

  it("shows the expired state when the request is gone (404)", async () => {
    mockGetRequest.mockRejectedValue(new ApiError("gone", { code: "NOT_FOUND", status: 404 }));
    setup();
    await screen.findByText("oauth.consent.gone.title");
    expect(mockPresentError).not.toHaveBeenCalled();
  });

  it("reports other load failures", async () => {
    mockGetRequest.mockRejectedValue(new ApiError("boom", { code: "INTERNAL_ERROR", status: 500 }));
    setup();
    await screen.findByText("oauth.consent.gone.title");
    expect(mockPresentError).toHaveBeenCalledWith(expect.any(ApiError), "oauth.consent.err.load");
  });

  it("keeps the page and reports a failed decision, so the user can try again", async () => {
    mockGetRequest.mockResolvedValue(request("write"));
    mockDecide.mockRejectedValue(new ApiError("boom", { code: "INTERNAL_ERROR", status: 500 }));
    setup();
    await screen.findByText("oauth.consent.title");
    fireEvent.click(screen.getByRole("button", { name: "oauth.consent.approve" }));
    await waitFor(() => expect(mockPresentError).toHaveBeenCalledWith(expect.any(ApiError), "oauth.consent.err.decide"));
    expect(screen.getByRole("button", { name: "oauth.consent.approve" })).not.toBeDisabled();
    expect(assign).not.toHaveBeenCalled();
  });
});
