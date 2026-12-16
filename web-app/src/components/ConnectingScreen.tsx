import { useEffect, useState } from "react";
import { requestConnectionCheck, useConnectionStore } from "@/lib/connection";
import { useT } from "@/i18n/useT";
import { useBrowserOnline } from "@/hooks/useBrowserOnline";

/**
 * Full-window view for a signed-in user whose data has not loaded yet because
 * the backend cannot be reached (typically a Render cold start, 30–60 s).
 * Shown instead of an empty task list that would look like lost data; it
 * disappears by itself once the backend answers and the data loads.
 */
export function ConnectingScreen() {
  const t = useT();
  const downSince = useConnectionStore((s) => s.downSince);
  const online = useBrowserOnline();
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, []);

  const waited = downSince ? Math.max(0, Math.floor((now - downSince) / 1000)) : 0;

  return (
    <div className="connecting-screen" role="status" aria-live="polite">
      <div className="route-fallback__spinner" aria-hidden="true" />
      <h1 className="connecting-screen__title">
        {online ? t("connection.screen.title") : t("connection.screen.offlineTitle")}
      </h1>
      <p className="connecting-screen__body">
        {online ? t("connection.screen.body") : t("connection.screen.offlineBody")}
      </p>
      {waited >= 3 && (
        <p className="connecting-screen__waited">{t("connection.screen.waited").replace("{n}", String(waited))}</p>
      )}
      <button type="button" className="connecting-screen__retry" onClick={requestConnectionCheck}>
        {t("connection.retryNow")}
      </button>
    </div>
  );
}
