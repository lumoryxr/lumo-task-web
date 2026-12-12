import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { SetPasswordDialog } from "../SetPasswordDialog";

vi.mock("@/i18n/useT", () => ({ useT: () => (k: string) => k, t: (k: string) => k }));
vi.mock("@/hooks/useModalA11y", () => ({ useModalA11y: () => ({ current: null }) }));

const mockPresentError = vi.fn();
vi.mock("@/lib/presentError", () => ({ presentError: (...a: unknown[]) => mockPresentError(...a) }));

const mockSetPassword = vi.fn();
vi.mock("@/store/useAuthStore", () => ({
  useAuthStore: (sel: (s: any) => unknown) => sel({ setPassword: mockSetPassword }),
}));

function setup() {
  const onClose = vi.fn();
  const onMakeCode = vi.fn();
  render(<SetPasswordDialog open onClose={onClose} onMakeCode={onMakeCode} />);
  return { onClose, onMakeCode };
}

function fill(next: string, confirm: string) {
  fireEvent.change(screen.getByLabelText("account.changePass.new"), { target: { value: next } });
  fireEvent.change(screen.getByLabelText("account.changePass.confirm"), { target: { value: confirm } });
  fireEvent.click(screen.getByRole("button", { name: "account.setPass.save" }));
}

beforeEach(() => {
  vi.clearAllMocks();
  mockSetPassword.mockResolvedValue(undefined);
});

describe("SetPasswordDialog", () => {
  it("renders nothing while closed", () => {
    render(<SetPasswordDialog open={false} onClose={vi.fn()} onMakeCode={vi.fn()} />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("checks the password rule before calling the server", () => {
    setup();
    fill("abc12345", "abc12346");
    expect(screen.getByRole("alert")).toHaveTextContent("account.changePass.err.mismatch");
    fill("short1", "short1");
    expect(screen.getByRole("alert")).toHaveTextContent("account.changePass.err.short");
    fill("lettersonly", "lettersonly");
    expect(screen.getByRole("alert")).toHaveTextContent("account.changePass.err.weak");
    expect(mockSetPassword).not.toHaveBeenCalled();
  });

  it("sets the password, then offers a new recovery code", async () => {
    const { onMakeCode, onClose } = setup();
    fill("goodpass1", "goodpass1");
    await waitFor(() => expect(mockSetPassword).toHaveBeenCalledWith("goodpass1"));
    expect(await screen.findByRole("dialog", { name: "account.setPass.done.title" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "account.setPass.done.makeCode" }));
    expect(onMakeCode).toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("lets the recovery code wait", async () => {
    const { onMakeCode, onClose } = setup();
    fill("goodpass1", "goodpass1");
    fireEvent.click(await screen.findByRole("button", { name: "account.setPass.done.later" }));
    expect(onClose).toHaveBeenCalled();
    expect(onMakeCode).not.toHaveBeenCalled();
  });

  it("reports a server failure and stays on the form", async () => {
    mockSetPassword.mockRejectedValueOnce(new Error("boom"));
    setup();
    fill("goodpass1", "goodpass1");
    await waitFor(() => expect(mockPresentError).toHaveBeenCalledWith(expect.any(Error), "account.setPass.err"));
    expect(screen.getByRole("button", { name: "account.setPass.save" })).toBeInTheDocument();
  });
});
