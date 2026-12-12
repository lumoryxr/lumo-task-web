import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { EmailCodeDialog } from "../EmailCodeDialog";
import { ApiError } from "@/api/ApiError";

vi.mock("@/i18n/useT", () => ({ useT: () => (k: string) => k, t: (k: string) => k }));
vi.mock("@/hooks/useModalA11y", () => ({ useModalA11y: () => ({ current: null }) }));

const mockPresentError = vi.fn();
vi.mock("@/lib/presentError", () => ({
  presentError: (...a: unknown[]) => mockPresentError(...a),
}));

const mockSend = vi.fn();
const mockVerify = vi.fn();
vi.mock("@/store/useAuthStore", () => ({
  useAuthStore: (sel: (s: any) => unknown) => sel({ sendEmailCode: mockSend, verifyEmailCode: mockVerify }),
}));

function setup(props: Partial<Parameters<typeof EmailCodeDialog>[0]> = {}) {
  const onClose = vi.fn();
  const onDone = vi.fn();
  render(<EmailCodeDialog open mode="bind" onClose={onClose} onDone={onDone} {...props} />);
  return { onClose, onDone };
}

async function sendTo(address: string) {
  fireEvent.change(screen.getByLabelText("account.emailCode.emailLabel"), { target: { value: address } });
  fireEvent.click(screen.getByRole("button", { name: "account.emailCode.send" }));
  return screen.findByLabelText("account.emailCode.codeLabel");
}

beforeEach(() => {
  vi.clearAllMocks();
  mockSend.mockResolvedValue({ expiresIn: 600, resendAfter: 60 });
  mockVerify.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("EmailCodeDialog", () => {
  it("renders nothing while closed", () => {
    render(<EmailCodeDialog open={false} mode="bind" onClose={vi.fn()} onDone={vi.fn()} />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("titles itself by mode", () => {
    setup({ mode: "change" });
    expect(screen.getByRole("dialog", { name: "account.emailCode.changeTitle" })).toBeInTheDocument();
    expect(screen.getByText("account.emailCode.changeBody")).toBeInTheDocument();
  });

  it("sends a code, then binds once all 6 digits are typed", async () => {
    const { onDone } = setup();
    const codeInput = await sendTo(" new@example.com ");
    expect(mockSend).toHaveBeenCalledWith("new@example.com");
    expect(screen.getByText("account.emailCode.sentTo")).toBeInTheDocument();

    // Non-digits are dropped; 6 digits submit on their own.
    fireEvent.change(codeInput, { target: { value: "12a34" } });
    expect(codeInput).toHaveValue("1234");
    expect(mockVerify).not.toHaveBeenCalled();
    fireEvent.change(codeInput, { target: { value: "123456" } });
    await waitFor(() => expect(mockVerify).toHaveBeenCalledWith("new@example.com", "123456"));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith("bind"));
  });

  it("prefills the pending address when verifying", () => {
    setup({ mode: "verify", initialEmail: "ada@example.com" });
    expect(screen.getByLabelText("account.emailCode.emailLabel")).toHaveValue("ada@example.com");
  });

  it("explains a taken address inline and stays on the first step", async () => {
    mockSend.mockRejectedValueOnce(new ApiError("taken", { code: "EMAIL_TAKEN", status: 409 }));
    setup();
    fireEvent.change(screen.getByLabelText("account.emailCode.emailLabel"), { target: { value: "dupe@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "account.emailCode.send" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("account.emailCode.err.taken");
    expect(screen.queryByLabelText("account.emailCode.codeLabel")).not.toBeInTheDocument();
    expect(mockPresentError).not.toHaveBeenCalled();
  });

  it("shows the server's tries-left message for a wrong code and clears the input", async () => {
    mockVerify.mockRejectedValueOnce(
      new ApiError("bad", { code: "INVALID_CODE", status: 400, fields: [{ path: "code", message: "4 tries left." }] }),
    );
    const { onDone } = setup();
    const codeInput = await sendTo("new@example.com");
    fireEvent.change(codeInput, { target: { value: "000000" } });
    // INVALID_CODE has its own message; the generic one wins over the field text.
    expect(await screen.findByRole("alert")).toHaveTextContent("account.emailCode.err.invalid");
    expect(codeInput).toHaveValue("");
    expect(onDone).not.toHaveBeenCalled();
  });

  it("hands unknown failures to presentError", async () => {
    mockSend.mockRejectedValueOnce(new Error("network"));
    setup();
    fireEvent.change(screen.getByLabelText("account.emailCode.emailLabel"), { target: { value: "a@b.co" } });
    fireEvent.click(screen.getByRole("button", { name: "account.emailCode.send" }));
    await waitFor(() =>
      expect(mockPresentError).toHaveBeenCalledWith(expect.any(Error), "account.emailCode.err.send"),
    );
  });

  it("counts down before a code can be resent", async () => {
    mockSend.mockResolvedValue({ expiresIn: 600, resendAfter: 2 });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    setup();
    await sendTo("new@example.com");
    const resend = screen.getByRole("button", { name: "account.emailCode.resendIn" });
    expect(resend).toBeDisabled();
    await act(async () => { vi.advanceTimersByTime(1000); });
    await act(async () => { vi.advanceTimersByTime(1000); });
    vi.useRealTimers();
    const ready = screen.getByRole("button", { name: "account.emailCode.resend" });
    expect(ready).not.toBeDisabled();
    fireEvent.click(ready);
    await waitFor(() => expect(mockSend).toHaveBeenCalledTimes(2));
  });

  it("goes back to the address step to use another address", async () => {
    setup();
    await sendTo("new@example.com");
    fireEvent.click(screen.getByRole("button", { name: "account.emailCode.back" }));
    expect(screen.getByLabelText("account.emailCode.emailLabel")).toHaveValue("new@example.com");
  });

  it("closes from Cancel", () => {
    const { onClose } = setup();
    fireEvent.click(screen.getByRole("button", { name: "common.cancel" }));
    expect(onClose).toHaveBeenCalled();
  });
});
