import { describe, it, expect, vi } from "vitest";
import { fixTextBaseline, isShareCancellation } from "../share";

describe("isShareCancellation", () => {
  it("treats a Web Share AbortError as a cancellation (stay silent)", () => {
    expect(isShareCancellation(new DOMException("user cancelled", "AbortError"))).toBe(true);
  });

  it("treats a real export failure as NOT a cancellation (surface it)", () => {
    expect(isShareCancellation(new Error("Canvas export failed"))).toBe(false);
  });

  it("treats other DOMExceptions (e.g. denied permission) as real failures", () => {
    expect(isShareCancellation(new DOMException("blocked", "NotAllowedError"))).toBe(false);
  });

  it("handles non-error throwables defensively", () => {
    expect(isShareCancellation("boom")).toBe(false);
    expect(isShareCancellation(undefined)).toBe(false);
    expect(isShareCancellation(null)).toBe(false);
  });
});

describe("fixTextBaseline", () => {
  it("puts only html2canvas's hidden measuring image back inline, then cleans up", () => {
    const box = document.createElement("div");
    box.style.visibility = "hidden";
    const sample = document.createElement("img");
    box.appendChild(sample);
    document.body.appendChild(box);
    const visible = document.createElement("div");
    const shown = document.createElement("img");
    visible.appendChild(shown);
    document.body.appendChild(visible);

    const restore = fixTextBaseline();
    const rule = [...document.head.querySelectorAll("style")].map((s) => s.textContent).join("\n");
    expect(rule).toContain("display: inline !important");
    expect(sample.matches('body > div[style*="visibility: hidden"] > img')).toBe(true);
    expect(shown.matches('body > div[style*="visibility: hidden"] > img')).toBe(false);

    restore();
    expect([...document.head.querySelectorAll("style")].some((s) => s.textContent?.includes("visibility: hidden"))).toBe(false);
    box.remove();
    visible.remove();
  });
});

describe("renderToCanvas", () => {
  it("renders at 2× with the baseline fix in place only while html2canvas runs", async () => {
    let fixedDuringRender = false;
    vi.doMock("html2canvas", () => ({
      default: vi.fn(async (_el: HTMLElement, opts: { scale: number }) => {
        fixedDuringRender = [...document.head.querySelectorAll("style")].some((s) => s.textContent?.includes("visibility: hidden"));
        return { scale: opts.scale } as unknown as HTMLCanvasElement;
      }),
    }));
    const { renderToCanvas: render } = await import("../share");
    const canvas = await render(document.createElement("div"));
    expect(canvas).toEqual({ scale: 2 });
    expect(fixedDuringRender).toBe(true);
    expect([...document.head.querySelectorAll("style")].some((s) => s.textContent?.includes("visibility: hidden"))).toBe(false);
    vi.doUnmock("html2canvas");
  });
});
