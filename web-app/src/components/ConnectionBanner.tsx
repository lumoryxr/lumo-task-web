import { useEffect, useRef, useState } from "react";
import { requestConnectionCheck, useConnectionStore } from "@/lib/connection";
import { useT } from "@/i18n/useT";
import { useBrowserOnline } from "@/hooks/useBrowserOnline";

/** A blip shorter than this never shows the bar. */
export const BANNER_DELAY_MS = 1_500;
/** How long "reconnected" stays up before the bar goes away. */
export const RECOVERED_MS = 2_000;

type Phase = "hidden" | "down" | "recovered";

/**
 * Thin bar along the top of the window while the backend cannot be reached.
 * It stays until the connection is back (no auto-dismiss), then says
 * "reconnected" for two seconds. Everything on screen stays usable under it.
 */
export function ConnectionBanner() {
  const t = useT();
  const status = useConnectionStore((s) => s.status);
  const online = useBrowserOnline();
  const [phase, setPhase] = useState<Phase>("hidden");
  const phaseRef = useRef(phase);
  phaseRef.current = phase;

  useEffect(() => {
    if (status === "connecting") {
      if (phaseRef.current === "down") return;
      const timer = setTimeout(() => setPhase("down"), BANNER_DELAY_MS);
      return () => clearTimeout(timer);
    }
    if (phaseRef.current !== "down") {
      setPhase("hidden");
      return;
    }
    setPhase("recovered");
    const timer = setTimeout(() => setPhase("hidden"), RECOVERED_MS);
    return () => clearTimeout(timer);
  }, [status]);

  if (phase === "hidden") return null;

  if (phase === "recovered") {
    return (
      <div className="connection-banner connection-banner--ok" role="status" aria-live="polite">
        <span>{t("connection.recovered")}</span>
      </div>
    );
  }

  return (
    <div className="connection-banner" role="status" aria-live="polite">
      <span className="connection-banner__dot" aria-hidden="true" />
      <span className="connection-banner__text">
        {online ? t("connection.banner.server") : t("connection.banner.offline")}
      </span>
      <button type="button" className="connection-banner__retry" onClick={requestConnectionCheck}>
        {t("connection.retry")}
      </button>
    </div>
  );
}
