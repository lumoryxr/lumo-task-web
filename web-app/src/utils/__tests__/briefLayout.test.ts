import { describe, it, expect } from "vitest";
import { briefExportScale, briefPosterWidth, POSTER_MAX_WIDTH, POSTER_MIN_WIDTH } from "../briefLayout";

describe("briefPosterWidth", () => {
  it("fills the current window, less the dialog's side gutters", () => {
    expect(briefPosterWidth(1440)).toBe(1408);
    expect(briefPosterWidth(1920)).toBe(1888);
  });

  it("never gets narrower than a readable page or wider than a sensible one", () => {
    expect(briefPosterWidth(375)).toBe(POSTER_MIN_WIDTH);
    expect(briefPosterWidth(5120)).toBe(POSTER_MAX_WIDTH);
  });

  it("falls back to a laptop width when the window can't be measured", () => {
    expect(briefPosterWidth(0)).toBe(1248);
    expect(briefPosterWidth(Number.NaN)).toBe(1248);
  });
});

describe("briefExportScale", () => {
  it("exports at the screen's own resolution when it is sharp (retina and up)", () => {
    expect(briefExportScale(1888, 2)).toBe(2);
    expect(briefExportScale(1888, 3)).toBe(3);
  });

  it("raises the scale so the image is at least 3,240 px wide", () => {
    expect(briefExportScale(1408, 1)).toBeCloseTo(2.31, 2);
    expect(briefExportScale(1080, 1)).toBe(3);
  });

  it("caps the scale at 4×", () => {
    expect(briefExportScale(900, 6)).toBe(4);
  });

  it("treats a missing pixel ratio as 1", () => {
    expect(briefExportScale(1620, Number.NaN)).toBe(2);
  });
});
