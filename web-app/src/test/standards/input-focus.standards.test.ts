/**
 * Standards guard: every text field focuses the same calm way.
 *
 * The look is the progress-update composer's: the border turns to
 * --accent-edge with a soft 3px --accent-fog glow, and no outline. It comes
 * from three classes in index.css — `.input` / `.field` on a bordered field,
 * `.field-within` on a box that wraps a borderless field (tag input, search
 * box), `.inline-input` for borderless inline editing — plus a global rule
 * that keeps the 2px keyboard outline off text fields. Per-component focus
 * utilities (`focus:ring`, `focus:border-…`) drifted into a different, often
 * much louder, look on every screen, so they are not allowed.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const SRC = join(__dirname, "..", "..");

function tsxFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name !== "__tests__" && name !== "test") tsxFiles(p, out);
    } else if (p.endsWith(".tsx")) out.push(p);
  }
  return out;
}

const AD_HOC_FOCUS = /\b(?:focus|focus-within):(?:ring|border)[\w\-[\]()./%:]*/g;

describe("text field focus look", () => {
  it("no component styles a field's focus by itself", () => {
    const offenders: string[] = [];
    for (const file of tsxFiles(SRC)) {
      const src = readFileSync(file, "utf8");
      for (const m of src.matchAll(AD_HOC_FOCUS)) offenders.push(`${file.slice(SRC.length + 1)}: ${m[0]}`);
    }
    expect(offenders).toEqual([]);
  });

  it("index.css defines the one focus look and keeps the keyboard outline off text fields", () => {
    const css = readFileSync(join(SRC, "index.css"), "utf8");
    expect(css).toMatch(/\.input:focus,\s*\n?\s*\.field:focus,\s*\n?\s*\.field-within:focus-within/);
    expect(css).toMatch(/border-color:\s*var\(--accent-edge\)/);
    expect(css).toMatch(/box-shadow:\s*0 0 0 3px var\(--accent-fog\)/);
    expect(css).toMatch(/textarea:focus[\s\S]{0,200}outline:\s*none/);
  });
});
