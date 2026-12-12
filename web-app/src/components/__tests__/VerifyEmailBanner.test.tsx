import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { VerifyEmailBanner } from "../VerifyEmailBanner";

vi.mock("@/i18n/useT", () => ({ useT: () => (k: string) => k, t: (k: string) => k }));

const mockNavigate = vi.fn();
vi.mock("react-router-dom", () => ({ useNavigate: () => mockNavigate }));

const h = vi.hoisted(() => ({
  signedIn: true,
  emailVerified: false as boolean | undefined,
  email: "ada@example.com" as string | null,
}));
vi.mock("@/store/useAuthStore", () => ({
  selectIsSignedIn: () => h.signedIn,
  useAuthStore: (sel: (s: any) => unknown) => sel({ user: { email: h.email, emailVerified: h.emailVerified } }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  h.signedIn = true;
  h.emailVerified = false;
  h.email = "ada@example.com";
  try { sessionStorage.clear(); } catch { /* ignore */ }
});

afterEach(() => {
  delete (window as any).electronAPI;
});

describe("VerifyEmailBanner", () => {
  it("names the unverified address and opens Account to verify it", () => {
    render(<VerifyEmailBanner />);
    expect(screen.getByRole("status")).toHaveTextContent("banner.verify.text");
    fireEvent.click(screen.getByRole("button", { name: "banner.verify.action" }));
    expect(mockNavigate).toHaveBeenCalledWith("/account?verify=email");
  });

  it("renders nothing when the email is already verified", () => {
    h.emailVerified = true;
    const { container } = render(<VerifyEmailBanner />);
    expect(container).toBeEmptyDOMElement();
  });

  it("renders nothing when signed out", () => {
    h.signedIn = false;
    const { container } = render(<VerifyEmailBanner />);
    expect(container).toBeEmptyDOMElement();
  });

  it("renders nothing for a username-only account with no email bound", () => {
    h.email = null;
    const { container } = render(<VerifyEmailBanner />);
    expect(container).toBeEmptyDOMElement();
  });

  it("renders nothing in the desktop app, where bindings are managed on the web", () => {
    (window as any).electronAPI = { isElectron: true };
    const { container } = render(<VerifyEmailBanner />);
    expect(container).toBeEmptyDOMElement();
  });

  it("can be dismissed for the session", () => {
    render(<VerifyEmailBanner />);
    fireEvent.click(screen.getByRole("button", { name: "banner.verify.dismiss" }));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});
