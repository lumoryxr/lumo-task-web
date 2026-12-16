/**
 * Desktop link and navigation policy (electron/linkPolicy.cjs).
 *
 * A link in the renderer reaches `shell.openExternal`, which can launch any
 * registered protocol handler, so only https, mailto and http to this machine
 * may pass; and the app window may never navigate away from its own page.
 */
import { describe, it, expect } from "vitest";
import { createRequire } from "node:module";

interface LinkPolicyModule {
  isSafeExternalUrl: (raw: unknown) => boolean;
  isAppNavigation: (target: string, appUrl: string) => boolean;
  MAX_EXTERNAL_URL_LENGTH: number;
}

const require = createRequire(import.meta.url);
const { isSafeExternalUrl, isAppNavigation, MAX_EXTERNAL_URL_LENGTH } =
  require("../../../electron/linkPolicy.cjs") as LinkPolicyModule;

describe("isSafeExternalUrl", () => {
  it("allows https and mailto", () => {
    expect(isSafeExternalUrl("https://github.com/login/oauth/authorize?client_id=x")).toBe(true);
    expect(isSafeExternalUrl("https://web.lumoryxr.com/#/account")).toBe(true);
    expect(isSafeExternalUrl("mailto:support@example.com")).toBe(true);
  });

  it("allows http only to this machine", () => {
    expect(isSafeExternalUrl("http://localhost:8080/")).toBe(true);
    expect(isSafeExternalUrl("http://127.0.0.1:47291/v1")).toBe(true);
    expect(isSafeExternalUrl("http://[::1]:3000/")).toBe(true);
    expect(isSafeExternalUrl("http://example.com/")).toBe(false);
    expect(isSafeExternalUrl("http://192.168.1.10/")).toBe(false);
  });

  it("drops every other scheme", () => {
    for (const url of [
      "file:///C:/Windows/System32/calc.exe",
      "smb://evil.example/share",
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "ms-msdt:/id PCWDiagnostic",
      "vscode://file/etc/passwd",
      "ftp://example.com/",
    ]) {
      expect(isSafeExternalUrl(url), url).toBe(false);
    }
  });

  it("drops credentials in the URL, junk and overlong input", () => {
    expect(isSafeExternalUrl("https://user:pass@example.com/")).toBe(false);
    expect(isSafeExternalUrl("not a url")).toBe(false);
    expect(isSafeExternalUrl("")).toBe(false);
    expect(isSafeExternalUrl(undefined)).toBe(false);
    expect(isSafeExternalUrl(`https://example.com/${"a".repeat(MAX_EXTERNAL_URL_LENGTH)}`)).toBe(false);
  });
});

describe("isAppNavigation", () => {
  const app = "file:///Applications/Lumo.app/Contents/Resources/app/dist/index.html";

  it("allows the app's own page with any hash or query", () => {
    expect(isAppNavigation(`${app}#/settings`, app)).toBe(true);
    expect(isAppNavigation(`${app}?x=1#/`, app)).toBe(true);
  });

  it("blocks other files and remote pages", () => {
    expect(isAppNavigation("file:///etc/passwd", app)).toBe(false);
    expect(isAppNavigation("https://evil.example/", app)).toBe(false);
    expect(isAppNavigation("http://127.0.0.1:47291/", app)).toBe(false);
    expect(isAppNavigation("garbage", app)).toBe(false);
  });
});
