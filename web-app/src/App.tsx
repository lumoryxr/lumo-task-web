import { lazy, Suspense, useCallback, useEffect } from "react";
import { Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { Shell } from "@/components/Shell";
import { RouteFallback } from "@/components/RouteFallback";
import { guardRedirect } from "@/lib/routeGuard";
import { CONSENT_PATH, rememberConsent, takePendingConsent } from "@/lib/pendingConsent";

// Route-level code splitting: each page ships as its own chunk, loaded on
// demand, so the initial bundle no longer carries every screen's code. Pages
// use named exports, so map them onto the default export `React.lazy` expects.
const TodayPage = lazy(() =>
  import("@/pages/TodayPage").then((m) => ({ default: m.TodayPage }))
);
const MatrixPage = lazy(() =>
  import("@/pages/MatrixPage").then((m) => ({ default: m.MatrixPage }))
);
const SettingsPage = lazy(() =>
  import("@/pages/SettingsPage").then((m) => ({ default: m.SettingsPage }))
);
const OnboardingPage = lazy(() =>
  import("@/pages/OnboardingPage").then((m) => ({ default: m.OnboardingPage }))
);
const OAuthConsentPage = lazy(() =>
  import("@/pages/OAuthConsentPage").then((m) => ({ default: m.OAuthConsentPage }))
);
const LoginPage = lazy(() =>
  import("@/pages/LoginPage").then((m) => ({ default: m.LoginPage }))
);
const RegisterPage = lazy(() =>
  import("@/pages/RegisterPage").then((m) => ({ default: m.RegisterPage }))
);
const AccountPage = lazy(() =>
  import("@/pages/AccountPage").then((m) => ({ default: m.AccountPage }))
);
const ForgotPasswordPage = lazy(() =>
  import("@/pages/ForgotPasswordPage").then((m) => ({ default: m.ForgotPasswordPage }))
);
const ResetPasswordPage = lazy(() =>
  import("@/pages/ResetPasswordPage").then((m) => ({ default: m.ResetPasswordPage }))
);
const VerifyEmailPage = lazy(() =>
  import("@/pages/VerifyEmailPage").then((m) => ({ default: m.VerifyEmailPage }))
);
const OAuthGithubPage = lazy(() =>
  import("@/pages/OAuthGithubPage").then((m) => ({ default: m.OAuthGithubPage }))
);
const PrivacyPage = lazy(() =>
  import("@/pages/legal/PrivacyPage").then((m) => ({ default: m.PrivacyPage }))
);
const TermsPage = lazy(() =>
  import("@/pages/legal/TermsPage").then((m) => ({ default: m.TermsPage }))
);
const ChangePasswordPage = lazy(() =>
  import("@/pages/ChangePasswordPage").then((m) => ({
    default: m.ChangePasswordPage,
  }))
);
const CountdownPage = lazy(() =>
  import("@/pages/CountdownPage").then((m) => ({ default: m.CountdownPage }))
);
const HabitsPage = lazy(() =>
  import("@/pages/HabitsPage").then((m) => ({ default: m.HabitsPage }))
);
const ProjectsPage = lazy(() =>
  import("@/pages/ProjectsPage").then((m) => ({ default: m.ProjectsPage }))
);
const ProjectDetailPage = lazy(() =>
  import("@/pages/ProjectDetailPage").then((m) => ({ default: m.ProjectDetailPage }))
);
const StatsPage = lazy(() =>
  import("@/pages/StatsPage").then((m) => ({ default: m.StatsPage }))
);
import { applyAccentTheme, useAppStore } from "@/store/useAppStore";
import { useTasksStore } from "@/store/useTasksStore";
import { usePeopleStore } from "@/store/usePeopleStore";
import { useCountdownStore } from "@/store/useCountdownStore";
import { useProjectsStore } from "@/store/useProjectsStore";
import { useHabitsStore } from "@/store/useHabitsStore";
import { selectIsSignedIn, useAuthStore } from "@/store/useAuthStore";
import { useSyncEngine } from "@/hooks/useSyncEngine";
import { useBackendHeartbeat } from "@/hooks/useBackendHeartbeat";
import { useConnectionMonitor } from "@/hooks/useConnectionMonitor";
import { useConnectionStore } from "@/lib/connection";
import { ConnectionBanner } from "@/components/ConnectionBanner";
import { ConnectingScreen } from "@/components/ConnectingScreen";
import { useIdleSignOut } from "@/hooks/useIdleSignOut";
import { useDocumentLang } from "@/hooks/useDocumentLang";
import { ToastStack } from "@/components/ToastStack";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { toast } from "@/store/useToastStore";
import { t } from "@/i18n/useT";

/**
 * App root.
 *
 * - Loads the persisted accent on mount.
 * - Bootstraps the stores from the backend API.
 * - First-run users see /onboarding; everyone else gets the Shell.
 */
export default function App() {
  const accent = useAppStore((s) => s.accent);
  const onboarded = useAppStore((s) => s.onboarded);
  useDocumentLang();
  const loadTasks = useTasksStore((s) => s.load);
  const clearTasks = useTasksStore((s) => s.clear);
  const loadPeople = usePeopleStore((s) => s.load);
  const clearPeople = usePeopleStore((s) => s.clear);
  const loadCountdowns = useCountdownStore((s) => s.load);
  const clearCountdowns = useCountdownStore((s) => s.clear);
  const loadHabits = useHabitsStore((s) => s.load);
  const clearHabits = useHabitsStore((s) => s.clear);
  const loadAppearance = useAppStore((s) => s.loadAppearance);
  const loadProjects = useProjectsStore((s) => s.load);
  const clearProjects = useProjectsStore((s) => s.clear);
  const isSignedIn = useAuthStore(selectIsSignedIn);
  const userId = useAuthStore((s) => s.user.id);
  const forceSignOut = useAuthStore((s) => s.forceSignOut);
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    applyAccentTheme(accent);
  }, [accent]);

  useEffect(() => {
    const handleSessionExpired = () => {
      forceSignOut();
      toast.error(t("error.auth.sessionExpired"));
    };
    window.addEventListener("lumo:session-expired", handleSessionExpired);
    return () => window.removeEventListener("lumo:session-expired", handleSessionExpired);
  }, [forceSignOut]);

  useEffect(() => {
    if (isSignedIn) {
      loadTasks();
      loadPeople();
      loadCountdowns(userId);
      loadHabits(userId);
      loadProjects();
      loadAppearance();
    } else {
      clearTasks();
      clearPeople();
      clearCountdowns();
      clearHabits();
      clearProjects();
    }
  }, [isSignedIn, userId, loadTasks, loadPeople, loadCountdowns, loadHabits, clearTasks, clearPeople, clearCountdowns, clearHabits, loadProjects, clearProjects, loadAppearance]);

  useSyncEngine();
  useBackendHeartbeat();
  useIdleSignOut();

  // Backend back after being unreachable: reload what may have failed, so the
  // user never has to refresh the page themselves.
  const reloadAfterReconnect = useCallback(() => {
    if (!selectIsSignedIn(useAuthStore.getState())) return;
    loadTasks();
    loadPeople();
    loadCountdowns(userId);
    loadHabits(userId);
    loadProjects();
    loadAppearance();
  }, [userId, loadTasks, loadPeople, loadCountdowns, loadHabits, loadProjects, loadAppearance]);
  useConnectionMonitor(reloadAfterReconnect);
  const connecting = useConnectionStore((s) => s.status === "connecting");
  const tasksLoadedOnce = useTasksStore((s) => s.loadedOnce);

  // An AI app's connection request (/oauth/consent) needs a signed-in user.
  // When the guard sends a visitor to sign in first, keep the request and come
  // back to it once they land on /today (where every sign-in path ends).
  useEffect(() => {
    const ready = onboarded && isSignedIn;
    if (location.pathname === CONSENT_PATH) {
      if (!ready) rememberConsent(location.search);
      return;
    }
    if (ready && location.pathname === "/today") {
      const resume = takePendingConsent();
      if (resume) navigate(resume, { replace: true });
    }
  }, [location.pathname, location.search, onboarded, isSignedIn, navigate]);

  // Access policy (onboarding gate + mandatory-login gate). Login is required:
  // there is no "continue without an account" path. Public routes (auth,
  // password recovery, email verification, legal) stay reachable signed-out —
  // see `guardRedirect`.
  const redirect = guardRedirect(location.pathname, { onboarded, isSignedIn });
  if (redirect) {
    return <Navigate to={redirect} replace />;
  }

  return (
    <ErrorBoundary>
    <ToastStack />
    <ConnectionBanner />
    {isSignedIn && connecting && !tasksLoadedOnce && <ConnectingScreen />}
    <Suspense fallback={<RouteFallback />}>
    <Routes>
      {/* Stand-alone full-screen pages (own layout, no Shell) */}
      <Route path="/onboarding" element={<OnboardingPage />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route path="/verify-email" element={<VerifyEmailPage />} />
      <Route path="/oauth/github" element={<OAuthGithubPage />} />
      <Route path={CONSENT_PATH} element={<OAuthConsentPage />} />
      <Route path="/legal/privacy" element={<PrivacyPage />} />
      <Route path="/legal/terms" element={<TermsPage />} />

      {/* Shell-wrapped pages */}
      <Route element={<Shell />}>
        <Route index element={<Navigate to="/today" replace />} />
        <Route path="/today" element={<TodayPage />} />
        <Route path="/matrix" element={<MatrixPage />} />
        {/* Focus is a full-screen overlay opened from a task, not a page; old links land on Today. */}
        <Route path="/focus" element={<Navigate to="/today" replace />} />
        <Route path="/habits" element={<HabitsPage />} />
        <Route path="/projects" element={<ProjectsPage />} />
        <Route path="/projects/:id" element={<ProjectDetailPage />} />
        <Route path="/stats" element={<StatsPage />} />
        <Route path="/countdown" element={<CountdownPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/account" element={<AccountPage />} />
        <Route path="/account/change-password" element={<ChangePasswordPage />} />
        <Route path="*" element={<Navigate to="/today" replace />} />
      </Route>
    </Routes>
    </Suspense>
    </ErrorBoundary>
  );
}
