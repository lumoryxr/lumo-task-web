import type { Plugin } from "vite";

/**
 * Content Security Policy for the built app (web and desktop).
 *
 * The app keeps its session token in localStorage, so a script injected into
 * the page could read it and the 30-day refresh token with it. This policy
 * means only the app's own bundled scripts run: no inline `<script>`, no
 * `eval`, no script from another site. It goes into `index.html` as a
 * `<meta>` tag at build time only, so it covers the desktop app (loaded from
 * `file://`, where there are no response headers) and every web host alike,
 * while `npm run dev` keeps working (Vite's dev server injects inline scripts).
 *
 * - `file:` sits next to `'self'` for the desktop app's own files.
 * - `connect-src` allows any https origin because the API base, a self-hosted
 *   sync server and the user's own AI endpoint are all configurable, plus the
 *   desktop app's local backend on 127.0.0.1.
 * - Styles allow inline (React `style` props, component libraries); images
 *   allow https for avatars and `data:`/`blob:` for generated pictures.
 */
export const CSP_DIRECTIVES: ReadonlyArray<readonly [string, string]> = [
  ["default-src", "'self' file:"],
  ["script-src", "'self' file:"],
  ["style-src", "'self' file: 'unsafe-inline' https://fonts.googleapis.com"],
  ["font-src", "'self' file: data: https://fonts.gstatic.com"],
  ["img-src", "'self' file: data: blob: https:"],
  ["media-src", "'self' file: data: blob:"],
  ["connect-src", "'self' file: https: http://127.0.0.1:* http://localhost:*"],
  ["worker-src", "'self' file: blob:"],
  ["manifest-src", "'self'"],
  ["frame-src", "'none'"],
  ["object-src", "'none'"],
  ["base-uri", "'self'"],
  ["form-action", "'self'"],
];

export function buildCsp(directives = CSP_DIRECTIVES): string {
  return directives.map(([name, value]) => `${name} ${value}`).join("; ");
}

/** Vite plugin: put the CSP `<meta>` first in `<head>` of the production build. */
export function cspPlugin(): Plugin {
  return {
    name: "lumo-csp",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler: () => [
        {
          tag: "meta",
          attrs: { "http-equiv": "Content-Security-Policy", content: buildCsp() },
          injectTo: "head-prepend",
        },
      ],
    },
  };
}
