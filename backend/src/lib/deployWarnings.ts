/**
 * Production settings that don't stop the server but weaken it. Returned as
 * plain strings so index.ts can log them at boot and tests can check them.
 * Only evaluated when NODE_ENV=production; dev, tests and desktop get none.
 */
export function productionConfigWarnings(env: NodeJS.ProcessEnv = process.env): string[] {
  if (env.NODE_ENV !== "production") return [];
  const out: string[] = [];
  if (!env.LUMO_APP_BASE_URL?.trim()) {
    out.push(
      "LUMO_APP_BASE_URL is not set: links and OAuth redirects are built from the request's Host header, " +
        "which a client controls. Set it to the public web address.",
    );
  }
  if ((env.LUMO_ALLOW_PRIVATE_OUTBOUND ?? "").trim() === "1") {
    out.push(
      "LUMO_ALLOW_PRIVATE_OUTBOUND=1 on a server: users' AI base URLs may reach private and metadata addresses (SSRF). " +
        "Only the desktop app should set it.",
    );
  }
  return out;
}
