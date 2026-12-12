import { describe, it, expect } from "vitest";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { adHocSignMacApp } = require("./afterPack.cjs") as {
  adHocSignMacApp: (
    context: {
      electronPlatformName: string;
      appOutDir: string;
      packager: { appInfo: { productFilename: string } };
    },
    run: (cmd: string, args: string[]) => void,
  ) => string | null;
};

function ctx(platform: string) {
  return {
    electronPlatformName: platform,
    appOutDir: "/tmp/out/mac-arm64",
    packager: { appInfo: { productFilename: "Lumo Task" } },
  };
}

describe("afterPack ad-hoc signing", () => {
  it("signs the whole .app ad-hoc on macOS, then verifies it strictly", () => {
    const calls: Array<[string, string[]]> = [];
    const app = adHocSignMacApp(ctx("darwin"), (cmd, args) => calls.push([cmd, args]));
    const expected = path.join("/tmp/out/mac-arm64", "Lumo Task.app");
    expect(app).toBe(expected);
    expect(calls).toEqual([
      ["codesign", ["--force", "--deep", "--sign", "-", "--timestamp=none", expected]],
      ["codesign", ["--verify", "--deep", "--strict", "--verbose=2", expected]],
    ]);
  });

  it("does nothing for Windows or Linux builds", () => {
    const calls: unknown[] = [];
    expect(adHocSignMacApp(ctx("win32"), () => calls.push(1))).toBeNull();
    expect(adHocSignMacApp(ctx("linux"), () => calls.push(1))).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it("fails the build when codesign fails instead of shipping a broken app", () => {
    expect(() =>
      adHocSignMacApp(ctx("darwin"), () => {
        throw new Error("codesign exited with 1");
      }),
    ).toThrow(/codesign exited with 1/);
  });
});
