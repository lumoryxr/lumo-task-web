/**
 * Security · the email send log line holds no secrets.
 *
 * Code emails carry the one-time code in the subject ("Lumo 验证码 123456"),
 * and the send log line used to print the subject and the full recipient, so
 * anyone reading the platform logs could use a fresh code (bind an email,
 * confirm a deletion). The line now masks the address and hides digit runs.
 */
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { sendEmail, subjectForLog, drainOutbox } from "../../lib/email.js";
import { codeEmail, reauthCodeEmail } from "../../lib/emailTemplates.js";

async function captureLogs(fn: () => Promise<unknown>): Promise<string> {
  const lines: string[] = [];
  const orig = console.log;
  console.log = (...args: unknown[]) => {
    lines.push(args.map(String).join(" "));
  };
  try {
    await fn();
  } finally {
    console.log = orig;
  }
  return lines.join("\n");
}

describe("email send log", () => {
  test("a code email's log line has neither the code nor the full address", async () => {
    for (const tpl of [codeEmail("483920", 10), reauthCodeEmail("771205", 10)]) {
      const code = /\d{6}/.exec(tpl.subject)![0];
      const out = await captureLogs(() => sendEmail({ to: "someone.private@example.com", ...tpl }));
      assert.ok(out.includes("email"), "a log line was written");
      assert.ok(!out.includes(code), `code ${code} must not be logged`);
      assert.ok(!out.includes("someone.private@"), "recipient must be masked");
      assert.ok(out.includes("@example.com"), "the domain stays for debugging");
    }
    drainOutbox();
  });

  test("subjectForLog hides runs of 4+ digits and keeps the rest", () => {
    assert.equal(subjectForLog("Lumo 验证码 123456"), "Lumo 验证码 ####");
    assert.equal(subjectForLog("Lumo v3.1.10 release"), "Lumo v3.1.10 release");
    assert.equal(subjectForLog("Reset your password"), "Reset your password");
  });
});
