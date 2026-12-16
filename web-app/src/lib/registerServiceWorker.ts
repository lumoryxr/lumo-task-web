/**
 * Register the offline service worker on the web. Not in the desktop app: it
 * loads from file://, where there is no sw.js to fetch and registering only
 * throws an error on every launch.
 *
 * This used to be an inline `<script>` in index.html; it lives in the bundle
 * now because the Content Security Policy (csp.ts) allows no inline script.
 */
export function registerServiceWorker(win: Window = window): void {
  if (!("serviceWorker" in win.navigator) || win.location.protocol === "file:") return;
  win.addEventListener("load", () => {
    win.navigator.serviceWorker.register("/sw.js").catch(() => {
      // Offline support is optional; the app works without it.
    });
  });
}
