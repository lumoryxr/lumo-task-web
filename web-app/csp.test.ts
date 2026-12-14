import { describe, it, expect } from "vitest";
import { buildCsp, cspPlugin } from "./csp";

function directive(csp: string, name: string): string | undefined {
  return csp
    .split(";")
    .map((d) => d.trim())
    .find((d) => d.startsWith(`${name} `));
}

describe("content security policy", () => {
  const csp = buildCsp();

  it("runs only the app's own scripts: no inline script, no eval, no other site", () => {
    const scripts = directive(csp, "script-src")!;
    expect(scripts).toBe("script-src 'self' file:");
    expect(csp).not.toContain("unsafe-eval");
    expect(scripts).not.toContain("unsafe-inline");
    expect(scripts).not.toContain("https:");
  });

  it("blocks plugins, frames and base-tag tricks", () => {
    expect(directive(csp, "object-src")).toBe("object-src 'none'");
    expect(directive(csp, "frame-src")).toBe("frame-src 'none'");
    expect(directive(csp, "base-uri")).toBe("base-uri 'self'");
    expect(directive(csp, "form-action")).toBe("form-action 'self'");
  });

  it("lets the app reach any https API and the desktop's local backend", () => {
    const connect = directive(csp, "connect-src")!;
    expect(connect).toContain("https:");
    expect(connect).toContain("http://127.0.0.1:*");
    expect(connect).not.toMatch(/(^|\s)http:(\s|$)/);
  });

  it("allows the Google fonts the page links", () => {
    expect(directive(csp, "style-src")).toContain("https://fonts.googleapis.com");
    expect(directive(csp, "font-src")).toContain("https://fonts.gstatic.com");
  });

  it("is added to the production build only, first in <head>", () => {
    const plugin = cspPlugin();
    expect(plugin.apply).toBe("build");
    const hook = plugin.transformIndexHtml as unknown as { handler: () => Array<{ tag: string; attrs: Record<string, string>; injectTo: string }> };
    const [tag] = hook.handler();
    expect(tag.tag).toBe("meta");
    expect(tag.attrs["http-equiv"]).toBe("Content-Security-Policy");
    expect(tag.attrs.content).toBe(csp);
    expect(tag.injectTo).toBe("head-prepend");
  });
});
