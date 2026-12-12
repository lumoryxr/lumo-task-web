/**
 * macOS-only desktop smoke checks (run by the release workflow's smoke-mac gate
 * on a real Mac; skipped elsewhere).
 *
 * MAC01 clicks the onboarding screen with a REAL OS mouse event. v3.1.9 looked
 * frozen on macOS: the splash page made the whole (frameless) window a drag
 * region, the app was then loaded into that same window, and macOS kept the
 * region — so every click started a window drag and nothing in the app reacted.
 * Playwright's own clicks go straight into the page and never see drag regions,
 * which is why the existing smoke suite passed. support/click.swift posts a
 * CoreGraphics mouse event, exactly like a user's mouse.
 *
 * MAC02 covers the macOS app lifecycle: closing the window keeps the app (and
 * its embedded backend) running, the Dock icon reopens a working window, and
 * quitting stops the backend.
 */

import {
  test,
  expect,
  _electron as electron,
  type ElectronApplication,
  type Page,
} from "@playwright/test";
import { execFileSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";
import { shutdownElectron } from "./electron-teardown";
import { waitForAppWindow } from "./electron-window";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MAIN_CJS = path.resolve(__dirname, "../electron/main.cjs");
const APP_DIR = path.resolve(__dirname, "..");
const CLICK_SRC = path.resolve(__dirname, "support/click.swift");

test.describe("Electron desktop smoke (macOS)", () => {
  test.skip(process.platform !== "darwin", "macOS only");

  let electronApp: ElectronApplication;
  let page: Page;
  let port: number;
  let userDataDir: string;
  let clicker: string;

  test.beforeAll(async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lumo-mac-smoke-"));
    userDataDir = path.join(tmp, "userData");
    clicker = path.join(tmp, "click");
    execFileSync("swiftc", ["-O", CLICK_SRC, "-o", clicker], { stdio: "inherit" });

    const env = { ...process.env };
    delete env.LUMO_ENCRYPTION_KEY;
    delete env.LUMO_JWT_SECRET;
    electronApp = await electron.launch({
      args: [MAIN_CJS, `--user-data-dir=${userDataDir}`],
      cwd: APP_DIR,
      env: { ...env, NODE_ENV: "test", ELECTRON_DISABLE_SECURITY_WARNINGS: "true", LUMO_USE_DIST: "1" },
    });
    page = await waitForAppWindow(electronApp);
    port = await page.evaluate(() =>
      (window as unknown as { electronAPI: { getApiPort: () => Promise<number> } }).electronAPI.getApiPort()
    );
  });

  test.afterAll(async () => {
    await shutdownElectron(electronApp);
  });

  async function health(): Promise<number | string> {
    try {
      return (await fetch(`http://127.0.0.1:${port}/health`)).status;
    } catch (err) {
      return `unreachable (${(err as Error).message})`;
    }
  }

  test("MAC01 – a real mouse click on the onboarding screen reaches the app", async () => {
    await expect(page.getByText("Welcome to Lumo")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/step\s*1\s*\/\s*4/i)).toBeVisible();

    // Bring the app to the front so the OS click lands on it.
    await electronApp.evaluate(({ app, BrowserWindow }) => {
      app.focus({ steal: true });
      BrowserWindow.getAllWindows()[0]?.focus();
    });
    await page.waitForTimeout(500);

    const button = page.getByRole("button", { name: /set it up/i });
    const box = await button.boundingBox();
    expect(box, "onboarding button not found").not.toBeNull();
    const origin = await page.evaluate(() => ({ x: window.screenX, y: window.screenY }));
    const x = Math.round(origin.x + box!.x + box!.width / 2);
    const y = Math.round(origin.y + box!.y + box!.height / 2);

    const out = execFileSync(clicker, [String(x), String(y)], { encoding: "utf8" });
    test.skip(
      out.includes("AXIsProcessTrusted=false"),
      "this Mac does not allow synthetic mouse events (Accessibility), so a real click cannot be tested"
    );

    // The page must react to the real click: onboarding moves to step 2.
    await expect(page.getByText(/step\s*2\s*\/\s*4/i)).toBeVisible({ timeout: 5_000 });
  });

  test("MAC02 – close keeps the app running, the Dock reopens it, quit stops the backend", async () => {
    await page.evaluate(() =>
      (window as unknown as { electronAPI: { close: () => void } }).electronAPI.close()
    );
    await expect
      .poll(() => electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), {
        timeout: 10_000,
      })
      .toBe(0);

    // macOS: the app stays in the Dock, so its backend must keep running.
    expect(await health()).toBe(200);

    // Dock click → `activate` → a new, working window.
    await electronApp.evaluate(({ app }) => {
      app.emit("activate");
    });
    const reopened = await waitForAppWindow(electronApp);
    expect(reopened).not.toBe(page);
    const reopenedPort = await reopened.evaluate(() =>
      (window as unknown as { electronAPI: { getApiPort: () => Promise<number> } }).electronAPI.getApiPort()
    );
    expect(reopenedPort).toBe(port);
    const status = await reopened.evaluate(
      async (p: number) => (await fetch(`http://127.0.0.1:${p}/health`)).status,
      port
    );
    expect(status).toBe(200);

    // The reopened window's own buttons act on IT (they used to target the
    // closed window). The app's maximize button toggles, and on a small screen
    // (CI runners are 1024×768) a new window may already count as maximized,
    // so check that the state flips rather than that it ends up maximized.
    const isMaximized = () =>
      electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isMaximized());
    await expect.poll(() => electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isVisible())).toBe(true);
    const before = await isMaximized();
    await reopened.evaluate(() =>
      (window as unknown as { electronAPI: { maximize: () => void } }).electronAPI.maximize()
    );
    await expect.poll(isMaximized, { timeout: 5_000 }).toBe(!before);

    // Cmd+Q → the backend shuts down with the app.
    await electronApp.evaluate(({ app }) => {
      setTimeout(() => app.quit(), 50);
    }).catch(() => {});
    await expect.poll(health, { timeout: 15_000 }).not.toBe(200);
  });
});
