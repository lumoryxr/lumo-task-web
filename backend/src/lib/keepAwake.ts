/**
 * Keep-awake self-ping for Render's free web service.
 *
 * Render spins a free web service down after ~15 minutes without inbound
 * traffic, and the next visitor then waits about a minute for a cold start.
 * The GitHub "Keep Render backend awake" workflow was meant to prevent that,
 * but GitHub only runs scheduled workflows on a best-effort basis, and in this
 * repository they start many hours late (the daily jobs run 9–17 hours after
 * their cron time), so the backend kept falling asleep.
 *
 * Instead the backend pings its own PUBLIC URL every 10 minutes. The request
 * leaves the instance and comes back in through Render's edge, so Render counts
 * it as inbound traffic, just like a visitor. Nothing outside the repo is
 * needed: no extra service, account or key.
 *
 * Environment:
 *   RENDER_EXTERNAL_URL               set by Render itself on web services; its
 *                                     presence is what turns this on.
 *   LUMO_KEEP_AWAKE_URL               optional: ping this https origin instead.
 *   LUMO_KEEP_AWAKE=0|false|off       turn it off (e.g. to save free hours).
 *   LUMO_KEEP_AWAKE_INTERVAL_MINUTES  1–14, default 10 (must stay under 15).
 *
 * Note: Render's free plan gives 750 instance hours per workspace per month.
 * One service awake all month uses about 744 of them.
 */
import { log } from "./logger.js";

const DEFAULT_INTERVAL_MIN = 10;
const MIN_INTERVAL_MIN = 1;
const MAX_INTERVAL_MIN = 14;
const PING_TIMEOUT_MS = 30_000;
const USER_AGENT = "lumo-keep-awake";

export interface KeepAwakeConfig {
  url: string;
  intervalMs: number;
}

type Env = Record<string, string | undefined>;

function httpsOrigin(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== "https:") return null;
    return u.origin;
  } catch {
    return null;
  }
}

/** Resolve whether to self-ping, which URL and how often. `null` = off. */
export function keepAwakeConfig(env: Env = process.env): KeepAwakeConfig | null {
  const flag = (env.LUMO_KEEP_AWAKE ?? "").trim().toLowerCase();
  if (flag === "0" || flag === "false" || flag === "off") return null;

  const origin = env.LUMO_KEEP_AWAKE_URL
    ? httpsOrigin(env.LUMO_KEEP_AWAKE_URL)
    : httpsOrigin(env.RENDER_EXTERNAL_URL);
  if (!origin) return null;

  let minutes = DEFAULT_INTERVAL_MIN;
  const rawInterval = env.LUMO_KEEP_AWAKE_INTERVAL_MINUTES;
  if (rawInterval !== undefined && rawInterval.trim() !== "") {
    const n = Number(rawInterval);
    if (Number.isFinite(n)) {
      minutes = Math.min(MAX_INTERVAL_MIN, Math.max(MIN_INTERVAL_MIN, Math.round(n)));
    }
  }
  return { url: `${origin}/health`, intervalMs: minutes * 60_000 };
}

/** One ping. Resolves true on a 2xx answer, false otherwise; never throws. */
export async function pingOnce(
  url: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = PING_TIMEOUT_MS,
): Promise<boolean> {
  try {
    const res = await fetchImpl(url, {
      method: "GET",
      headers: { "user-agent": USER_AGENT },
      signal: AbortSignal.timeout(timeoutMs),
    });
    // Drain the body so the connection can be reused.
    await res.arrayBuffer().catch(() => undefined);
    return res.ok;
  } catch {
    return false;
  }
}

export interface KeepAwakeHandle {
  stop(): void;
}

export interface StartKeepAwakeOptions {
  env?: Env;
  fetchImpl?: typeof fetch;
  /** Tests only: tick faster than the configured minutes. */
  intervalMsOverride?: number;
}

/**
 * Start the self-ping timer if the environment calls for it. The timer is
 * unref'd so it never keeps the process alive on shutdown.
 */
export function startKeepAwake(opts: StartKeepAwakeOptions = {}): KeepAwakeHandle | null {
  const cfg = keepAwakeConfig(opts.env ?? process.env);
  if (!cfg) return null;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const intervalMs = opts.intervalMsOverride ?? cfg.intervalMs;

  let reportedOk = false;
  let failures = 0;
  let inFlight = false;

  const tick = async () => {
    if (inFlight) return;
    inFlight = true;
    try {
      const ok = await pingOnce(cfg.url, fetchImpl);
      if (ok) {
        if (!reportedOk || failures > 0) {
          log("info", { msg: "keep-awake ping ok", url: cfg.url, afterFailures: failures });
        }
        reportedOk = true;
        failures = 0;
      } else {
        failures += 1;
        log("warn", { msg: "keep-awake ping failed", url: cfg.url, failures });
      }
    } finally {
      inFlight = false;
    }
  };

  const timer = setInterval(() => void tick(), intervalMs);
  timer.unref();
  log("info", { msg: "keep-awake enabled", url: cfg.url, intervalMinutes: Math.round(cfg.intervalMs / 60_000) });

  return {
    stop() {
      clearInterval(timer);
    },
  };
}
