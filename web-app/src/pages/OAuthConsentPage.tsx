import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { OAuthAccess, OAuthAuthorizationRequestWire } from "@lumo/contracts";
import { AuthShell } from "@/components/AuthShell";
import { Spinner } from "@/components/Spinner";
import { useT } from "@/i18n/useT";
import { useAuthStore } from "@/store/useAuthStore";
import { api } from "@/api/client";
import { ApiError } from "@/api/ApiError";
import { presentError } from "@/lib/presentError";
import { isRequestId } from "@/lib/pendingConsent";

type Load =
  | { kind: "loading" }
  | { kind: "gone" }
  | { kind: "ready"; request: OAuthAuthorizationRequestWire };

/**
 * /oauth/consent?request=lumo_ar_… — "Allow this AI app to use your Lumo?"
 *
 * An AI app (Claude, ChatGPT, Cursor, ...) starts an OAuth sign-in at the
 * backend's /oauth/authorize, which parks the request and sends the browser
 * here. The signed-in user picks read-only or read-and-write (never more than
 * the app asked for) or denies; the backend answers with the app's redirect
 * address, and the browser goes there.
 *
 * The app's name is self-declared at registration, so the page shows the host
 * the browser will return to — the part the user can actually check.
 */
export function OAuthConsentPage() {
  const t = useT();
  const [params] = useSearchParams();
  const requestId = params.get("request");
  const user = useAuthStore((s) => s.user);
  const [load, setLoad] = useState<Load>(() =>
    isRequestId(requestId) ? { kind: "loading" } : { kind: "gone" },
  );
  const [access, setAccess] = useState<OAuthAccess>("read");
  const [busy, setBusy] = useState<"approve" | "deny" | null>(null);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    if (!isRequestId(requestId)) {
      setLoad({ kind: "gone" });
      return;
    }
    let active = true;
    setLoad({ kind: "loading" });
    api.getOAuthRequest(requestId).then(
      (request) => {
        if (!active) return;
        setAccess(request.requestedAccess);
        setLoad({ kind: "ready", request });
      },
      (e: unknown) => {
        if (!active) return;
        if (!(e instanceof ApiError && e.status === 404)) presentError(e, "oauth.consent.err.load");
        setLoad({ kind: "gone" });
      },
    );
    return () => {
      active = false;
    };
  }, [requestId]);

  async function decide(approve: boolean) {
    if (busy || load.kind !== "ready") return;
    setBusy(approve ? "approve" : "deny");
    try {
      const { redirectTo } = await api.decideOAuthRequest(
        load.request.id,
        approve ? { approve: true, access } : { approve: false },
      );
      setLeaving(true);
      window.location.assign(redirectTo);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        setLoad({ kind: "gone" });
      } else {
        presentError(e, "oauth.consent.err.decide");
      }
      setBusy(null);
    }
  }

  if (load.kind === "loading") {
    return (
      <AuthShell>
        <div className="flex flex-col items-center gap-3 text-center" role="status" aria-live="polite">
          <Spinner size={22} />
          <div className="text-[12.5px] text-text-secondary">{t("oauth.consent.loading")}</div>
        </div>
      </AuthShell>
    );
  }

  if (load.kind === "gone") {
    return (
      <AuthShell>
        <div className="flex flex-col items-center gap-3 text-center">
          <div className="text-[15px] font-semibold text-text-primary">{t("oauth.consent.gone.title")}</div>
          <div className="text-[12.5px] text-text-secondary leading-relaxed">{t("oauth.consent.gone.body")}</div>
        </div>
      </AuthShell>
    );
  }

  const { request } = load;
  const appName = request.client.name?.trim() || request.client.redirectHost;
  const writeAllowed = request.requestedAccess === "write";
  const account = user.email || (user.username ? `@${user.username}` : user.name);

  if (leaving) {
    return (
      <AuthShell>
        <div className="flex flex-col items-center gap-3 text-center" role="status" aria-live="polite">
          <Spinner size={22} />
          <div className="text-[12.5px] text-text-secondary">
            {t("oauth.consent.leaving").replace("{host}", request.client.redirectHost)}
          </div>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell>
      <div className="flex flex-col gap-4">
        <div>
          <h1 className="text-[17px] font-semibold text-text-primary leading-snug">
            {t("oauth.consent.title").replace("{app}", appName)}
          </h1>
          <p className="text-[12px] text-text-muted mt-1.5 leading-relaxed">
            {t("oauth.consent.host").replace("{host}", request.client.redirectHost)}
          </p>
        </div>

        <div className="text-[12.5px] text-text-secondary">
          {t("oauth.consent.account")} <span className="text-text-primary font-medium">{account}</span>
        </div>

        <fieldset className="flex flex-col gap-2" disabled={busy !== null}>
          <legend className="text-[12px] font-semibold text-text-secondary mb-1.5">
            {t("oauth.consent.access")}
          </legend>
          <AccessOption
            value="read"
            checked={access === "read"}
            onChange={setAccess}
            title={t("oauth.consent.read")}
            detail={t("oauth.consent.read.desc")}
          />
          <AccessOption
            value="write"
            checked={access === "write"}
            onChange={setAccess}
            disabled={!writeAllowed}
            title={t("oauth.consent.write")}
            detail={writeAllowed ? t("oauth.consent.write.desc") : t("oauth.consent.write.notAsked")}
          />
        </fieldset>

        <p className="text-[11.5px] text-text-muted leading-relaxed">{t("oauth.consent.revokeHint")}</p>

        <div className="flex gap-2.5 justify-end">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => void decide(false)}
            disabled={busy !== null}
            aria-busy={busy === "deny"}
          >
            {busy === "deny" ? t("oauth.consent.denying") : t("oauth.consent.deny")}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void decide(true)}
            disabled={busy !== null}
            aria-busy={busy === "approve"}
          >
            {busy === "approve" ? t("oauth.consent.approving") : t("oauth.consent.approve")}
          </button>
        </div>
      </div>
    </AuthShell>
  );
}

function AccessOption({
  value,
  checked,
  onChange,
  disabled = false,
  title,
  detail,
}: {
  value: OAuthAccess;
  checked: boolean;
  onChange: (v: OAuthAccess) => void;
  disabled?: boolean;
  title: string;
  detail: string;
}) {
  return (
    <label
      className="flex items-start gap-2.5 rounded-lg cursor-pointer"
      style={{
        padding: "10px 12px",
        border: `1px solid ${checked ? "var(--accent-edge)" : "var(--border-default)"}`,
        background: checked ? "var(--accent-fog)" : "var(--bg-deep)",
        opacity: disabled ? 0.55 : 1,
        cursor: disabled ? "not-allowed" : "pointer",
      }}
    >
      <input
        type="radio"
        name="oauth-access"
        value={value}
        checked={checked}
        disabled={disabled}
        onChange={() => onChange(value)}
        className="mt-0.5"
        style={{ accentColor: "var(--accent-primary)" }}
      />
      <span className="flex flex-col gap-0.5">
        <span className="text-[13px] font-medium text-text-primary">{title}</span>
        <span className="text-[11.5px] text-text-secondary leading-relaxed">{detail}</span>
      </span>
    </label>
  );
}
