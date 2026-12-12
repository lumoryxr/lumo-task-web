import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useT } from "@/i18n/useT";
import { selectIsSignedIn, useAuthStore } from "@/store/useAuthStore";

const DISMISS_KEY = "lumo.verifyBanner.dismissed";

/**
 * A soft nudge at the top of the app while the account has an email that was
 * typed under the old link flow but never proved. Such an address can't be used
 * to reset the password until it is verified with a code on the Account page,
 * which "Verify" opens. Dismissable for the browser session; never shown in the
 * desktop app, where bindings are managed on the web.
 */
export function VerifyEmailBanner() {
  const t = useT();
  const navigate = useNavigate();
  const isSignedIn = useAuthStore(selectIsSignedIn);
  const user = useAuthStore((s) => s.user);

  // Dismissed for this browser session only — it returns next session until verified.
  const [dismissed, setDismissed] = useState(() => {
    try {
      return sessionStorage.getItem(DISMISS_KEY) === "1";
    } catch {
      return false;
    }
  });

  const isDesktop = typeof window !== "undefined" && Boolean(window.electronAPI?.isElectron);
  // Only nudge a signed-in account whose email is bound but not proved. A
  // username-only account (no email) is never nudged — email is optional.
  if (!isSignedIn || isDesktop || !user.email || user.emailVerified !== false || dismissed) return null;

  function dismiss() {
    try {
      sessionStorage.setItem(DISMISS_KEY, "1");
    } catch {
      /* sessionStorage unavailable — dismiss for this render only */
    }
    setDismissed(true);
  }

  return (
    <div
      role="status"
      className="flex items-center gap-3 px-5 py-2.5 text-[12.5px] border-b"
      style={{
        background: "var(--accent-fog)",
        borderColor: "var(--accent-edge)",
        color: "var(--text-primary)",
      }}
    >
      <span className="flex-1 min-w-0">{t("banner.verify.text").replace("{email}", user.email)}</span>
      <button
        type="button"
        className="btn btn-secondary"
        style={{ height: 28, padding: "0 12px", fontSize: 12 }}
        onClick={() => navigate("/account?verify=email")}
      >
        {t("banner.verify.action")}
      </button>
      <button
        type="button"
        className="text-text-muted hover:text-text-primary"
        onClick={dismiss}
        aria-label={t("banner.verify.dismiss")}
        style={{ lineHeight: 1, fontSize: 16 }}
      >
        ×
      </button>
    </div>
  );
}
