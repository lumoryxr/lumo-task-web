import { configuredWebOrigin } from "./appBaseUrl.js";
/**
 * Production settings that don't stop the server but weaken it. Returned as
 * plain strings so index.ts can log them at boot and tests can check them.
 * Only evaluated when NODE_ENV=production; dev, tests and desktop get none.
 */
export function productionConfigWarnings(env: NodeJS.ProcessEnv = process.env): string[] {
  if (env.NODE_ENV !== "production") return [];
  const out: string[] = [];
  if (!configuredWebOrigin(env)) {
    out.push(
      "Neither LUMO_APP_BASE_URL nor a web origin in LUMO_ALLOWED_ORIGINS is set: links and OAuth redirects " +
        "are built from the request's Host header, which a client controls. List the web app's address in " +
        "LUMO_ALLOWED_ORIGINS (first) or set LUMO_APP_BASE_URL.",
    );
  }
  const explicit = env.LUMO_APP_BASE_URL?.trim().replace(/\/+$/, "");
  const allowed = (env.LUMO_ALLOWED_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (explicit && allowed.length > 0) {
    const covered = allowed.some((o) => (o.startsWith(".") ? explicit.endsWith(o) : o.replace(/\/+$/, "") === explicit));
    if (!covered) {
      out.push(
        `LUMO_APP_BASE_URL (${explicit}) is not in LUMO_ALLOWED_ORIGINS, so the web app can't call the API from there: ` +
          "sign-in returns, AI-app consent and emailed links would land on the wrong site. " +
          "Point it at the web app, or clear it to use the first entry of LUMO_ALLOWED_ORIGINS.",
      );
    }
  }
  if ((env.LUMO_ALLOW_PRIVATE_OUTBOUND ?? "").trim() === "1") {
    out.push(
      "LUMO_ALLOW_PRIVATE_OUTBOUND=1 on a server: users' AI base URLs may reach private and metadata addresses (SSRF). " +
        "Only the desktop app should set it.",
    );
  }
  return out;
}
