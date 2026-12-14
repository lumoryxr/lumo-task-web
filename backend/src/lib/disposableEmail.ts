/**
 * Whether an email address is at a disposable / throwaway domain.
 *
 * A verified email unlocks the larger free AI quota tier, so binding one must
 * cost a real mailbox. Addresses at known throwaway services (and any of their
 * subdomains) can't be bound. LUMO_BLOCKED_EMAIL_DOMAINS (comma-separated) adds
 * domains without a code change.
 */
import { DISPOSABLE_DOMAINS_LIST } from "./data/disposableDomains.js";

let builtIn: Set<string> | null = null;

function builtInDomains(): Set<string> {
  if (!builtIn) {
    builtIn = new Set(DISPOSABLE_DOMAINS_LIST.split("\n").map((d) => d.trim()).filter(Boolean));
  }
  return builtIn;
}

function extraDomains(): string[] {
  return (process.env.LUMO_BLOCKED_EMAIL_DOMAINS ?? "")
    .split(",")
    .map((d) => d.trim().toLowerCase().replace(/^@/, ""))
    .filter(Boolean);
}

export function isDisposableEmail(email: string): boolean {
  const at = email.lastIndexOf("@");
  if (at < 0) return false;
  const domain = email.slice(at + 1).trim().toLowerCase().replace(/\.$/, "");
  if (!domain) return false;
  const extra = new Set(extraDomains());
  const blocked = (d: string) => builtInDomains().has(d) || extra.has(d);
  // The domain itself or any parent: a.b.mailinator.com → b.mailinator.com → mailinator.com
  const labels = domain.split(".");
  for (let i = 0; i < labels.length - 1; i++) {
    if (blocked(labels.slice(i).join("."))) return true;
  }
  return false;
}
