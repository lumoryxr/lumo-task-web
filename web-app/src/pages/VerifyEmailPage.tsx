import { useNavigate } from "react-router-dom";
import { AuthShell } from "@/components/AuthShell";
import { useT } from "@/i18n/useT";
import { selectIsSignedIn, useAuthStore } from "@/store/useAuthStore";

/**
 * /verify-email — where old email-verification links land.
 *
 * Emails are now bound with a 6-digit code on the Account page, so a link from
 * an older email verifies nothing. The backend redirects such links here with
 * `?status=retired`; this page explains the change and points to Account (or
 * to sign-in when the link is opened on a device with no session).
 */
export function VerifyEmailPage() {
  const t = useT();
  const navigate = useNavigate();
  const isSignedIn = useAuthStore(selectIsSignedIn);

  return (
    <AuthShell>
      <div className="flex flex-col items-center gap-3 text-center">
        <div className="text-[15px] font-semibold text-text-primary">{t("auth.verify.retired.title")}</div>
        <div className="text-[12.5px] text-text-secondary leading-relaxed">{t("auth.verify.retired.body")}</div>
        <button
          type="button"
          className="btn btn-primary mt-1"
          onClick={() => navigate(isSignedIn ? "/account?verify=email" : "/login")}
        >
          {isSignedIn ? t("auth.verify.retired.cta") : t("auth.login.btn")}
        </button>
      </div>
    </AuthShell>
  );
}
