import { useT } from "@/i18n/useT";

/**
 * Suspense fallback shown while a lazily-loaded route chunk downloads.
 *
 * Route-level code splitting means each page arrives as a separate chunk, so a
 * brief load can occur on first navigation to a page. This keeps that moment
 * calm: a centered spinner + label, themed with CSS tokens, announced politely
 * to screen readers. The spinner stops under the OS reduce-motion preference
 * (see `.route-fallback__spinner` in index.css).
 */
export function RouteFallback() {
  const t = useT();
  return (
    <div
      className="route-fallback"
      role="status"
      aria-live="polite"
    >
      <div className="route-fallback__spinner" aria-hidden="true" />
      <span className="route-fallback__label">{t("app.loading")}</span>
    </div>
  );
}
