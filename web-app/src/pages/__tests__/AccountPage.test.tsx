import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { AccountPage } from "../AccountPage";

// ── Mocks ─────────────────────────────────────────────────────────────────────

vi.mock("@/i18n/useT", () => ({
  useT: () => (key: string) => key,
  t: (key: string) => key,
}));

vi.mock("@/components/DogEvolutionBadge", () => ({
  DogEvolutionBadge: () => null,
}));

// Has its own tests (components/__tests__/ConnectedAiApps.test.tsx).
vi.mock("@/components/ConnectedAiApps", () => ({
  ConnectedAiApps: () => null,
}));

// The a11y hook wires focus-trapping side effects we don't need under jsdom.
vi.mock("@/hooks/useModalA11y", () => ({
  useModalA11y: () => ({ current: null }),
}));

const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();
vi.mock("@/store/useToastStore", () => ({
  toast: {
    success: (...a: unknown[]) => mockToastSuccess(...a),
    error: (...a: unknown[]) => mockToastError(...a),
  },
}));

const mockPresentError = vi.fn();
vi.mock("@/lib/presentError", () => ({
  presentError: (...a: unknown[]) => mockPresentError(...a),
}));

const mockExportData = vi.fn();
const mockDeleteAccount = vi.fn();
const mockSignOut = vi.fn();
const mockSendEmailCode = vi.fn();
const mockVerifyEmailCode = vi.fn();
const mockUnbindIdentity = vi.fn();
const mockStartGithubLink = vi.fn();
const mockFinishGithubLink = vi.fn();
const mockSetPassword = vi.fn();
const mockGetGithubConfig = vi.fn();
const mockGetIdentities = vi.fn();
const mockSendReauthCode = vi.fn();
const mockStartGithubReauth = vi.fn();
vi.mock("@/api/client", () => ({
  api: {
    getGithubConfig: (...a: unknown[]) => mockGetGithubConfig(...a),
    getIdentities: (...a: unknown[]) => mockGetIdentities(...a),
    sendReauthCode: (...a: unknown[]) => mockSendReauthCode(...a),
    startGithubReauth: (...a: unknown[]) => mockStartGithubReauth(...a),
  },
}));
const mockRegenerate = vi.fn();
const mockRefreshUser = vi.fn();

const USER = {
  id: "u_1",
  name: "Ada Lovelace",
  username: "ada",
  email: "ada@example.com" as string | null,
  emailVerified: true,
  initials: "AL",
  local: false,
  plan: "free",
  stats: { tasks: 3, pomodoros: 9, syncOK: true },
  passwordSet: true as boolean | undefined,
  githubLinked: false as boolean | undefined,
};
let currentUser = { ...USER };

function state() {
  return {
    user: currentUser,
    signOut: mockSignOut,
    exportData: mockExportData,
    deleteAccount: mockDeleteAccount,
    sendEmailCode: mockSendEmailCode,
    verifyEmailCode: mockVerifyEmailCode,
    unbindIdentity: mockUnbindIdentity,
    startGithubLink: mockStartGithubLink,
    finishGithubLink: mockFinishGithubLink,
    setPassword: mockSetPassword,
    regenerateRecoveryCode: mockRegenerate,
    refreshUser: mockRefreshUser,
  };
}

vi.mock("@/store/useAuthStore", () => ({
  useAuthStore: (sel: (s: ReturnType<typeof state>) => unknown) => sel(state()),
  selectIsSignedIn: () => true,
}));

const mockNavigate = vi.fn();
let searchParams = new URLSearchParams();
const mockSetSearchParams = vi.fn((next: URLSearchParams) => {
  searchParams = next;
});
vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual("react-router-dom");
  return {
    ...actual,
    useNavigate: () => mockNavigate,
    useSearchParams: () => [searchParams, mockSetSearchParams],
  };
});

// jsdom lacks the Blob-URL API used by the download helper.
beforeEach(() => {
  vi.clearAllMocks();
  currentUser = { ...USER };
  searchParams = new URLSearchParams();
  delete (window as any).electronAPI;
  mockGetGithubConfig.mockResolvedValue({ githubEnabled: true });
  mockGetIdentities.mockResolvedValue({
    identities: [{ provider: "github", display: "octoada", verifiedAt: "x", createdAt: "x" }],
    pendingEmail: null,
    passwordSet: true,
  });
  (URL as any).createObjectURL = vi.fn(() => "blob:mock");
  (URL as any).revokeObjectURL = vi.fn();
});

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("AccountPage — layout matches the other settings pages", () => {
  it("uses the shared page frame (left-aligned, same margins), not a centred column", () => {
    const { container } = render(<AccountPage />);
    const frame = container.firstElementChild as HTMLElement;
    expect(frame.className).toContain("px-4");
    expect(frame.className).toContain("sm:px-7");
    expect(frame.className).not.toContain("mx-auto");
  });

  it("groups its settings in the same titled sections and responsive rows as Settings", () => {
    const { container } = render(<AccountPage />);
    for (const name of ["account.usage", "account.security", "account.data", "account.danger"]) {
      expect(screen.getByRole("region", { name })).toBeInTheDocument();
      expect(screen.getByRole("heading", { level: 2, name })).toBeInTheDocument();
    }
    expect(container.querySelectorAll(".settings-row").length).toBeGreaterThan(0);
  });

  it("has no Support section of its own — supporting Lumo lives in Settings → About & Support", () => {
    render(<AccountPage />);
    expect(screen.queryByRole("region", { name: "account.support" })).not.toBeInTheDocument();
    expect(screen.queryByText("account.support.row")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /support/i })).not.toBeInTheDocument();
  });
});

describe("AccountPage — data & danger zone", () => {
  it("renders the export and delete controls when signed in", () => {
    render(<AccountPage />);
    expect(screen.getByRole("button", { name: "account.export.btn" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "account.delete.btn" })).toBeInTheDocument();
  });

  it("re-fetches the user on mount so a binding changed elsewhere is reflected", () => {
    render(<AccountPage />);
    expect(mockRefreshUser).toHaveBeenCalled();
  });

  it("shows no purchasable-tier stub", () => {
    render(<AccountPage />);
    expect(screen.queryByText(/Coming soon/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Upgrade for unlimited/i)).not.toBeInTheDocument();
  });

  it("exports data and shows a success toast", async () => {
    mockExportData.mockResolvedValue({ format_version: 1, user: USER, tasks: [] });
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    render(<AccountPage />);
    fireEvent.click(screen.getByRole("button", { name: "account.export.btn" }));

    await waitFor(() => expect(mockExportData).toHaveBeenCalledTimes(1));
    expect(clickSpy).toHaveBeenCalled(); // download was triggered
    // An Excel workbook, not JSON: the blob is an .xlsx and the file is named so.
    const blob = (URL.createObjectURL as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0] as Blob;
    expect(blob.type).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    const anchor = clickSpy.mock.contexts[0] as HTMLAnchorElement;
    expect(anchor.download).toMatch(/^lumo-export-\d{4}-\d{2}-\d{2}\.xlsx$/);
    await waitFor(() => expect(mockToastSuccess).toHaveBeenCalledWith("account.export.success"));
    clickSpy.mockRestore();
  });

  it("surfaces an export failure through presentError and never crashes", async () => {
    mockExportData.mockRejectedValueOnce(new Error("network"));
    render(<AccountPage />);
    fireEvent.click(screen.getByRole("button", { name: "account.export.btn" }));
    await waitFor(() => expect(mockPresentError).toHaveBeenCalledWith(expect.any(Error), "account.export.err"));
    expect(mockToastSuccess).not.toHaveBeenCalled();
  });

  it("gates deletion behind typing the exact email and the password, then deletes and navigates away", async () => {
    mockDeleteAccount.mockResolvedValue(undefined);
    render(<AccountPage />);

    // Open the confirmation modal.
    fireEvent.click(screen.getByRole("button", { name: "account.delete.btn" }));
    const confirmBtn = screen.getByRole("button", { name: "account.delete.modal.cta" });

    // Disabled until the typed email matches, so a misclick can't erase anything.
    expect(confirmBtn).toBeDisabled();
    fireEvent.click(confirmBtn);
    expect(mockDeleteAccount).not.toHaveBeenCalled();

    // Wrong email keeps it locked.
    const input = screen.getByPlaceholderText("ada@example.com");
    fireEvent.change(input, { target: { value: "someone-else@example.com" } });
    expect(confirmBtn).toBeDisabled();

    // Exact match (case-insensitive) is not enough on its own: the password is also required.
    fireEvent.change(input, { target: { value: "ADA@example.com" } });
    expect(confirmBtn).toBeDisabled();

    fireEvent.change(screen.getByLabelText("account.delete.reauth.password"), {
      target: { value: "hunter22" },
    });
    expect(confirmBtn).not.toBeDisabled();

    fireEvent.click(confirmBtn);
    await waitFor(() => expect(mockDeleteAccount).toHaveBeenCalledWith({ password: "hunter22" }));
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith("/today"));
    expect(mockToastSuccess).toHaveBeenCalledWith("account.delete.success");
  });

  it("keeps the account and reports the error when deletion fails", async () => {
    mockDeleteAccount.mockRejectedValueOnce(new Error("boom"));
    render(<AccountPage />);
    fireEvent.click(screen.getByRole("button", { name: "account.delete.btn" }));
    fireEvent.change(screen.getByPlaceholderText("ada@example.com"), {
      target: { value: "ada@example.com" },
    });
    fireEvent.change(screen.getByLabelText("account.delete.reauth.password"), {
      target: { value: "hunter22" },
    });
    fireEvent.click(screen.getByRole("button", { name: "account.delete.modal.cta" }));
    await waitFor(() => expect(mockPresentError).toHaveBeenCalledWith(expect.any(Error), "account.delete.err"));
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it("shows a wrong password inline and keeps the account", async () => {
    const { ApiError } = await import("@/api/ApiError");
    mockDeleteAccount.mockRejectedValueOnce(new ApiError("nope", { code: "REAUTH_FAILED", status: 403 }));
    render(<AccountPage />);
    fireEvent.click(screen.getByRole("button", { name: "account.delete.btn" }));
    fireEvent.change(screen.getByPlaceholderText("ada@example.com"), { target: { value: "ada@example.com" } });
    fireEvent.change(screen.getByLabelText("account.delete.reauth.password"), { target: { value: "wrong" } });
    fireEvent.click(screen.getByRole("button", { name: "account.delete.modal.cta" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("account.delete.reauth.err.password");
    expect(mockPresentError).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it("asks a passwordless account with a verified email for an emailed code", async () => {
    currentUser = { ...USER, passwordSet: false };
    mockSendReauthCode.mockResolvedValue({ sent: true });
    mockDeleteAccount.mockResolvedValue(undefined);
    render(<AccountPage />);
    fireEvent.click(screen.getByRole("button", { name: "account.delete.btn" }));
    expect(screen.queryByLabelText("account.delete.reauth.password")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "account.delete.reauth.send" }));
    await waitFor(() => expect(mockSendReauthCode).toHaveBeenCalledTimes(1));

    fireEvent.change(screen.getByPlaceholderText("ada@example.com"), { target: { value: "ada@example.com" } });
    const confirmBtn = screen.getByRole("button", { name: "account.delete.modal.cta" });
    fireEvent.change(screen.getByLabelText("account.delete.reauth.code"), { target: { value: "12 34" } });
    expect(confirmBtn).toBeDisabled();
    fireEvent.change(screen.getByLabelText("account.delete.reauth.code"), { target: { value: "123456" } });
    expect(confirmBtn).not.toBeDisabled();
    fireEvent.click(confirmBtn);
    await waitFor(() => expect(mockDeleteAccount).toHaveBeenCalledWith({ code: "123456" }));
  });

  it("sends a GitHub-only account through GitHub, then reopens the dialog with the code it brings back", async () => {
    currentUser = { ...USER, email: null, emailVerified: false, passwordSet: false, githubLinked: true };
    mockStartGithubReauth.mockResolvedValue({ url: "https://github.com/login/oauth/authorize?x=1" });
    const assign = vi.fn();
    const original = window.location;
    Object.defineProperty(window, "location", { configurable: true, value: { ...original, assign } });
    try {
      const { unmount } = render(<AccountPage />);
      fireEvent.click(screen.getByRole("button", { name: "account.delete.btn" }));
      fireEvent.click(screen.getByRole("button", { name: "account.delete.reauth.github" }));
      await waitFor(() => expect(assign).toHaveBeenCalledWith("https://github.com/login/oauth/authorize?x=1"));
      unmount();
    } finally {
      Object.defineProperty(window, "location", { configurable: true, value: original });
    }

    // Back from GitHub: the dialog opens on its own, holding the one-time code.
    mockDeleteAccount.mockResolvedValue(undefined);
    searchParams = new URLSearchParams("githubReauth=gh-code-1");
    render(<AccountPage />);
    expect(await screen.findByText("account.delete.reauth.githubDone")).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText("ada"), { target: { value: "ada" } });
    fireEvent.click(screen.getByRole("button", { name: "account.delete.modal.cta" }));
    await waitFor(() => expect(mockDeleteAccount).toHaveBeenCalledWith({ github_code: "gh-code-1" }));
  });

  it("tells a GitHub-only account in the desktop app to delete on the web", () => {
    (window as any).electronAPI = { isElectron: true };
    currentUser = { ...USER, email: null, emailVerified: false, passwordSet: false, githubLinked: true };
    render(<AccountPage />);
    fireEvent.click(screen.getByRole("button", { name: "account.delete.btn" }));
    expect(screen.getByText("account.delete.reauth.githubDesktop")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "account.delete.reauth.github" })).not.toBeInTheDocument();
  });
});

describe("AccountPage — email binding", () => {
  it("offers Bind email when no email is bound", () => {
    currentUser = { ...USER, email: null, emailVerified: false };
    render(<AccountPage />);
    expect(screen.getByText("account.email.none")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "account.email.bind" }));
    expect(screen.getByRole("dialog", { name: "account.emailCode.bindTitle" })).toBeInTheDocument();
  });

  it("shows a pending email with Verify, which opens the dialog prefilled", () => {
    currentUser = { ...USER, emailVerified: false };
    render(<AccountPage />);
    expect(screen.getByText("account.email.pending")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "account.email.unbind" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "account.email.verifyNow" }));
    expect(screen.getByRole("dialog", { name: "account.emailCode.verifyTitle" })).toBeInTheDocument();
    expect(screen.getByLabelText("account.emailCode.emailLabel")).toHaveValue("ada@example.com");
  });

  it("changes a verified email with a code and shows the changed toast", async () => {
    mockSendEmailCode.mockResolvedValue({ expiresIn: 600, resendAfter: 60 });
    mockVerifyEmailCode.mockResolvedValue(undefined);
    render(<AccountPage />);
    expect(screen.getByText("account.email.verified")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "account.email.change" }));
    fireEvent.change(screen.getByLabelText("account.emailCode.emailLabel"), { target: { value: "new@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "account.emailCode.send" }));
    await waitFor(() => expect(mockSendEmailCode).toHaveBeenCalledWith("new@example.com"));
    fireEvent.change(await screen.findByLabelText("account.emailCode.codeLabel"), { target: { value: "123456" } });
    await waitFor(() => expect(mockVerifyEmailCode).toHaveBeenCalledWith("new@example.com", "123456"));
    await waitFor(() => expect(mockToastSuccess).toHaveBeenCalledWith("account.emailCode.changed"));
  });

  it("unbinds a verified email only after confirming", async () => {
    mockUnbindIdentity.mockResolvedValue(undefined);
    render(<AccountPage />);
    fireEvent.click(screen.getByRole("button", { name: "account.email.unbind" }));
    expect(mockUnbindIdentity).not.toHaveBeenCalled();
    const dialog = screen.getByRole("alertdialog", { name: "account.email.unbind" });
    fireEvent.click(within(dialog).getByRole("button", { name: "account.email.unbind" }));
    await waitFor(() => expect(mockUnbindIdentity).toHaveBeenCalledWith("email"));
    await waitFor(() => expect(mockToastSuccess).toHaveBeenCalledWith("account.email.unbind.success"));
  });

  it("won't unbind the email of an account with no password", () => {
    currentUser = { ...USER, passwordSet: false };
    render(<AccountPage />);
    expect(screen.getByRole("button", { name: "account.email.unbind" })).toBeDisabled();
    expect(screen.getByText("account.email.unbind.needPassword")).toBeInTheDocument();
  });

  it("opens the verify dialog from ?verify=email and clears the parameter", async () => {
    currentUser = { ...USER, emailVerified: false };
    searchParams = new URLSearchParams("verify=email");
    render(<AccountPage />);
    expect(await screen.findByRole("dialog", { name: "account.emailCode.verifyTitle" })).toBeInTheDocument();
    expect(mockSetSearchParams).toHaveBeenCalled();
    expect(mockSetSearchParams.mock.calls[0][0].get("verify")).toBeNull();
  });

  it("is read-only on desktop with a link to manage it on the web", () => {
    (window as any).electronAPI = { isElectron: true };
    render(<AccountPage />);
    expect(screen.queryByRole("button", { name: "account.email.change" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "account.email.unbind" })).not.toBeInTheDocument();
    const link = screen.getByRole("link", { name: "account.bindings.manageOnWeb" });
    expect(link).toHaveAttribute("href", "https://web.lumoryxr.com/#/account");
    expect(link).toHaveAttribute("target", "_blank");
    expect(screen.getByText("account.bindings.desktopHint")).toBeInTheDocument();
  });
});

describe("AccountPage — GitHub binding", () => {
  it("offers Connect GitHub and sends the browser to GitHub", async () => {
    mockStartGithubLink.mockResolvedValue("https://github.com/login/oauth/authorize?state=s");
    const assign = vi.fn();
    const realLocation = window.location;
    Object.defineProperty(window, "location", { configurable: true, value: { ...realLocation, assign } });
    render(<AccountPage />);
    fireEvent.click(await screen.findByRole("button", { name: "account.github.connect" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("https://github.com/login/oauth/authorize?state=s"));
    Object.defineProperty(window, "location", { configurable: true, value: realLocation });
  });

  it("hides the row when GitHub login is off and nothing is bound", async () => {
    mockGetGithubConfig.mockResolvedValue({ githubEnabled: false });
    render(<AccountPage />);
    await waitFor(() => expect(mockGetGithubConfig).toHaveBeenCalled());
    expect(screen.queryByText("account.github.label")).not.toBeInTheDocument();
  });

  it("shows the bound login and unbinds after confirming", async () => {
    currentUser = { ...USER, githubLinked: true };
    mockUnbindIdentity.mockResolvedValue(undefined);
    render(<AccountPage />);
    expect(await screen.findByText("@octoada")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "account.github.unbind" }));
    const dialog = screen.getByRole("alertdialog", { name: "account.github.unbind" });
    fireEvent.click(within(dialog).getByRole("button", { name: "account.github.unbind" }));
    await waitFor(() => expect(mockUnbindIdentity).toHaveBeenCalledWith("github"));
  });

  it("won't unbind GitHub from an account with no password, and offers Set password", async () => {
    currentUser = { ...USER, githubLinked: true, passwordSet: false };
    render(<AccountPage />);
    expect(await screen.findByRole("button", { name: "account.github.unbind" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "account.changePass" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "account.setPass" }));
    expect(screen.getByRole("dialog", { name: "account.setPass.title" })).toBeInTheDocument();
  });

  it("claims ?githubLink=<code> once and clears it", async () => {
    mockFinishGithubLink.mockResolvedValue(undefined);
    searchParams = new URLSearchParams("githubLink=abc123");
    render(<AccountPage />);
    await waitFor(() => expect(mockFinishGithubLink).toHaveBeenCalledWith("abc123"));
    await waitFor(() => expect(mockToastSuccess).toHaveBeenCalledWith("account.github.linkedToast"));
    expect(mockFinishGithubLink).toHaveBeenCalledTimes(1);
    expect(mockSetSearchParams.mock.calls[0][0].get("githubLink")).toBeNull();
  });

  it("explains a GitHub account bound elsewhere", async () => {
    const { ApiError } = await import("@/api/ApiError");
    mockFinishGithubLink.mockRejectedValue(new ApiError("taken", { code: "GITHUB_ALREADY_LINKED", status: 409 }));
    searchParams = new URLSearchParams("githubLink=abc123");
    render(<AccountPage />);
    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith("account.github.err.taken"));
  });

  it("reports ?githubLink=error without calling the server", async () => {
    searchParams = new URLSearchParams("githubLink=error");
    render(<AccountPage />);
    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith("account.github.err.failed"));
    expect(mockFinishGithubLink).not.toHaveBeenCalled();
  });

  it("is read-only on desktop", async () => {
    (window as any).electronAPI = { isElectron: true };
    currentUser = { ...USER, githubLinked: true };
    render(<AccountPage />);
    expect(await screen.findByText("account.github.linked")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "account.github.unbind" })).not.toBeInTheDocument();
  });
});

describe("AccountPage — recovery code", () => {
  it("regenerates the recovery code and shows it once in a modal", async () => {
    mockRegenerate.mockResolvedValue("LUMO-ABCD-EFGH-JKMN-PQRS");
    render(<AccountPage />);
    fireEvent.click(screen.getByRole("button", { name: "account.recovery.regen" }));
    await waitFor(() => expect(mockRegenerate).toHaveBeenCalledTimes(1));
    expect(await screen.findByTestId("recovery-code")).toHaveTextContent("LUMO-ABCD-EFGH-JKMN-PQRS");
  });
});
