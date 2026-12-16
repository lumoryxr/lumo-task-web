/**
 * Provider-agnostic transactional email.
 *
 * A single `sendEmail()` seam so the rest of the app never talks to a specific
 * provider. Two transports, selected by environment:
 *
 *   • Resend (HTTPS)  — when LUMO_EMAIL_PROVIDER=resend and LUMO_RESEND_API_KEY
 *     is set. A plain REST call (no SDK), from LUMO_EMAIL_FROM.
 *   • Dev / no-op     — otherwise. In non-production it captures messages in an
 *     in-memory outbox (so tests and local flows can read the link) and logs a
 *     one-line, secret-free record. In production with no provider configured it
 *     logs a loud error and sends nothing — the "flip on with your key" state.
 *
 * Add another provider by extending the switch, not by calling it from a route.
 * NEVER log the message body (it can carry a reset link/token); the audit line
 * carries only `to` + `subject`.
 */
import { maskEmail } from "./emailTemplates.js";

/** A subject safe to log: runs of 4+ digits (one-time codes) become "####". */
export function subjectForLog(subject: string): string {
  return subject.replace(/\d{4,}/g, "####");
}

export interface EmailMessage {
  to: string;
  subject: string;
  /** Plain-text body (always provided; the reset link lives here). */
  text: string;
  /** Optional HTML body. */
  html?: string;
}

// Dev-only capture so tests / local runs can read what "would have been sent".
// Never populated in production.
const outbox: EmailMessage[] = [];

/** Drain and return everything captured by the dev transport (test helper). */
export function drainOutbox(): EmailMessage[] {
  const copy = outbox.slice();
  outbox.length = 0;
  return copy;
}

function isProd(): boolean {
  return process.env.NODE_ENV === "production";
}

async function sendViaResend(msg: EmailMessage, apiKey: string): Promise<boolean> {
  const from = process.env.LUMO_EMAIL_FROM;
  if (!from) {
    console.error("[email] LUMO_EMAIL_FROM is not set; cannot send via Resend.");
    return false;
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from,
      to: [msg.to],
      subject: msg.subject,
      text: msg.text,
      ...(msg.html ? { html: msg.html } : {}),
    }),
  });
  if (!res.ok) {
    // Log the status only — never the body (it echoes the message).
    console.error(`[email] Resend send failed with status ${res.status}`);
    return false;
  }
  return true;
}

/**
 * Send a transactional email. Never throws, and resolves even when no provider
 * is configured. Resolves `true` when the message was handed to the provider (or
 * captured by the dev transport) and `false` when it was not sent.
 *
 * Callers that must not reveal whether an address exists (forgot-password)
 * ignore the result. Callers where the user waits for the message (a
 * verification code) report a `false` so the user isn't left waiting.
 */
export async function sendEmail(msg: EmailMessage): Promise<boolean> {
  // Normalize identically to the boot guard (lib/email-policy) so a case/space
  // variant like "Resend" or "  resend " that PASSES startup validation also
  // actually selects the transport here — otherwise it would silently fall
  // through to the no-op branch and drop the email, defeating the guard.
  const provider = process.env.LUMO_EMAIL_PROVIDER?.trim().toLowerCase();
  // The recipient is masked and digit runs in the subject are hidden: code
  // emails carry the one-time code in the subject, and the log must not.
  const audit = { ts: new Date().toISOString(), email: true, to: maskEmail(msg.to), subject: subjectForLog(msg.subject) };

  try {
    if (provider === "resend" && process.env.LUMO_RESEND_API_KEY) {
      const sent = await sendViaResend(msg, process.env.LUMO_RESEND_API_KEY);
      console.log(JSON.stringify({ ...audit, transport: "resend", sent }));
      return sent;
    }

    if (isProd()) {
      console.error(
        "[email] No email provider configured; message NOT sent. " +
          "Set LUMO_EMAIL_PROVIDER=resend, LUMO_RESEND_API_KEY, and LUMO_EMAIL_FROM to enable delivery.",
      );
      return false;
    }

    // Dev transport: capture for tests/local, log a secret-free line.
    outbox.push(msg);
    console.log(JSON.stringify({ ...audit, transport: "dev" }));
    return true;
  } catch (err) {
    console.error("[email] send failed:", err instanceof Error ? err.message : err);
    return false;
  }
}
