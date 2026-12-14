/**
 * Bodies of the transactional emails. Every message carries a plain-text body
 * (text-only clients, and the line the tests read) plus a small HTML body.
 * Code and notice emails are bilingual (Chinese first, then English) because the
 * account's language isn't known to the server.
 */

/** Escape text interpolated into an HTML email body. */
export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) =>
    ch === "&" ? "&amp;" : ch === "<" ? "&lt;" : ch === ">" ? "&gt;" : ch === '"' ? "&quot;" : "&#39;",
  );
}

const SHELL_OPEN =
  `<!doctype html><html><body style="font-family:system-ui,-apple-system,'Segoe UI',sans-serif;` +
  `color:#1a1a1a;line-height:1.6;max-width:32rem;margin:0 auto">`;
const SHELL_CLOSE = `</body></html>`;

/**
 * Minimal HTML body for an action email (password reset). The clickable link
 * lives in an <a href> AND as a copy-paste span — an href attribute is never
 * subject to the plain-text line-wrapping that truncates a long inline URL.
 */
export function actionEmailHtml(opts: { name: string; intro: string; link: string; cta: string; footer: string }): string {
  const href = escapeHtml(opts.link);
  return (
    SHELL_OPEN +
    `<p>Hi ${escapeHtml(opts.name)},</p>` +
    `<p>${escapeHtml(opts.intro)}</p>` +
    `<p><a href="${href}" style="display:inline-block;padding:10px 18px;background:#4f46e5;color:#fff;border-radius:8px;text-decoration:none">${escapeHtml(opts.cta)}</a></p>` +
    `<p style="color:#555;font-size:13px">If the button doesn't work, copy and paste this link into your browser:<br><span style="word-break:break-all">${href}</span></p>` +
    `<p style="color:#888;font-size:12px">${escapeHtml(opts.footer)}</p>` +
    SHELL_CLOSE
  );
}

/** Hide most of an address: "jalen@example.com" → "j***n@example.com". */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  if (at < 1) return "***";
  const local = email.slice(0, at);
  const domain = email.slice(at);
  const masked = local.length <= 2 ? `${local[0]}***` : `${local[0]}***${local[local.length - 1]}`;
  return masked + domain;
}

/** The verification-code email: the code in the subject and the body, no links. */
export function codeEmail(code: string, minutes: number): { subject: string; text: string; html: string } {
  const zh1 = `你的 Lumo 验证码是 ${code}，${minutes} 分钟内有效，只能用一次。`;
  const zh2 = "如果不是你本人操作，请忽略这封邮件，你的账号不会有任何变化。";
  const en1 = `Your Lumo verification code is ${code}. It works once and expires in ${minutes} minutes.`;
  const en2 = "If you didn't ask for it, ignore this email; nothing on your account changes.";
  return {
    subject: `Lumo 验证码 ${code}`,
    text: `${zh1}\n${zh2}\n\n${en1}\n${en2}`,
    html:
      SHELL_OPEN +
      `<p>你的 Lumo 验证码 / Your Lumo verification code:</p>` +
      `<p style="font-size:28px;font-weight:600;letter-spacing:6px;margin:12px 0">${escapeHtml(code)}</p>` +
      `<p>${escapeHtml(`${minutes} 分钟内有效，只能用一次。`)} ${escapeHtml(zh2)}</p>` +
      `<hr style="border:none;border-top:1px solid #eee;margin:20px 0">` +
      `<p style="color:#555;font-size:13px">${escapeHtml(en1)}<br>${escapeHtml(en2)}</p>` +
      SHELL_CLOSE,
  };
}

/** A code that confirms deleting the account. Says plainly what it is for. */
export function reauthCodeEmail(code: string, minutes: number): { subject: string; text: string; html: string } {
  const zh1 = `你正在删除 Lumo 账号。确认码是 ${code}，${minutes} 分钟内有效，只能用一次。`;
  const zh2 = "如果不是你本人操作，请不要把这个码告诉任何人，并尽快登录 Lumo 修改密码。";
  const en1 = `You're deleting your Lumo account. Your confirmation code is ${code}. It works once and expires in ${minutes} minutes.`;
  const en2 = "If this wasn't you, don't share the code with anyone, and sign in to Lumo to change your password.";
  return {
    subject: `Lumo 删除账号确认码 ${code}`,
    text: `${zh1}\n${zh2}\n\n${en1}\n${en2}`,
    html:
      SHELL_OPEN +
      `<p>${escapeHtml("你正在删除 Lumo 账号 / You're deleting your Lumo account.")}</p>` +
      `<p style="font-size:28px;font-weight:600;letter-spacing:6px;margin:12px 0">${escapeHtml(code)}</p>` +
      `<p>${escapeHtml(`${minutes} 分钟内有效，只能用一次。`)} ${escapeHtml(zh2)}</p>` +
      `<hr style="border:none;border-top:1px solid #eee;margin:20px 0">` +
      `<p style="color:#555;font-size:13px">${escapeHtml(en1)}<br>${escapeHtml(en2)}</p>` +
      SHELL_CLOSE,
  };
}

/** Sent to the OLD address after the account's email was changed. */
export function emailReplacedNotice(newAddress: string): { subject: string; text: string; html: string } {
  const masked = maskEmail(newAddress);
  const zh1 = `你的 Lumo 账号绑定的邮箱已经换成 ${masked}，这个地址以后不再接收账号邮件。`;
  const zh2 = "如果不是你本人操作，请尽快登录 Lumo 修改密码，并重新绑定你的邮箱。";
  const en1 = `The email on your Lumo account was changed to ${masked}. This address won't get account email any more.`;
  const en2 = "If you didn't do this, sign in to Lumo, change your password and bind your email again.";
  return {
    subject: "Lumo 账号邮箱已更换 / Your Lumo email was changed",
    text: `${zh1}\n${zh2}\n\n${en1}\n${en2}`,
    html:
      SHELL_OPEN +
      `<p>${escapeHtml(zh1)}</p><p>${escapeHtml(zh2)}</p>` +
      `<hr style="border:none;border-top:1px solid #eee;margin:20px 0">` +
      `<p style="color:#555;font-size:13px">${escapeHtml(en1)}<br>${escapeHtml(en2)}</p>` +
      SHELL_CLOSE,
  };
}
