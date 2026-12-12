/**
 * The desktop app opens a separate splash window while the embedded backend
 * starts, then opens the app window and closes the splash (electron/main.cjs).
 * `electronApp.firstWindow()` is therefore the SPLASH — use this to get the
 * real app window (the one showing dist/index.html).
 */
import type { ElectronApplication, Page } from "@playwright/test";

export async function waitForAppWindow(app: ElectronApplication, timeout = 60_000): Promise<Page> {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const win = app.windows().find((p) => !p.isClosed() && p.url().includes("index.html"));
    if (win) {
      await win.waitForLoadState("domcontentloaded");
      return win;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`The app window (index.html) did not open within ${timeout} ms`);
}
