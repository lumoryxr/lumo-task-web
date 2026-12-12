import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useT } from "@/i18n/useT";
import { useAuthStore } from "@/store/useAuthStore";
import { useModalA11y } from "@/hooks/useModalA11y";
import { presentError } from "@/lib/presentError";

/**
 * First password for an account made with GitHub (it has none its owner knows).
 * Two steps:
 *   1. new password + confirm, checked against the same rule as sign-up;
 *   2. "Password set" — the recovery code made at GitHub sign-up was never
 *      shown, so it offers to make a new one (`onMakeCode`) or leave it for later.
 */
export function SetPasswordDialog({
  open,
  onClose,
  onMakeCode,
}: {
  open: boolean;
  onClose: () => void;
  /** Make and show a new recovery code (the parent owns that modal). */
  onMakeCode: () => void;
}) {
  const t = useT();
  const setPassword = useAuthStore((s) => s.setPassword);
  const [step, setStep] = useState<"form" | "done">("form");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setStep("form");
    setNext("");
    setConfirm("");
    setError(null);
    setBusy(false);
  }, [open]);

  const close = () => {
    if (busy) return;
    onClose();
  };
  const dialogRef = useModalA11y<HTMLFormElement>(close, open);

  if (!open) return null;

  function problem(): string | null {
    if (!next || !confirm) return t("account.changePass.err.empty");
    if (next !== confirm) return t("account.changePass.err.mismatch");
    if (next.length < 8) return t("account.changePass.err.short");
    if (!(/[A-Za-z]/.test(next) && /\d/.test(next))) return t("account.changePass.err.weak");
    return null;
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (step === "done") {
      onMakeCode();
      return;
    }
    const why = problem();
    if (why) {
      setError(why);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await setPassword(next);
      setStep("done");
    } catch (err) {
      presentError(err, "account.setPass.err");
    } finally {
      setBusy(false);
    }
  }

  const title = step === "done" ? t("account.setPass.done.title") : t("account.setPass.title");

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
          {step === "form" ? (
            <>
              <p style={{ margin: "10px 0 0", fontSize: 13, lineHeight: 1.5, color: "var(--text-secondary)" }}>
                {t("account.setPass.desc")}
              </p>
              <label
                htmlFor="set-pass-new"
                style={{ display: "block", margin: "16px 0 6px", fontSize: 12, color: "var(--text-muted)" }}
              >
                {t("account.changePass.new")}
              </label>
              <input
                id="set-pass-new"
                type="password"
                autoComplete="new-password"
                autoFocus
                value={next}
                onChange={(e) => setNext(e.target.value)}
                disabled={busy}
                className="input"
                style={{ width: "100%" }}
              />
              <label
                htmlFor="set-pass-confirm"
                style={{ display: "block", margin: "12px 0 6px", fontSize: 12, color: "var(--text-muted)" }}
              >
                {t("account.changePass.confirm")}
              </label>
              <input
                id="set-pass-confirm"
                type="password"
                autoComplete="new-password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                disabled={busy}
                className="input"
                style={{ width: "100%" }}
              />
              {error && (
                <span role="alert" className="block text-[11px] mt-2" style={{ color: "var(--status-urgent)" }}>
                  {error}
                </span>
              )}
            </>
          ) : (
            <p style={{ margin: "10px 0 0", fontSize: 13, lineHeight: 1.5, color: "var(--text-secondary)" }}>
              {t("account.setPass.done.body")}
            </p>
          )}
        </div>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, padding: "0 20px 20px" }}>
          <button type="button" className="btn btn-secondary" onClick={close} disabled={busy}>
            {step === "done" ? t("account.setPass.done.later") : t("common.cancel")}
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy} aria-busy={busy}>
            {step === "done"
              ? t("account.setPass.done.makeCode")
              : busy
                ? t("account.setPass.saving")
                : t("account.setPass.save")}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
