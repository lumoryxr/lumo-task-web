/**
 * The Web Share API rejects with a `DOMException` named `"AbortError"` when the
 * user dismisses the native share sheet. That is a normal cancellation, not a
 * failure, so callers should stay silent.
 *
 * Any other rejection (an html2canvas crash, a `canvas.toBlob` failure, or a
 * denied share permission) is a real export error the user should be told
 * about — otherwise the button just silently does nothing and looks broken.
 */
export function isShareCancellation(e: unknown): boolean {
  return e instanceof DOMException && e.name === "AbortError";
}

/**
 * html2canvas 1.4 finds each font's baseline by appending a hidden `<div>` to
 * the live page's <body>, holding a sample `<span>` and a 1×1 `<img>` aligned
 * to the baseline. Tailwind's preflight makes every `<img>` a block, which
 * breaks that measurement, so all captured text is drawn a few pixels too low:
 * clipped in any `overflow: hidden` box, and sitting on the bottom border of
 * every pill. While a capture runs, put that one sample image back inline. The
 * selector matches only html2canvas's hidden measuring box, nothing the user
 * sees. Returns the cleanup.
 */
export function fixTextBaseline(doc: Document = document): () => void {
  const style = doc.createElement("style");
  style.textContent = 'body > div[style*="visibility: hidden"] > img { display: inline !important; }';
  doc.head.appendChild(style);
  return () => style.remove();
}

/** Longest canvas side every current browser can draw (Chrome/Firefox allow 32,767; keep a margin). */
export const MAX_CANVAS_SIDE = 16384;
/** Pixel budget desktop browsers handle comfortably. */
export const MAX_CANVAS_AREA = 120_000_000;
/** Pixel budget iOS Safari can draw (4096²); bigger canvases come out blank there. */
export const SAFE_CANVAS_AREA = 16_777_216;

/**
 * The largest scale up to `want` at which a `width × height` node still fits
 * the canvas limits — never below 1×. An unmeasured node (0 × 0) keeps `want`.
 */
export function fitScale(width: number, height: number, want: number, maxArea = MAX_CANVAS_AREA): number {
  if (width <= 0 || height <= 0) return want;
  const s = Math.min(want, MAX_CANVAS_SIDE / Math.max(width, height), Math.sqrt(maxArea / (width * height)));
  return Math.max(1, Math.floor(s * 100) / 100);
}

export interface RenderOptions {
  /** Device pixels per CSS pixel in the image (default 2 — crisp on phones). */
  scale?: number;
}

/**
 * Render a share card to a canvas (2× unless asked otherwise), with the text
 * baseline fix in place for exactly the duration of the render.
 */
export async function renderToCanvas(el: HTMLElement, { scale = 2 }: RenderOptions = {}): Promise<HTMLCanvasElement> {
  const { default: html2canvas } = await import("html2canvas");
  const restore = fixTextBaseline();
  try {
    return await html2canvas(el, { useCORS: true, scale, backgroundColor: null, logging: false });
  } finally {
    restore();
  }
}

const toPng = (canvas: HTMLCanvasElement) =>
  new Promise<Blob | null>((res) => canvas.toBlob((b) => res(b), "image/png"));

/**
 * Capture a DOM node to a PNG and share it: the Web Share API where the browser
 * supports sharing files, otherwise a plain download. Resolves with which path
 * was taken. Rejects on real failures (html2canvas/toBlob) and propagates the
 * Web Share `AbortError` so callers can treat a dismissed sheet as a silent
 * cancellation via {@link isShareCancellation}.
 *
 * The scale is lowered for very long nodes so the canvas stays drawable; if the
 * browser still can't export it (iOS Safari's smaller budget), it is rendered
 * once more at a size every browser can draw.
 */
export async function captureAndShare(
  el: HTMLElement,
  filename: string,
  title: string,
  { scale = 2 }: RenderOptions = {},
): Promise<"shared" | "downloaded"> {
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  const first = fitScale(w, h, scale);
  let blob = await toPng(await renderToCanvas(el, { scale: first }));
  if (!blob) {
    const safe = fitScale(w, h, first, SAFE_CANVAS_AREA);
    if (safe < first) blob = await toPng(await renderToCanvas(el, { scale: safe }));
  }
  if (!blob) throw new Error("Canvas export failed");
  const file = new File([blob], filename, { type: "image/png" });
  if (typeof navigator.share === "function" && navigator.canShare?.({ files: [file] })) {
    await navigator.share({ files: [file], title });
    return "shared";
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
  return "downloaded";
}
