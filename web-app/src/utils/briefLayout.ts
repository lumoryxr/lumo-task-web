/**
 * Size of the weekly project brief image, taken from the window it is opened
 * in: the poster is as wide as the screen the person is looking at, and the
 * image is exported at that screen's resolution — or sharper, never below
 * {@link MIN_EXPORT_PX} wide.
 */

/** Narrowest poster — below this the six KPI tiles stop fitting on one row. */
export const POSTER_MIN_WIDTH = 880;
/** Widest poster — wider than this, lines get too long to read. */
export const POSTER_MAX_WIDTH = 2400;
/** Left + right padding of the dialog around the poster (`px-4`). */
const GUTTER = 32;
/** Used when the window can't be measured (a 1280 px laptop). */
const FALLBACK_VIEWPORT = 1280;
/** The exported image is at least this many pixels wide (the old fixed 1080 × 3). */
export const MIN_EXPORT_PX = 3240;
/** Highest scale asked for; `fitScale` lowers it further for very long posters. */
const MAX_SCALE = 4;

/** Poster width in CSS px for a window `viewportWidth` px wide. */
export function briefPosterWidth(viewportWidth: number): number {
  const vw = Number.isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth : FALLBACK_VIEWPORT;
  return Math.round(Math.min(POSTER_MAX_WIDTH, Math.max(POSTER_MIN_WIDTH, vw - GUTTER)));
}

/**
 * Export scale for a poster `posterWidth` px wide on a screen with this
 * `devicePixelRatio`: the screen's own density when it is sharp, raised so the
 * image is at least {@link MIN_EXPORT_PX} wide, capped at 4×.
 */
export function briefExportScale(posterWidth: number, devicePixelRatio: number): number {
  const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  const want = Math.max(dpr, posterWidth > 0 ? MIN_EXPORT_PX / posterWidth : 1);
  return Math.min(MAX_SCALE, Math.ceil(want * 100) / 100);
}
