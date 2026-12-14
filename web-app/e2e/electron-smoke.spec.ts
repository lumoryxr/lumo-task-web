/**
 * Minimal Electron desktop SMOKE test — runs on every PR (electron-smoke.yml).
 *
 * Purpose: cheaply and RELIABLY guard, on every commit, that the packaged
 * desktop app LAUNCHES and its embedded backend STARTS. The launch env scrubs
 * LUMO_ENCRYPTION_KEY / LUMO_JWT_SECRET, so this only passes if main.cjs
 * self-provisions them — catching the "Refusing to start: LUMO_ENCRYPTION_KEY
 * must be set" class of bug that bricked a packaged install.
 *
 * Deliberately tiny: launch + backend /health + frontend renders. The exhaustive
 * authenticated UI walkthrough (auth injection + 40+ navigations) lives in
 * electron.spec.ts, which is heavier / environment-sensitive and runs via
 * `make test-integration electron` (daily / on demand), not on the per-PR path.
 */

import {
  test,
  expect,
  _electron as electron,
  type ElectronApplication,
  type Page,
} from "@playwright/test";
import path from "path";
import { fileURLToPath } from "url";
import { waitForAppWindow } from "./electron-window";
import { shutdownElectron } from "./electron-teardown";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MAIN_CJS = path.resolve(__dirname, "../electron/main.cjs");
const APP_DIR = path.resolve(__dirname, "..");

test.describe("Electron desktop smoke", () => {
  let electronApp: ElectronApplication;
  let page: Page;
  let backendPort: number;

  test.beforeAll(async () => {
    // Scrub the secrets the desktop app must provision itself. In a real
    // packaged install LUMO_ENCRYPTION_KEY / LUMO_JWT_SECRET are absent, so the
    // embedded backend only starts if main.cjs generates and injects them.
    const scrubbedEnv = { ...process.env };
    delete scrubbedEnv.LUMO_ENCRYPTION_KEY;
    delete scrubbedEnv.LUMO_JWT_SECRET;

    electronApp = await electron.launch({
      args: [MAIN_CJS],
      cwd: APP_DIR,
      env: {
        ...scrubbedEnv,
        NODE_ENV: "test",
        ELECTRON_DISABLE_SECURITY_WARNINGS: "true",
        LUMO_USE_DIST: "1",
      },
    });

    // A splash window shows while the backend starts; then the app window opens.
    page = await waitForAppWindow(electronApp);

    backendPort = await page.evaluate(() =>
      (window as unknown as { electronAPI: { getApiPort: () => Promise<number> } })
        .electronAPI.getApiPort()
    );
  });

  test.afterAll(async () => {
    await shutdownElectron(electronApp);
  });

  test("SMOKE01 – embedded backend started and is reachable (self-provisioned secrets)", async () => {
    // The crux of the regression guard: with the secrets scrubbed above, the
    // backend only answers if main.cjs provisioned LUMO_ENCRYPTION_KEY itself.
    const status = await page.evaluate(async (port: number) => {
      const r = await fetch(`http://127.0.0.1:${port}/health`);
      return r.status;
    }, backendPort);
    expect(status).toBe(200);
  });

  test("SMOKE02 – desktop window opened with the Lumo title", async () => {
    await expect(page).toHaveTitle(/lumo/i);
  });

  test("SMOKE03 – frontend renders (onboarding welcome screen on fresh launch)", async () => {
    await expect(page.getByText("Welcome to Lumo")).toBeVisible({ timeout: 15_000 });
  });

  test("SMOKE05 – the splash closes once the app window is up (one window, the app)", async () => {
    // The splash is its own window (electron/main.cjs). The app must never be
    // loaded INTO the splash window: on macOS that window keeps the splash's
    // whole-window drag region and no click reaches the app (see
    // electron-smoke.mac.spec.ts).
    await expect
      .poll(
        () =>
          electronApp.evaluate(({ BrowserWindow }) =>
            BrowserWindow.getAllWindows().map((w) => w.webContents.getURL())
          ),
        { timeout: 15_000 }
      )
      .toEqual([expect.stringContaining("index.html")]);
  });

  test("SMOKE04 – core CRUD works against the embedded SQLite (register → create → read back)", async () => {
    // Exercises the real write/read path through the bundled backend + SQLite:
    // the migrations ran (tables exist), a row is inserted and read back. This
    // is the basic-functionality guarantee beyond just /health.
    // Auth is username-first (commit 1945fba): register with { username, password }.
    const username = `smoke${Date.now()}`;
    const title = `smoke-task-${Date.now()}`;

    const result = await page.evaluate(
      async ({ port, username, title }: { port: number; username: string; title: string }) => {
        const base = `http://127.0.0.1:${port}/v1`;
        const json = (r: Response) => r.json();

        const reg = await fetch(`${base}/auth/register`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username, password: "E2eTest!23" }),
        });
        if (!reg.ok) return { step: "register", status: reg.status };
        const { token } = (await json(reg)) as { token: string };

        const create = await fetch(`${base}/tasks`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ title: { en: title } }),
        });
        if (!create.ok) return { step: "create", status: create.status };

        const list = await fetch(`${base}/tasks`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!list.ok) return { step: "list", status: list.status };
        const { items } = (await json(list)) as { items: Array<{ title: { en: string } }> };
        return { step: "ok", found: items.some((t) => t.title?.en === title) };
      },
      { port: backendPort, username, title }
    );

    expect(result.step, `failed at step "${result.step}" (status ${result.status ?? "-"})`).toBe("ok");
    expect(result.found).toBe(true);
  });

  test("SMOKE06 – the Content Security Policy is on and the app loads without breaking it", async () => {
    // csp.ts puts the policy in the built index.html. A rule that is too strict
    // shows up as "Refused to …" console errors and a blank or half-loaded app,
    // so reload with a listener attached and check both.
    const violations: string[] = [];
    page.on("console", (msg) => {
      const text = msg.text();
      if (/Content Security Policy|Refused to (load|execute|apply|connect|create)/i.test(text)) violations.push(text);
    });
    await page.reload();
    await expect(page.getByText("Welcome to Lumo")).toBeVisible({ timeout: 15_000 });

    const csp = await page.evaluate(
      () => document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute("content") ?? null
    );
    expect(csp).toContain("script-src 'self' file:");

    // The local backend is still reachable under connect-src.
    const status = await page.evaluate(async (port: number) => (await fetch(`http://127.0.0.1:${port}/health`)).status, backendPort);
    expect(status).toBe(200);
    expect(violations).toEqual([]);
  });
});
