import { dbMode } from "../db/client.js";

/**
 * May outbound calls made on a user's behalf (their AI base URL) reach
 * private, loopback or link-local addresses?
 *
 * Desktop: yes. The backend runs on the user's own machine, and a local model
 * server (Ollama, LM Studio on localhost) is a normal setup.
 * Server: never. A user-supplied URL pointing at 169.254.169.254 or an
 * internal service is SSRF, and the request carries their API key.
 *
 * This used to be inferred from the database mode alone (`dbMode() !== "cloud"`),
 * so a server that moved to a local SQLite file or a Turso replica would have
 * quietly started allowing private targets. Now:
 *   1. LUMO_ALLOW_PRIVATE_OUTBOUND=1 / =0 decides, when set (the desktop app
 *      sets 1 when it starts its bundled backend).
 *   2. Otherwise NODE_ENV=production means a server → not allowed.
 *   3. Otherwise (dev, tests, older desktop builds) fall back to the old rule.
 */
export function allowPrivateOutbound(): boolean {
  const flag = (process.env.LUMO_ALLOW_PRIVATE_OUTBOUND ?? "").trim();
  if (flag === "1") return true;
  if (flag === "0") return false;
  if (process.env.NODE_ENV === "production") return false;
  return dbMode() !== "cloud";
}
