/**
 * Strip credentials out of free text before it reaches a log line or an Error
 * message that a log line will carry.
 *
 * `redactForLog` (logger.ts) only redacts by object KEY. It cannot see inside
 * strings, and the LLM client used to put a provider's raw error body and the
 * full request URL into one. Providers echo key fragments in those bodies
 * ("Incorrect API key provided: sk-ab…xyz"), and some put keys in the query
 * string. These helpers are the string-level counterpart.
 */

const MAX_LEN = 300;

/** Origin + path only: no userinfo, query or fragment. Unparseable → "[url]". */
export function safeUrlForLog(raw: string): string {
  try {
    const u = new URL(raw);
    return `${u.protocol}//${u.host}${u.pathname}`;
  } catch {
    return "[url]";
  }
}

/**
 * Mask anything key-like in `text` and cap its length.
 * `known` are exact secrets the caller holds (the API key it just sent); they
 * are removed first, along with any trailing fragment of 6+ characters that a
 * provider may echo back.
 */
export function scrubSecrets(text: string, known: Array<string | null | undefined> = []): string {
  let out = String(text ?? "");
  for (const k of known) {
    if (!k || k.length < 8) continue;
    out = out.split(k).join("[REDACTED]");
    // Providers often echo only the end of the key (e.g. "...wxyz1234").
    const tail = k.slice(-6);
    out = out.split(tail).join("[REDACTED]");
  }
  out = out
    // URLs: drop query strings, which may carry ?key=… or tokens.
    .replace(/(https?:\/\/[^\s?#"']+)\?[^\s"']*/gi, "$1")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED]")
    // Common key shapes: sk-…, sk-ant-…, pk-…, rk-…, AIza… (Google), long hex/base64 runs.
    .replace(/\b(?:sk|pk|rk)-[A-Za-z0-9_*.-]{6,}/g, "[REDACTED]")
    .replace(/\bAIza[0-9A-Za-z_-]{20,}/g, "[REDACTED]")
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, "[REDACTED]");
  return out.length > MAX_LEN ? out.slice(0, MAX_LEN) + "…" : out;
}
