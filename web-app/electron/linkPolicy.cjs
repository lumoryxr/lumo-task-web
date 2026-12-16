"use strict";

/**
 * What the desktop app lets a page open or navigate to.
 *
 * The renderer shows content that comes from the user's data, AI replies and
 * the cloud, so a link in it must never become a way to launch an arbitrary
 * program (`file:`, `smb:`, a custom protocol handler…) or to load a foreign
 * page inside the app window, where it would sit next to the preload bridge.
 *
 * - External links: only https, mailto, and http to this machine (a local
 *   self-hosted server) are handed to the system; everything else is dropped.
 * - Navigation: the app window may only move within its own index.html
 *   (hash routes never navigate); anything else is blocked, and a safe
 *   external URL is opened in the system browser instead.
 */

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Longest URL handed to the system; longer ones are dropped. */
const MAX_EXTERNAL_URL_LENGTH = 4096;

function parse(raw) {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_EXTERNAL_URL_LENGTH) return null;
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

/** May `raw` be passed to `shell.openExternal`? */
function isSafeExternalUrl(raw) {
  const url = parse(raw);
  if (!url) return false;
  if (url.protocol === "https:") return url.hostname.length > 0 && !url.username && !url.password;
  if (url.protocol === "mailto:") return true;
  if (url.protocol === "http:") return LOOPBACK_HOSTS.has(url.hostname) && !url.username && !url.password;
  return false;
}

/** Is `target` the app's own page (same file, any hash or query)? */
function isAppNavigation(target, appUrl) {
  const to = parse(target);
  const app = parse(appUrl);
  if (!to || !app) return false;
  return to.protocol === app.protocol && to.host === app.host && to.pathname === app.pathname;
}

module.exports = { isSafeExternalUrl, isAppNavigation, MAX_EXTERNAL_URL_LENGTH };
