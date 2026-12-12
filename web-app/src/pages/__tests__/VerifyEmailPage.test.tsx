import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { VerifyEmailPage } from "../VerifyEmailPage";

vi.mock("@/i18n/useT", () => ({ useT: () => (k: string) => k, t: (k: string) => k }));
vi.mock("@/components/AuthShell", () => ({
  AuthShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

const h = vi.hoisted(() => ({ local: false }));
vi.mock("@/store/useAuthStore", () => ({
  useAuthStore: (sel: (s: { user: { local: boolean; id: string } }) => unknown) =>
    sel({ user: { local: h.local, id: h.local ? "local" : "u_1" } }),
  selectIsSignedIn: (s: { user: { local: boolean; id: string } }) => !s.user.local && s.user.id !== "local",
}));

const mockNavigate = vi.fn();
vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual("react-router-dom");
  return { ...actual, useNavigate: () => mockNavigate };
});

beforeEach(() => {
  vi.clearAllMocks();
  h.local = false;
});

describe("VerifyEmailPage (old links)", () => {
  it("explains that links were replaced by codes and opens Account to verify", () => {
    render(<VerifyEmailPage />);
    expect(screen.getByText("auth.verify.retired.title")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "auth.verify.retired.cta" }));
    expect(mockNavigate).toHaveBeenCalledWith("/account?verify=email");
  });

  it("sends a signed-out visitor to sign in", () => {
    h.local = true;
    render(<VerifyEmailPage />);
    fireEvent.click(screen.getByRole("button", { name: "auth.login.btn" }));
    expect(mockNavigate).toHaveBeenCalledWith("/login");
  });
});
