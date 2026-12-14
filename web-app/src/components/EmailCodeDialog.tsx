import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useT } from "@/i18n/useT";
import { useAuthStore } from "@/store/useAuthStore";
import { useModalA11y } from "@/hooks/useModalA11y";
import { ApiError } from "@/api/ApiError";
import { presentError } from "@/lib/presentError";

export type EmailCodeMode = "bind" | "change" | "verify";

/** Error codes the dialog explains inline, mapped to their i18n keys. */
const INLINE_ERRORS: Record<string, string> = {
  EMAIL_TAKEN: "account.emailCode.err.taken",
  EMAIL_UNCHANGED: "account.emailCode.err.unchanged",
  EMAIL_DISPOSABLE: "account.emailCode.err.disposable",
  CODE_SEND_LIMITED: "account.emailCode.err.limited",
  RATE_LIMITED: "account.emailCode.err.limited",
  EMAIL_UNAVAILABLE: "account.emailCode.err.unavailable",
  INVALID_CODE: "account.emailCode.err.invalid",
  CODE_EXPIRED: "account.emailCode.err.expired",
};

/**
 * Bind, change or verify the account email with a 6-digit code, in two steps:
 *   1. enter the address → "Send code" emails a code to it;
 *   2. enter the code → the address is bound (the code input also submits on
 *      its own once all 6 digits are in).
 * "Resend" waits out the server's cooldown with a visible countdown.
 */
export function EmailCodeDialog({
  open,
  mode,
  initialEmail = "",
  onClose,
  onDone,
}: {
  open: boolean;
  mode: EmailCodeMode;
  /** Prefills the address (the pending email, when verifying it). */
  initialEmail?: string;
  onClose: () => void;
  /** Called once the address is bound. */
  onDone: (mode: EmailCodeMode) => void;
}) {
  const t = useT();
  const sendEmailCode = useAuthStore((s) => s.sendEmailCode);
  const verifyEmailCode = useAuthStore((s) => s.verifyEmailCode);

  const [step, setStep] = useState<"email" | "code">("email");
  const [email, setEmail] = useState(initialEmail);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resendIn, setResendIn] = useState(0);

  // Start fresh every time the dialog opens.
  useEffect(() => {
    if (!open) return;
    setStep("email");
    setEmail(initialEmail);
    setCode("");
    setError(null);
    setBusy(false);
  }, [open, initialEmail]);

  // Tick the resend countdown down once a second.
  useEffect(() => {
    if (resendIn <= 0) return;
    const id = window.setTimeout(() => setResendIn((n) => Math.max(0, n - 1)), 1000);
    return () => window.clearTimeout(id);
  }, [resendIn]);

  const close = () => {
    if (busy) return;
    onClose();
  };
  const dialogRef = useModalA11y<HTMLFormElement>(close, open);

  if (!open) return null;

  function explain(err: unknown, fallbackKey: string) {
    if (err instanceof ApiError && err.code && INLINE_ERRORS[err.code]) {
      setError(t(INLINE_ERRORS[err.code]));
    } else if (err instanceof ApiError && err.fields?.length) {
      setError(err.fields[0].message);
    } else {
      presentError(err, fallbackKey);
    }
  }

  async function send() {
    const address = email.trim();
    if (!address || busy || (step === "code" && resendIn > 0)) return;
    setBusy(true);
    setError(null);
    try {
      const res = await sendEmailCode(address);
      setResendIn(res.resendAfter);
      setCode("");
      setStep("code");
    } catch (err) {
      explain(err, "account.emailCode.err.send");
    } finally {
      setBusy(false);
    }
  }

  async function verify(value = code) {
    if (value.length !== 6 || busy) return;
    setBusy(true);
    setError(null);
    try {
      await verifyEmailCode(email.trim(), value);
      onDone(mode);
    } catch (err) {
      explain(err, "account.emailCode.err.verify");
      setCode("");
    } finally {
      setBusy(false);
    }
  }

  function onCodeChange(raw: string) {
    const digits = raw.replace(/\D/g, "").slice(0, 6);
    setCode(digits);
    if (digits.length === 6) void verify(digits);
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (step === "email") void send();
    else void verify();
  }

  const title =
    mode === "change"
      ? t("account.emailCode.changeTitle")
      : mode === "verify"
        ? t("account.emailCode.verifyTitle")
        : t("account.emailCode.bindTitle");

  return createPortal(
    <div
      style={{
        position: "fixed", inset: 0, zIndex: 300,
        display: "flex", alignItems: "center", justifyContent: "center",
        background: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)", padding: 16,
      }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-label={title}
        ref={dialogRef}
        tabIndex={-1}
        onSubmit={submit}
        style={{
          background: "var(--bg-elevated)",
          border: "1px solid var(--border-default)",
          borderRadius: "var(--radius-lg)",
          boxShadow: "var(--shadow-lifted)",
          width: 420, maxWidth: "calc(100vw - 32px)",
        }}
      >
        <div style={{ padding: "20px 20px 16px" }}>
          <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600, color: "var(--text-primary)" }}>{title}</h2>

          {step === "email" ? (
            <>
              <p style={{ margin: "10px 0 0", fontSize: 13, lineHeight: 1.5, color: "var(--text-secondary)" }}>
                {mode === "change" ? t("account.emailCode.changeBody") : t("account.emailCode.body")}
              </p>
              <label
                htmlFor="email-code-address"
                style={{ display: "block", margin: "16px 0 6px", fontSize: 12, color: "var(--text-muted)" }}
              >
                {t("account.emailCode.emailLabel")}
              </label>
              <input
                id="email-code-address"
                type="email"
                autoComplete="email"
                autoFocus
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                disabled={busy}
                className="input"
                style={{ width: "100%" }}
              />
            </>
          ) : (
            <>
              <p style={{ margin: "10px 0 0", fontSize: 13, lineHeight: 1.5, color: "var(--text-secondary)" }}>
                {t("account.emailCode.sentTo").replace("{email}", email.trim())}
              </p>
              <label
                htmlFor="email-code-input"
                style={{ display: "block", margin: "16px 0 6px", fontSize: 12, color: "var(--text-muted)" }}
              >
                {t("account.emailCode.codeLabel")}
              </label>
              <input
                id="email-code-input"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                autoFocus
                maxLength={6}
                value={code}
                onChange={(e) => onCodeChange(e.target.value)}
                placeholder="123456"
                disabled={busy}
                className="input"
                style={{ width: "100%", fontSize: 20, letterSpacing: "0.4em", textAlign: "center" }}
              />
              <div className="flex items-center justify-between mt-2 text-[12px]">
                <button
                  type="button"
                  className="text-text-muted hover:text-text-primary"
                  onClick={() => {
                    // The cooldown is per address, so another address can be sent to at once.
                    setStep("email");
                    setResendIn(0);
                    setError(null);
                  }}
                  disabled={busy}
                >
                  {t("account.emailCode.back")}
                </button>
                <button
                  type="button"
                  className="hover:text-text-primary"
                  style={{ color: resendIn > 0 ? "var(--text-faint)" : "var(--accent-primary)" }}
                  onClick={() => void send()}
                  disabled={busy || resendIn > 0}
                >
                  {resendIn > 0
                    ? t("account.emailCode.resendIn").replace("{n}", String(resendIn))
                    : t("account.emailCode.resend")}
                </button>
              </div>
            </>
          )}

          {error && (
            <span role="alert" className="block text-[11px] mt-2" style={{ color: "var(--status-urgent)" }}>
              {error}
            </span>
          )}
        </div>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, padding: "0 20px 20px" }}>
          <button type="button" className="btn btn-secondary" onClick={close} disabled={busy}>
            {t("common.cancel")}
          </button>
          {step === "email" ? (
            <button
              type="submit"
              className="btn btn-primary"
              disabled={!email.trim() || busy}
              aria-busy={busy}
            >
              {busy ? t("account.emailCode.sending") : t("account.emailCode.send")}
            </button>
          ) : (
            <button type="submit" className="btn btn-primary" disabled={code.length !== 6 || busy} aria-busy={busy}>
              {busy ? t("account.emailCode.verifying") : t("account.emailCode.verify")}
            </button>
          )}
        </div>
      </form>
    </div>,
    document.body,
  );
}
