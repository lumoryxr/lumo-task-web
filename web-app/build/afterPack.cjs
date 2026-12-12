// electron-builder afterPack hook — ad-hoc sign the macOS app bundle.
//
// The mac build has no Apple Developer certificate (identity: null), so
// electron-builder skips signing and the app only carries the linker's
// per-binary ad-hoc signatures: no sealed bundle (_CodeSignature/CodeResources)
// and an Info.plist that is not bound to the signature. Downloaded from a
// browser (quarantined), macOS on Apple silicon then reports the app as
// "damaged" and offers no way to open it except `xattr -cr` in Terminal.
//
// Signing the whole bundle ad-hoc ("-" identity) is free and turns that into
// the ordinary "unidentified developer" prompt, which users can clear in
// System Settings → Privacy & Security → Open Anyway. It is not notarization:
// that still needs a paid Apple Developer ID.
//
// Runs after packing and before the dmg is built, so the dmg ships the signed
// app. electron-builder 24 has no built-in ad-hoc option ("-" is looked up as
// a keychain identity), hence the hook.
"use strict";

const path = require("node:path");
const { execFileSync } = require("node:child_process");

function defaultRun(cmd, args) {
  execFileSync(cmd, args, { stdio: "inherit" });
}

/**
 * Ad-hoc sign the packed .app on macOS and verify the result strictly.
 * Returns the signed app path, or null when the build is not for macOS.
 * Throws (failing the build) if signing or verification fails.
 */
function adHocSignMacApp(context, run = defaultRun) {
  if (context.electronPlatformName !== "darwin") return null;
  const appPath = path.join(
    context.appOutDir,
    `${context.packager.appInfo.productFilename}.app`,
  );
  run("codesign", ["--force", "--deep", "--sign", "-", "--timestamp=none", appPath]);
  run("codesign", ["--verify", "--deep", "--strict", "--verbose=2", appPath]);
  return appPath;
}

module.exports = async function afterPack(context) {
  adHocSignMacApp(context);
};
module.exports.adHocSignMacApp = adHocSignMacApp;
