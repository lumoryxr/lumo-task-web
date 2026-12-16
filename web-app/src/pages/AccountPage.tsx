import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate, useSearchParams } from "react-router-dom";
import { IconArrowRight, IconCheck } from "@/components/icons";
import { useT } from "@/i18n/useT";
import { buildXlsx, exportBundleToSheets } from "@/lib/xlsx";
import { selectIsSignedIn, useAuthStore } from "@/store/useAuthStore";
import { SettingsPageFrame, SettingsRow, SettingsSection } from "@/components/settings/SettingsSection";
import { DogEvolutionBadge } from "@/components/DogEvolutionBadge";
import { useModalA11y } from "@/hooks/useModalA11y";
import { toast } from "@/store/useToastStore";
import { presentError } from "@/lib/presentError";
import { RecoveryCodeCard } from "@/components/RecoveryCodeCard";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { EmailCodeDialog, type EmailCodeMode } from "@/components/EmailCodeDialog";
import { SetPasswordDialog } from "@/components/SetPasswordDialog";
import { ConnectedAiApps } from "@/components/ConnectedAiApps";
import { ApiError } from "@/api/ApiError";
import { api } from "@/api/client";

/** Where bindings are managed when the desktop app shows them read-only. */
const WEB_ACCOUNT_URL = "https://web.lumoryxr.com/#/account";

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Trigger a client-side download of an .xlsx workbook. */
function downloadXlsx(filename: string, bytes: Uint8Array) {
  const blob = new Blob([new Uint8Array(bytes)], { type: XLSX_MIME });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/**
 * /account — signed-in user profile + plan + usage + security + danger zone.
 *
 * If the visitor isn't signed in, we surface a soft sign-in CTA instead
 * of redirecting; the local-first mode is legitimate, just not an
 * "account" in the cloud sense.
 */
export function AccountPage() {
  const t = useT();
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const isSignedIn = useAuthStore(selectIsSignedIn);
  const signOut = useAuthStore((s) => s.signOut);
  const exportData = useAuthStore((s) => s.exportData);
  const refreshUser = useAuthStore((s) => s.refreshUser);
  const [exporting, setExporting] = useState(false);

  // Bindings can change on another device or tab (e.g. the web app while the
  // desktop app shows them read-only). Re-fetch on mount and whenever the tab
  // regains focus, so returning here reflects the real state.
  // refreshUser is a no-op for local (signed-out) users, so it's safe to call
  // unconditionally before the signed-in guard below.
  useEffect(() => {
    refreshUser();
    const onVisible = () => {
      if (document.visibilityState === "visible") refreshUser();
    };
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refreshUser]);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [emailMode, setEmailMode] = useState<EmailCodeMode | null>(null);
  const [setPassOpen, setSetPassOpen] = useState(false);
  const regenerateRecoveryCode = useAuthStore((s) => s.regenerateRecoveryCode);
  const finishGithubLink = useAuthStore((s) => s.finishGithubLink);
  const [searchParams, setSearchParams] = useSearchParams();
  const [recoveryCode, setRecoveryCode] = useState<string | null>(null);

  // "?verify=email" (from the banner or the retired link page) opens the code
  // dialog for the pending address straight away.
  const verifyParam = searchParams.get("verify");
  useEffect(() => {
    if (verifyParam !== "email" || !isSignedIn) return;
    const next = new URLSearchParams(searchParams);
    next.delete("verify");
    setSearchParams(next, { replace: true });
    if (!isDesktopApp()) setEmailMode(user.email ? "verify" : "bind");
    // Clearing the parameter makes verifyParam null, so this runs once per visit.
  }, [verifyParam, isSignedIn, searchParams, setSearchParams, user.email]);

  // GitHub sends the browser back to /account?githubLink=<code> (or =error)
  // after "Connect GitHub". Claim the code with this session, once.
  const githubLinkParam = searchParams.get("githubLink");
  // A code is single-use; never claim the same one twice (StrictMode re-runs effects).
  const claimedLink = useRef<string | null>(null);
  useEffect(() => {
    if (!githubLinkParam || !isSignedIn || claimedLink.current === githubLinkParam) return;
    claimedLink.current = githubLinkParam;
    const next = new URLSearchParams(searchParams);
    next.delete("githubLink");
    setSearchParams(next, { replace: true });
    if (githubLinkParam === "error") {
      toast.error(t("account.github.err.failed"));
      return;
    }
    finishGithubLink(githubLinkParam).then(
      () => toast.success(t("account.github.linkedToast")),
      (err) => {
        if (err instanceof ApiError && err.code === "GITHUB_ALREADY_LINKED") {
          toast.error(t("account.github.err.taken"));
        } else {
          presentError(err, "account.github.err.failed");
        }
      },
    );
  }, [githubLinkParam, isSignedIn, searchParams, setSearchParams, finishGithubLink, t]);

  // "Confirm with GitHub" in the delete dialog leaves the app and comes back
  // to /account?githubReauth=<code> (or =error). Reopen the dialog holding the
  // code; it is only spent when the user actually presses Delete.
  const githubReauthParam = searchParams.get("githubReauth");
  const [githubReauthCode, setGithubReauthCode] = useState<string | null>(null);
  useEffect(() => {
    if (!githubReauthParam || !isSignedIn) return;
    const next = new URLSearchParams(searchParams);
    next.delete("githubReauth");
    setSearchParams(next, { replace: true });
    if (githubReauthParam === "error") {
      toast.error(t("account.delete.reauth.err.github"));
      return;
    }
    setGithubReauthCode(githubReauthParam);
    setDeleteOpen(true);
  }, [githubReauthParam, isSignedIn, searchParams, setSearchParams, t]);

  async function handleExport() {
    if (exporting) return;
    setExporting(true);
    try {
      const bundle = await exportData();
      const stamp = new Date().toISOString().slice(0, 10);
      // One sheet per kind of data (profile, settings, tasks, projects, …).
      downloadXlsx(`lumo-export-${stamp}.xlsx`, buildXlsx(exportBundleToSheets(bundle, t)));
      toast.success(t("account.export.success"));
    } catch (e) {
      presentError(e, "account.export.err");
    } finally {
      setExporting(false);
    }
  }

  if (!isSignedIn) {
    return (
      <SettingsPageFrame>
        <h1 className="text-[20px] font-semibold text-text-primary">{t("account.title")}</h1>
        <div
          className="p-6 rounded-xl border bg-surface flex flex-wrap items-center gap-4"
          style={{ borderColor: "var(--border-default)" }}
        >
          <div
            className="flex items-center justify-center rounded-full text-text-secondary"
            style={{
              width: 48,
              height: 48,
              background: "var(--bg-deep)",
              border: "1px solid var(--border-default)",
              fontSize: 15,
              fontWeight: 600,
            }}
          >
            {user.initials}
          </div>
          <div className="flex-1">
            <div className="text-[14px] font-medium text-text-primary">{t("auth.localonly")}</div>
            <div className="text-[12px] text-text-muted mt-0.5">
              {t("status.local.alone")}
            </div>
          </div>
          <button className="btn btn-primary" onClick={() => navigate("/login")}>
            {t("auth.login.btn")}
            <IconArrowRight size={14} />
          </button>
        </div>
      </SettingsPageFrame>
    );
  }

  const stats = user.stats ?? { tasks: 0, pomodoros: 0, syncOK: false };

  async function handleSignOut() {
    await signOut();
    navigate("/today");
  }

  return (
    <SettingsPageFrame>
      {/* Header card: avatar + name + plan badge */}
      <div
        className="relative p-6 rounded-xl border bg-surface overflow-hidden"
        style={{
          borderColor: "var(--border-default)",
          background:
            "linear-gradient(180deg, var(--bg-surface), var(--bg-base) 80%), radial-gradient(60% 80% at 100% 0%, var(--accent-fog), transparent 70%)",
        }}
      >
        <div className="flex items-center gap-4">
          <div
            className="relative flex items-center justify-center flex-shrink-0 rounded-full text-text-inverse"
            style={{
              width: 64,
              height: 64,
              fontSize: 20,
              fontWeight: 600,
              background: "linear-gradient(135deg, var(--accent-dim), var(--accent-primary))",
              boxShadow: "0 0 0 1px var(--border-default), 0 0 24px var(--accent-fog)",
            }}
          >
            {user.initials}
            <span
              className="absolute flex items-center justify-center rounded-full"
              style={{
                bottom: -2,
                right: -2,
                width: 18,
                height: 18,
                background: "var(--status-success)",
                border: "2px solid var(--bg-base)",
              }}
            >
              <IconCheck size={10} style={{ color: "var(--bg-base)", strokeWidth: 3 }} />
            </span>
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-[18px] font-semibold text-text-primary leading-tight" style={{ letterSpacing: "-0.01em" }}>
              {user.name}
            </div>
            <div className="text-[13px] text-text-secondary mt-1">
              {user.email ? user.email : `@${user.username ?? ""}`}
            </div>
            <div className="mt-2 flex items-center gap-2">
              <span
                className="inline-flex items-center gap-1.5 rounded-full"
                style={{
                  padding: "3px 10px",
                  fontSize: 10.5,
                  fontWeight: 600,
                  letterSpacing: "0.06em",
                  textTransform: "uppercase",
                  color: user.plan === "pro" ? "var(--accent-primary)" : "var(--text-secondary)",
                  background: user.plan === "pro" ? "var(--accent-fog)" : "var(--bg-deep)",
                  border: `1px solid ${user.plan === "pro" ? "var(--accent-edge)" : "var(--border-default)"}`,
                }}
              >
                {user.plan === "pro" ? t("account.plan.pro") : t("account.plan.free")}
              </span>
              {user.plan === "pro" && user.renewsAt && (
                <span className="text-[11px] text-text-muted">
                  {t("account.renews")} · {user.renewsAt}
                </span>
              )}
              {/* The companion's level sits with the plan, not on its own line */}
              <DogEvolutionBadge />
            </div>
          </div>
        </div>
      </div>

      {/* Usage */}
      <SettingsSection title={t("account.usage")}>
        <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-border-faint">
          <Stat label={t("account.tasks")} value={String(stats.tasks)} />
          <Stat label={t("account.pomos")} value={String(stats.pomodoros)} />
          <Stat
            label={t("account.sync")}
            value={stats.syncOK ? t("account.sync.ok") : t("account.sync.off")}
            valueColor={stats.syncOK ? "var(--status-success)" : "var(--text-muted)"}
            dot={stats.syncOK}
          />
        </div>
      </SettingsSection>

      {/* Security */}
      <SettingsSection title={t("account.security")}>
        <EmailBindingRow onOpen={setEmailMode} />
        <GithubBindingRow />
        <SettingsRow label={t("account.recovery")} helper={t("account.recovery.desc")}>
          <RegenerateRecoveryButton onCode={setRecoveryCode} />
        </SettingsRow>
        {user.passwordSet === false ? (
          <SettingsRow label={t("account.setPass")} helper={t("account.setPass.desc")}>
            <button className="btn btn-primary" onClick={() => setSetPassOpen(true)}>
              {t("account.setPass")}
            </button>
          </SettingsRow>
        ) : (
          <SettingsRow label={t("account.changePass")}>
            <button className="btn btn-secondary" onClick={() => navigate("/account/change-password")}>
              {t("account.changePass")}
            </button>
          </SettingsRow>
        )}
        <SettingsRow label={t("auth.signout")}>
          <button className="btn btn-secondary" onClick={handleSignOut}>
            {t("auth.signout")}
          </button>
        </SettingsRow>
      </SettingsSection>

      {/* AI apps connected over MCP (web only: the desktop backend is local) */}
      {!isDesktopApp() && <ConnectedAiApps />}

      {/* Data & privacy */}
      <SettingsSection title={t("account.data")}>
        <SettingsRow label={t("account.export")} helper={t("account.export.desc")}>
          <button
            className="btn btn-secondary"
            onClick={handleExport}
            disabled={exporting}
            aria-busy={exporting}
          >
            {exporting ? t("account.export.busy") : t("account.export.btn")}
          </button>
        </SettingsRow>
      </SettingsSection>

      {/* Danger zone */}
      <SettingsSection title={t("account.danger")} danger>
        <SettingsRow label={t("account.delete")} helper={t("account.delete.desc")}>
          <button
            className="btn btn-secondary"
            style={{ color: "var(--status-urgent)", borderColor: "rgba(255,107,107,0.4)" }}
            onClick={() => setDeleteOpen(true)}
          >
            {t("account.delete.btn")}
          </button>
        </SettingsRow>
      </SettingsSection>

      <DeleteAccountDialog
        open={deleteOpen}
        expectedValue={user.email || user.username || ""}
        githubCode={githubReauthCode}
        onCancel={() => { setDeleteOpen(false); setGithubReauthCode(null); }}
        onDeleted={() => {
          setDeleteOpen(false);
          setGithubReauthCode(null);
          toast.success(t("account.delete.success"));
          navigate("/today");
        }}
      />

      <EmailCodeDialog
        open={emailMode !== null}
        mode={emailMode ?? "bind"}
        initialEmail={emailMode === "verify" ? user.email ?? "" : ""}
        onClose={() => setEmailMode(null)}
        onDone={(mode) => {
          setEmailMode(null);
          toast.success(t(mode === "change" ? "account.emailCode.changed" : "account.emailCode.bound"));
        }}
      />

      <SetPasswordDialog
        open={setPassOpen}
        onClose={() => setSetPassOpen(false)}
        onMakeCode={() => {
          setSetPassOpen(false);
          regenerateRecoveryCode().then(setRecoveryCode, (e) => presentError(e, "account.recovery.err"));
        }}
      />

      <RecoveryModal code={recoveryCode} onClose={() => setRecoveryCode(null)} />
    </SettingsPageFrame>
  );
}

/** True inside the Electron desktop app, where bindings are read-only. */
function isDesktopApp(): boolean {
  return typeof window !== "undefined" && Boolean(window.electronAPI?.isElectron);
}

/** Small verified/pending pill for a bound email. */
function EmailStatePill({ verified }: { verified: boolean }) {
  const t = useT();
  return (
    <span
      className="inline-flex items-center rounded-full"
      style={{
        padding: "2px 8px",
        fontSize: 10.5,
        fontWeight: 600,
        letterSpacing: "0.04em",
        color: verified ? "var(--status-success)" : "var(--text-muted)",
        background: "var(--bg-deep)",
        border: "1px solid var(--border-faint)",
      }}
    >
      {verified ? t("account.email.verified") : t("account.email.pending")}
    </span>
  );
}

/**
 * The Security → Email row. With no email it offers "Bind email"; a pending
 * (unverified) email gets "Verify"; a verified one gets "Change" and "Unbind".
 * Unbinding needs a password on the account, so an account without one can't
 * lock itself out. The desktop app shows the state read-only with a link to
 * manage it on the web.
 */
function EmailBindingRow({ onOpen }: { onOpen: (mode: EmailCodeMode) => void }) {
  const t = useT();
  const user = useAuthStore((s) => s.user);
  const unbindIdentity = useAuthStore((s) => s.unbindIdentity);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const desktop = isDesktopApp();
  const verified = Boolean(user.email) && user.emailVerified !== false;
  const canUnbind = user.passwordSet !== false;

  async function unbind() {
    setConfirmOpen(false);
    if (busy) return;
    setBusy(true);
    try {
      await unbindIdentity("email");
      toast.success(t("account.email.unbind.success"));
    } catch (e) {
      presentError(e, "account.email.unbind.err");
    } finally {
      setBusy(false);
    }
  }

  const helper = desktop
    ? t("account.bindings.desktopHint")
    : user.email && !verified
      ? t("account.email.pendingDesc")
      : !canUnbind && verified
        ? t("account.email.unbind.needPassword")
        : t("account.email.desc");

  return (
    <SettingsRow label={t("account.email.label")} helper={helper}>
      <div className="flex flex-wrap items-center justify-end gap-2.5">
        {user.email ? (
          <>
            <span className="text-[12.5px] text-text-secondary">{user.email}</span>
            <EmailStatePill verified={verified} />
          </>
        ) : (
          <span className="text-[12px] text-text-muted">{t("account.email.none")}</span>
        )}
        {desktop ? (
          <a className="btn btn-secondary" href={WEB_ACCOUNT_URL} target="_blank" rel="noopener noreferrer">
            {t("account.bindings.manageOnWeb")}
          </a>
        ) : !user.email ? (
          <button className="btn btn-secondary" onClick={() => onOpen("bind")}>
            {t("account.email.bind")}
          </button>
        ) : !verified ? (
          <>
            <button className="btn btn-primary" onClick={() => onOpen("verify")}>
              {t("account.email.verifyNow")}
            </button>
            <button className="btn btn-secondary" onClick={() => onOpen("change")}>
              {t("account.email.change")}
            </button>
          </>
        ) : (
          <>
            <button className="btn btn-secondary" onClick={() => onOpen("change")}>
              {t("account.email.change")}
            </button>
            <button
              className="btn btn-secondary"
              onClick={() => setConfirmOpen(true)}
              disabled={!canUnbind || busy}
              aria-busy={busy}
              title={canUnbind ? undefined : t("account.email.unbind.needPassword")}
            >
              {t("account.email.unbind")}
            </button>
          </>
        )}
      </div>
      <ConfirmDialog
        open={confirmOpen}
        danger
        title={t("account.email.unbind")}
        message={t("account.email.unbind.confirm").replace("{email}", user.email ?? "")}
        confirmLabel={t("account.email.unbind")}
        onConfirm={() => void unbind()}
        onCancel={() => setConfirmOpen(false)}
      />
    </SettingsRow>
  );
}

/**
 * The Security → GitHub row. "Connect GitHub" sends the browser to GitHub and
 * back to /account?githubLink=…; a bound GitHub account shows its login and
 * "Unbind" (only once the account has a password, since GitHub may be its only
 * way in). Hidden when the server has GitHub login off and nothing is bound.
 * The desktop app shows the state only.
 */
function GithubBindingRow() {
  const t = useT();
  const user = useAuthStore((s) => s.user);
  const startGithubLink = useAuthStore((s) => s.startGithubLink);
  const unbindIdentity = useAuthStore((s) => s.unbindIdentity);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [login, setLogin] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const desktop = isDesktopApp();
  const linked = Boolean(user.githubLinked);
  const canUnbind = user.passwordSet !== false;

  useEffect(() => {
    let active = true;
    api.getGithubConfig().then(
      (cfg) => { if (active) setEnabled(cfg.githubEnabled); },
      () => { if (active) setEnabled(false); },
    );
    return () => { active = false; };
  }, []);

  // The profile only says whether GitHub is bound; the login comes from the bindings.
  useEffect(() => {
    if (!linked) {
      setLogin(null);
      return;
    }
    let active = true;
    api.getIdentities().then(
      (res) => {
        const gh = res.identities.find((i) => i.provider === "github");
        if (active) setLogin(gh?.display ?? null);
      },
      () => { /* the row still reads "Connected" */ },
    );
    return () => { active = false; };
  }, [linked]);

  if (!linked && !enabled) return null;

  async function connect() {
    if (busy) return;
    setBusy(true);
    try {
      const url = await startGithubLink();
      window.location.assign(url);
    } catch (e) {
      presentError(e, "account.github.err.start");
      setBusy(false);
    }
  }

  async function unbind() {
    setConfirmOpen(false);
    if (busy) return;
    setBusy(true);
    try {
      await unbindIdentity("github");
      toast.success(t("account.github.unbind.success"));
    } catch (e) {
      presentError(e, "account.github.unbind.err");
    } finally {
      setBusy(false);
    }
  }

  const helper = linked && !canUnbind && !desktop ? t("account.github.unbind.needPassword") : t("account.github.desc");

  return (
    <SettingsRow label={t("account.github.label")} helper={helper}>
      <div className="flex flex-wrap items-center justify-end gap-2.5">
        {linked ? (
          <>
            {login && <span className="text-[12.5px] text-text-secondary">@{login}</span>}
            <span
              className="inline-flex items-center rounded-full"
              style={{
                padding: "2px 8px",
                fontSize: 10.5,
                fontWeight: 600,
                letterSpacing: "0.04em",
                color: "var(--status-success)",
                background: "var(--bg-deep)",
                border: "1px solid var(--border-faint)",
              }}
            >
              {t("account.github.linked")}
            </span>
          </>
        ) : (
          <span className="text-[12px] text-text-muted">{t("account.github.none")}</span>
        )}
        {desktop ? null : linked ? (
          <button
            className="btn btn-secondary"
            onClick={() => setConfirmOpen(true)}
            disabled={!canUnbind || busy}
            aria-busy={busy}
            title={canUnbind ? undefined : t("account.github.unbind.needPassword")}
          >
            {t("account.github.unbind")}
          </button>
        ) : (
          <button className="btn btn-secondary" onClick={() => void connect()} disabled={busy} aria-busy={busy}>
            {busy ? t("account.github.connecting") : t("account.github.connect")}
          </button>
        )}
      </div>
      <ConfirmDialog
        open={confirmOpen}
        danger
        title={t("account.github.unbind")}
        message={t("account.github.unbind.confirm")}
        confirmLabel={t("account.github.unbind")}
        onConfirm={() => void unbind()}
        onCancel={() => setConfirmOpen(false)}
      />
    </SettingsRow>
  );
}

/** Regenerate button — surfaces the new one-time code to the parent for display. */
function RegenerateRecoveryButton({ onCode }: { onCode: (code: string) => void }) {
  const t = useT();
  const regenerate = useAuthStore((s) => s.regenerateRecoveryCode);
  const [busy, setBusy] = useState(false);

  async function run() {
    if (busy) return;
    setBusy(true);
    try {
      const code = await regenerate();
      onCode(code);
    } catch (e) {
      presentError(e, "account.recovery.err");
    } finally {
      setBusy(false);
    }
  }

  return (
    <button className="btn btn-secondary" onClick={run} disabled={busy} aria-busy={busy}>
      {busy ? t("account.recovery.busy") : t("account.recovery.regen")}
    </button>
  );
}

/** How the delete dialog asks the user to prove the account is theirs. */
type ReauthMethod = "password" | "email_code" | "github" | "none";

/**
 * Pick the strongest proof this account can give: its password, else a code
 * sent to its verified email, else a GitHub confirmation. The server accepts
 * any one of them; it is the UI that chooses which to ask for.
 */
function reauthMethodFor(user: {
  passwordSet?: boolean;
  email?: string | null;
  emailVerified?: boolean;
  githubLinked?: boolean;
}): ReauthMethod {
  if (user.passwordSet !== false) return "password";
  if (user.email && user.emailVerified !== false) return "email_code";
  if (user.githubLinked) return "github";
  return "none";
}

/**
 * Irreversible account-deletion confirmation. Two gates: the user retypes
 * their own email (so a misclick can never erase an account) AND proves the
 * account is theirs (password, emailed code, or GitHub), so a stolen session
 * token alone can't delete it.
 */
function DeleteAccountDialog({
  open,
  expectedValue,
  githubCode,
  onCancel,
  onDeleted,
}: {
  open: boolean;
  /** The email (if bound) or username the user must retype to confirm erasure. */
  expectedValue: string;
  /** A one-time code from a finished "Confirm with GitHub" round trip, if any. */
  githubCode: string | null;
  onCancel: () => void;
  onDeleted: () => void;
}) {
  const t = useT();
  const user = useAuthStore((s) => s.user);
  const deleteAccount = useAuthStore((s) => s.deleteAccount);
  const method = reauthMethodFor(user);
  const desktop = isDesktopApp();
  const [confirmText, setConfirmText] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [sending, setSending] = useState(false);
  const [proofError, setProofError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const reset = () => {
    setConfirmText("");
    setPassword("");
    setCode("");
    setCodeSent(false);
    setProofError(null);
  };
  const close = () => {
    if (busy) return;
    reset();
    onCancel();
  };
  const dialogRef = useModalA11y<HTMLDivElement>(close, open);

  if (!open) return null;

  const matches = confirmText.trim().toLowerCase() === expectedValue.trim().toLowerCase();
  const proofReady =
    method === "password" ? password.length > 0
    : method === "email_code" ? /^\d{6}$/.test(code.trim())
    : method === "github" ? Boolean(githubCode)
    : false;
  const canDelete = matches && proofReady && !busy;

  async function sendCode() {
    if (sending) return;
    setSending(true);
    setProofError(null);
    try {
      await api.sendReauthCode();
      setCodeSent(true);
      toast.success(t("account.delete.reauth.codeSent"));
    } catch (e) {
      presentError(e, "account.delete.reauth.err.send");
    } finally {
      setSending(false);
    }
  }

  async function confirmWithGithub() {
    if (sending) return;
    setSending(true);
    try {
      const { url } = await api.startGithubReauth();
      window.location.assign(url);
    } catch (e) {
      presentError(e, "account.delete.reauth.err.github");
      setSending(false);
    }
  }

  async function handleDelete() {
    if (!canDelete) return;
    const proof =
      method === "password" ? { password }
      : method === "email_code" ? { code: code.trim() }
      : { github_code: githubCode as string };
    setBusy(true);
    setProofError(null);
    try {
      await deleteAccount(proof);
      reset();
      onDeleted();
    } catch (e) {
      setBusy(false);
      if (e instanceof ApiError && e.code === "REAUTH_FAILED") {
        setProofError(t(`account.delete.reauth.err.${method}`));
        return;
      }
      presentError(e, "account.delete.err");
    }
  }

  const labelStyle = { display: "block", margin: "16px 0 6px", fontSize: 12, color: "var(--text-muted)" } as const;

  return createPortal(
    <div
      style={{
        position: "fixed", inset: 0, zIndex: 300,
        display: "flex", alignItems: "center", justifyContent: "center",
        background: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)", padding: 16,
      }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-label={t("account.delete.modal.title")}
        ref={dialogRef}
        tabIndex={-1}
        style={{
          background: "var(--bg-elevated)",
          border: "1px solid var(--border-default)",
          borderRadius: "var(--radius-lg)",
          boxShadow: "var(--shadow-lifted)",
          width: 420, maxWidth: "calc(100vw - 32px)",
        }}
      >
        <div style={{ padding: "20px 20px 16px" }}>
          <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600, color: "var(--status-urgent)" }}>
            {t("account.delete.modal.title")}
          </h2>
          <p style={{ margin: "10px 0 0", fontSize: 13, lineHeight: 1.5, color: "var(--text-secondary)" }}>
            {t("account.delete.modal.body")}
          </p>
          <label htmlFor="delete-confirm-email" style={labelStyle}>
            {t("account.delete.modal.prompt")}
          </label>
          <input
            id="delete-confirm-email"
            type="text"
            autoComplete="off"
            value={confirmText}
            onChange={(e) => setConfirmText(e.target.value)}
            placeholder={expectedValue}
            disabled={busy}
            className="input"
            style={{ width: "100%" }}
          />

          {method === "password" && (
            <>
              <label htmlFor="delete-reauth-password" style={labelStyle}>
                {t("account.delete.reauth.password")}
              </label>
              <input
                id="delete-reauth-password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => { setPassword(e.target.value); setProofError(null); }}
                disabled={busy}
                className="input"
                style={{ width: "100%" }}
              />
            </>
          )}

          {method === "email_code" && (
            <>
              <label htmlFor="delete-reauth-code" style={labelStyle}>
                {t("account.delete.reauth.code")}
              </label>
              <div style={{ display: "flex", gap: 8 }}>
                <input
                  id="delete-reauth-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={code}
                  onChange={(e) => { setCode(e.target.value.replace(/\D/g, "")); setProofError(null); }}
                  disabled={busy}
                  className="input"
                  style={{ flex: 1, minWidth: 0 }}
                />
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => void sendCode()}
                  disabled={sending || busy}
                  aria-busy={sending}
                >
                  {codeSent ? t("account.delete.reauth.resend") : t("account.delete.reauth.send")}
                </button>
              </div>
            </>
          )}

          {method === "github" && (
            <div style={{ marginTop: 16, fontSize: 13, color: "var(--text-secondary)" }}>
              {githubCode ? (
                <p style={{ margin: 0 }}>{t("account.delete.reauth.githubDone")}</p>
              ) : desktop ? (
                <p style={{ margin: 0 }}>{t("account.delete.reauth.githubDesktop")}</p>
              ) : (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => void confirmWithGithub()}
                  disabled={sending || busy}
                  aria-busy={sending}
                >
                  {t("account.delete.reauth.github")}
                </button>
              )}
            </div>
          )}

          {method === "none" && (
            <p style={{ margin: "16px 0 0", fontSize: 13, color: "var(--text-secondary)" }}>
              {t("account.delete.reauth.none")}
            </p>
          )}

          {proofError && (
            <p role="alert" style={{ margin: "8px 0 0", fontSize: 12, color: "var(--status-urgent)" }}>
              {proofError}
            </p>
          )}
        </div>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, padding: "0 20px 20px" }}>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={close}
            disabled={busy}
          >
            {t("common.cancel")}
          </button>
          <button
            type="button"
            onClick={handleDelete}
            disabled={!canDelete}
            aria-busy={busy}
            style={{
              padding: "8px 20px", borderRadius: "var(--radius-md)",
              border: "1px solid rgba(255,107,107,0.4)",
              background: canDelete ? "rgba(255,107,107,0.12)" : "var(--bg-deep)",
              color: canDelete ? "var(--status-urgent)" : "var(--text-faint)",
              fontSize: 13, fontWeight: 600,
              cursor: canDelete ? "pointer" : "not-allowed",
            }}
          >
            {busy ? t("account.delete.modal.busy") : t("account.delete.modal.cta")}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Shows a freshly-regenerated recovery code once, in a dismissable modal. */
function RecoveryModal({ code, onClose }: { code: string | null; onClose: () => void }) {
  const t = useT();
  const dialogRef = useModalA11y<HTMLDivElement>(onClose, code != null);

  if (code == null) return null;

  return createPortal(
    <div
      style={{
        position: "fixed", inset: 0, zIndex: 300,
        display: "flex", alignItems: "center", justifyContent: "center",
        background: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)", padding: 16,
      }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("account.recovery.modal.title")}
        ref={dialogRef}
        tabIndex={-1}
        style={{
          background: "var(--bg-elevated)",
          border: "1px solid var(--border-default)",
          borderRadius: "var(--radius-lg)",
          boxShadow: "var(--shadow-lifted)",
          width: 420, maxWidth: "calc(100vw - 32px)",
          padding: 20,
        }}
      >
        <RecoveryCodeCard code={code} />
        <button type="button" className="btn btn-primary btn-lg w-full justify-center mt-4" onClick={onClose}>
          {t("auth.register.recovery.saved")}
        </button>
      </div>
    </div>,
    document.body,
  );
}

function Stat({
  label,
  value,
  valueColor,
  dot,
}: {
  label: string;
  value: string;
  valueColor?: string;
  dot?: boolean;
}) {
  return (
    <div className="px-5 py-4">
      <div
        className="text-[10px] font-semibold uppercase text-text-faint mb-1.5"
        style={{ letterSpacing: "0.08em" }}
      >
        {label}
      </div>
      <div
        className="flex items-center gap-1.5 text-text-primary tabular-nums"
        // Numbers read big; a word (e.g. "Local only") reads as a calm label.
        style={{
          fontSize: /^\d/.test(value) ? 22 : 15,
          fontWeight: 500,
          letterSpacing: "-0.01em",
          lineHeight: /^\d/.test(value) ? undefined : "33px",
          color: valueColor ?? "var(--text-primary)",
        }}
      >
        {dot && (
          <span
            className="rounded-full"
            style={{
              width: 6,
              height: 6,
              background: "var(--status-success)",
              boxShadow: "0 0 6px var(--status-success)",
            }}
          />
        )}
        {value}
      </div>
    </div>
  );
}
