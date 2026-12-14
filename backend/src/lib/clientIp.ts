/**
 * Trusted-proxy-aware client IP resolution for rate limiting / audit.
 *
 * X-Forwarded-For is a comma-separated chain where each proxy APPENDS the
 * address it received the request from. The left-most entry is therefore fully
 * attacker-controlled (a direct client can send any XFF it likes), so keying a
 * rate limiter on `xff.split(",")[0]` lets an attacker rotate the header and
 * defeat the limit — unlimited login brute force.
 *
 * We instead trust only the entries our own infrastructure appended. How many
 * that is depends on the host, so it is configurable, in this order:
 *
 *   1. LUMO_CLIENT_IP_HEADER — a header the edge sets to the real client IP and
 *      a client cannot forge through it (e.g. `cf-connecting-ip`,
 *      `true-client-ip`). Used when present and a valid IP.
 *   2. LUMO_TRUSTED_PROXY_HOPS=N — the N-th X-Forwarded-For entry from the
 *      right (default 1, the right-most).
 *      LUMO_TRUSTED_PROXY_HOPS=private — the right-most entry that is NOT a
 *      private / internal address: skips the platform's own internal hops
 *      (e.g. Render's 10.x load balancers) without counting them.
 *   3. X-Real-IP, then "unknown".
 *
 * In production a resolved address that is private means the setting doesn't
 * match the host (every user would share one rate-limit bucket), so that is
 * logged as a warning, at most once an hour. The first requests after start-up
 * also log the SHAPE of the proxy headers (how many XFF entries, which are
 * private or public, which known headers are present) without any address, so
 * the right setting can be read off the logs.
 */
import type { Context } from "hono";
import { isIP } from "node:net";
import { isBlockedAddress } from "./ssrf.js";
import { log } from "./logger.js";

/** Minimal shape we need from a request — keeps the helper unit-testable. */
interface HeaderSource {
  header(name: string): string | undefined;
}

export type HopSetting = number | "private";

export function trustedProxyHops(): HopSetting {
  const raw = (process.env.LUMO_TRUSTED_PROXY_HOPS ?? "1").trim().toLowerCase();
  if (raw === "private") return "private";
  const n = parseInt(raw, 10);
  return Number.isFinite(n) && n >= 1 ? n : 1;
}

/**
 * The hop count for X-Forwarded-* headers whose values aren't addresses (host,
 * proto), where "private" can't be applied: it counts as 1, the right-most.
 */
export function trustedProxyHopCount(): number {
  const h = trustedProxyHops();
  return h === "private" ? 1 : h;
}

function clientIpHeader(): string | null {
  const name = (process.env.LUMO_CLIENT_IP_HEADER ?? "").trim().toLowerCase();
  return name || null;
}

/** Strip an IPv6 bracket form / port-less value and return it if it is an IP. */
function asIp(value: string | undefined): string | null {
  if (!value) return null;
  const v = value.trim().replace(/^\[|\]$/g, "");
  return isIP(v) ? v : null;
}

/** Private, loopback, link-local, CGNAT or reserved — not a public client address. */
export function isInternalAddress(ip: string): boolean {
  return isBlockedAddress(ip);
}

function xffEntries(req: HeaderSource): string[] {
  const xff = req.header("x-forwarded-for");
  if (!xff) return [];
  return xff.split(",").map((s) => s.trim()).filter(Boolean);
}

function fromXff(parts: string[], hops: HopSetting): string | null {
  if (parts.length === 0) return null;
  if (hops === "private") {
    for (let i = parts.length - 1; i >= 0; i--) {
      const ip = asIp(parts[i]);
      if (ip && !isInternalAddress(ip)) return ip;
    }
    // Every hop internal (e.g. a LAN deployment): the left-most is the client.
    return parts[0];
  }
  return parts[Math.max(0, parts.length - hops)];
}

export function getClientIp(c: Context | { req: HeaderSource }): string {
  const req = c.req as HeaderSource;
  const header = clientIpHeader();
  if (header) {
    const ip = asIp(req.header(header));
    if (ip) return ip;
  }
  const fromChain = fromXff(xffEntries(req), trustedProxyHops());
  if (fromChain) return fromChain;
  const real = req.header("x-real-ip")?.trim();
  return real || "unknown";
}

// ── Diagnostics ──────────────────────────────────────────────────────────────

/** Proxy headers worth knowing about when choosing the setting above. */
const KNOWN_HEADERS = [
  "x-forwarded-for",
  "x-real-ip",
  "cf-connecting-ip",
  "true-client-ip",
  "x-client-ip",
  "fly-client-ip",
  "x-vercel-forwarded-for",
  "cf-ray",
  "rndr-id",
] as const;

type Kind = "public" | "private" | "invalid";
const kindOf = (v: string | undefined): Kind => {
  const ip = asIp(v);
  return ip ? (isInternalAddress(ip) ? "private" : "public") : "invalid";
};

/**
 * The shape of a request's proxy headers, with no address in it: which known
 * headers are present, each X-Forwarded-For entry as public/private, where the
 * client-IP headers' values sit in that chain, and what was resolved.
 */
export function proxyHeaderShape(req: HeaderSource) {
  const parts = xffEntries(req);
  const present = KNOWN_HEADERS.filter((h) => req.header(h) != null);
  const positionInXff = (h: string): number | null => {
    const ip = asIp(req.header(h));
    if (!ip) return null;
    const i = parts.findIndex((p) => asIp(p) === ip);
    return i < 0 ? null : i;
  };
  const resolved = getClientIp({ req });
  return {
    headers: present,
    xffCount: parts.length,
    xffKinds: parts.map((p) => kindOf(p)),
    cfConnectingIpKind: req.header("cf-connecting-ip") ? kindOf(req.header("cf-connecting-ip")) : null,
    cfConnectingIpXffIndex: positionInXff("cf-connecting-ip"),
    trueClientIpKind: req.header("true-client-ip") ? kindOf(req.header("true-client-ip")) : null,
    trueClientIpXffIndex: positionInXff("true-client-ip"),
    hops: String(trustedProxyHops()),
    header: clientIpHeader(),
    resolvedKind: resolved === "unknown" ? "unknown" : kindOf(resolved),
  };
}

const DIAG_SAMPLES = 20;
const PRIVATE_WARN_EVERY_MS = 60 * 60_000;
let diagLeft = DIAG_SAMPLES;
let lastPrivateWarn = 0;

/**
 * Called once per request (not in tests). Logs the header shape for the first
 * requests after start-up, and warns in production when the resolved client
 * address is internal.
 */
export function noteClientIp(req: HeaderSource, now: number = Date.now()): void {
  if (diagLeft > 0 && req.header("x-forwarded-for") != null) {
    diagLeft--;
    log("info", { msg: "client_ip.shape", ...proxyHeaderShape(req) });
  }
  if (process.env.NODE_ENV !== "production") return;
  const ip = getClientIp({ req });
  if (ip !== "unknown" && asIp(ip) && isInternalAddress(ip) && now - lastPrivateWarn >= PRIVATE_WARN_EVERY_MS) {
    lastPrivateWarn = now;
    log("warn", {
      msg: "client_ip.private",
      detail: "The resolved client IP is a private address, so per-IP rate limits are shared by everyone. Set LUMO_CLIENT_IP_HEADER or LUMO_TRUSTED_PROXY_HOPS.",
      ...proxyHeaderShape(req),
    });
  }
}

/** Test hook: start the diagnostic sampling and warning clock afresh. */
export function __resetClientIpDiagnostics(samples = DIAG_SAMPLES): void {
  diagLeft = samples;
  lastPrivateWarn = 0;
}
