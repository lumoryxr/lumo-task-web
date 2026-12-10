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

  it("renders at the scale asked for", async () => {
    vi.doMock("html2canvas", () => ({
      default: vi.fn(async (_el: HTMLElement, opts: { scale: number }) => ({ scale: opts.scale }) as unknown as HTMLCanvasElement),
    }));
    const { renderToCanvas: render } = await import("../share");
    expect(await render(document.createElement("div"), { scale: 3 })).toEqual({ scale: 3 });
    vi.doUnmock("html2canvas");
  });
});

describe("fitScale", () => {
  it("keeps the scale asked for when the canvas fits", async () => {
    const { fitScale } = await import("../share");
    expect(fitScale(1080, 3000, 3)).toBe(3);
  });

  it("lowers the scale so no side passes the browser's canvas limit", async () => {
    const { fitScale, MAX_CANVAS_SIDE } = await import("../share");
    const s = fitScale(1080, 12000, 3);
    expect(s).toBeLessThan(3);
    expect(12000 * s).toBeLessThanOrEqual(MAX_CANVAS_SIDE);
  });

  it("lowers the scale to fit a pixel budget", async () => {
    const { fitScale, SAFE_CANVAS_AREA } = await import("../share");
    const s = fitScale(1080, 4000, 3, SAFE_CANVAS_AREA);
    expect(1080 * s * 4000 * s).toBeLessThanOrEqual(SAFE_CANVAS_AREA);
    expect(s).toBeGreaterThan(1.9);
  });

  it("never goes below 1×, and leaves an unmeasured node alone", async () => {
    const { fitScale } = await import("../share");
    expect(fitScale(1080, 100000, 3)).toBe(1);
    expect(fitScale(0, 0, 3)).toBe(3);
  });
});

describe("captureAndShare", () => {
  it("retries at a size every browser can draw when the big canvas fails to export", async () => {
    const scales: number[] = [];
    vi.doMock("html2canvas", () => ({
      default: vi.fn(async (_el: HTMLElement, opts: { scale: number }) => {
        scales.push(opts.scale);
        const first = scales.length === 1;
        return { toBlob: (cb: (b: Blob | null) => void) => cb(first ? null : new Blob(["png"], { type: "image/png" })) } as unknown as HTMLCanvasElement;
      }),
    }));
    const { captureAndShare: capture } = await import("../share");
    const el = document.createElement("div");
    Object.defineProperty(el, "offsetWidth", { value: 1080 });
    Object.defineProperty(el, "offsetHeight", { value: 5000 });
    const createUrl = vi.fn(() => "blob:x");
    Object.assign(URL, { createObjectURL: createUrl, revokeObjectURL: vi.fn() });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    await expect(capture(el, "brief.png", "Brief", { scale: 3 })).resolves.toBe("downloaded");
    expect(scales[0]).toBe(3);
    expect(scales[1]).toBeLessThan(3);
    expect(1080 * scales[1] * 5000 * scales[1]).toBeLessThanOrEqual((await import("../share")).SAFE_CANVAS_AREA);
    click.mockRestore();
    vi.doUnmock("html2canvas");
  });
});
