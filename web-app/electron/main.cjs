const { app, BrowserWindow, shell, ipcMain, utilityProcess, screen, dialog } = require("electron");
const path = require("path");
const { spawn } = require("child_process");
const fs = require("fs");
const crypto = require("crypto");
const net = require("net");
const os = require("os");

// ── Cloud sync backend origin ─────────────────────────────────────────────────
//
// The bundled backend runs an in-process sync client that talks to a cloud
// backend over its authenticated HTTP API (P1b). This is the cloud ROOT origin
// — the backend appends `/v1` itself.
//
// Resolution (see electron/cloudEndpoint.cjs): the user's saved custom endpoint
// (Settings → Data & Sync, for self-hosters) → an operator-set
// LUMO_CLOUD_API_BASE baked in at package time → the built-in production
// default. All three are LOCAL, machine-owner-controlled sources; the value is
// still NEVER accepted over the HTTP API (the sync route rejects a
// request-supplied base — that would be an SSRF vector on the shared cloud).
const {
  DEFAULT_CLOUD_API_BASE,
  validateCloudEndpoint,
  resolveCloudApiBase,
} = require("./cloudEndpoint.cjs");
const { copyDatabaseFiles } = require("./dbFiles.cjs");
const { isSafeExternalUrl, isAppNavigation } = require("./linkPolicy.cjs");

// ── File logger ───────────────────────────────────────────────────────────────

let logStream = null;

function initLogger() {
  const logsDir = path.join(app.getPath("userData"), "logs");
  fs.mkdirSync(logsDir, { recursive: true });

  const date = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
  const logFile = path.join(logsDir, `lumo-${date}.log`);
  logStream = fs.createWriteStream(logFile, { flags: "a", encoding: "utf8" });

  // Prune logs older than 7 days
  try {
    const files = fs.readdirSync(logsDir)
      .filter((f) => f.startsWith("lumo-") && f.endsWith(".log"))
      .sort();
    if (files.length > 7) {
      files.slice(0, files.length - 7).forEach((f) => {
        try { fs.unlinkSync(path.join(logsDir, f)); } catch {}
      });
    }
  } catch {}

  log(`[main] Log file: ${logFile}`);
  return logFile;
}

function log(line) {
  const ts = new Date().toISOString();
  const entry = `${ts} ${line}\n`;
  process.stdout.write(entry);
  if (logStream) logStream.write(entry);
}

// Catch uncaught main-process errors
process.on("uncaughtException", (err) => {
  log(`[main] uncaughtException: ${err?.stack ?? err}`);
});
process.on("unhandledRejection", (reason) => {
  log(`[main] unhandledRejection: ${reason instanceof Error ? reason.stack : reason}`);
});

// ── JWT secret ────────────────────────────────────────────────────────────────

function getOrCreateJwtSecret() {
  const secretPath = path.join(app.getPath("userData"), "jwt.secret");
  if (fs.existsSync(secretPath)) {
    // Treat a blank/truncated file (e.g. a crash mid-write) as absent and
    // regenerate, rather than handing the backend an empty secret it rejects
    // on every launch — which would permanently brick the install.
    const existing = fs.readFileSync(secretPath, "utf8").trim();
    if (existing) return existing;
  }
  const secret = crypto.randomBytes(48).toString("hex");
  fs.writeFileSync(secretPath, secret, { mode: 0o600 });
  return secret;
}

// ── Encryption key ──────────────────────────────────────────────────────────
//
// The bundled backend refuses to start without LUMO_ENCRYPTION_KEY (it encrypts
// stored secrets — AI keys, sync tokens — with AES-256-GCM). The desktop app is
// the only thing that launches the backend, so it must provision the key.
//
// MUST be persisted (not regenerated each launch): the key decrypts data written
// on previous runs; rotating it would make stored secrets unreadable. We mirror
// the JWT pattern — a per-install random key kept in userData with 0600 perms.
// 32 bytes hex = 64 chars, comfortably above the backend's 32-byte minimum.
function getOrCreateEncryptionKey() {
  const keyPath = path.join(app.getPath("userData"), "encryption.key");
  if (fs.existsSync(keyPath)) {
    // Blank/truncated file → regenerate (see getOrCreateJwtSecret). A populated
    // key is always reused so previously-encrypted data stays decryptable.
    const existing = fs.readFileSync(keyPath, "utf8").trim();
    if (existing) return existing;
  }
  const key = crypto.randomBytes(32).toString("hex");
  fs.writeFileSync(keyPath, key, { mode: 0o600 });
  return key;
}

// ── Free port finder ──────────────────────────────────────────────────────────

function findFreePort(preferred) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();
    server.on("error", () => {
      const fallback = net.createServer();
      fallback.unref();
      fallback.listen(0, "127.0.0.1", () => {
        const { port } = fallback.address();
        fallback.close(() => resolve(port));
      });
    });
    server.listen(preferred, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

// ── Wait for TCP port ─────────────────────────────────────────────────────────

function waitForPort(port, timeout) {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + timeout;
    function attempt() {
      const sock = net.connect({ port, host: "127.0.0.1" });
      sock.on("connect", () => { sock.destroy(); resolve(); });
      sock.on("error", () => {
        if (Date.now() > deadline) return reject(new Error("Backend did not start in time"));
        setTimeout(attempt, 200);
      });
    }
    attempt();
  });
}

// ── Local preferences (userData/storage.json) ─────────────────────────────────

/**
 * Read the merged prefs object from userData/storage.json.
 * Returns {} when the file is missing or malformed — every caller treats an
 * absent key as "use the default".
 */
function readPrefs() {
  const prefPath = path.join(app.getPath("userData"), "storage.json");
  if (fs.existsSync(prefPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(prefPath, "utf8"));
      if (parsed && typeof parsed === "object") return parsed;
    } catch {
      // Malformed prefs — fall through to defaults.
    }
  }
  return {};
}

/**
 * Merge `patch` into the stored prefs and persist. Merge (not overwrite) so
 * unrelated keys — e.g. the DB dir vs. the cloud endpoint — never clobber each
 * other. Passing a key with value `undefined` deletes it.
 */
function writePrefs(patch) {
  const prefPath = path.join(app.getPath("userData"), "storage.json");
  const next = { ...readPrefs() };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) delete next[k];
    else next[k] = v;
  }
  fs.writeFileSync(prefPath, JSON.stringify(next), { encoding: "utf8", mode: 0o600 });
}

// ── Database path (supports user-customisable location) ───────────────────────

/**
 * Returns the SQLite database file path.
 *
 * Priority:
 *   1. User's saved preference  → userData/storage.json { dbDir: "/path/..." }
 *   2. Default                  → userData/lumo.db
 */
function getDbPath() {
  const prefs = readPrefs();
  if (prefs.dbDir && typeof prefs.dbDir === "string") {
    return path.join(prefs.dbDir, "lumo.db");
  }
  return path.join(app.getPath("userData"), "lumo.db");
}

function saveDbDirPref(dbDir) {
  writePrefs({ dbDir });
}

// ── Cloud endpoint (supports self-hosted / custom server) ─────────────────────

/**
 * The cloud origin the backend should sign into. Saved custom endpoint (if the
 * user set one) → operator env → production default. See cloudEndpoint.cjs.
 */
function getCloudApiBase() {
  return resolveCloudApiBase({
    savedEndpoint: readPrefs().cloudApiBase,
    envBase: process.env.LUMO_CLOUD_API_BASE,
  });
}

// ── Backend process ───────────────────────────────────────────────────────────

let backendProcess = null;
let apiPort = 47291;
// Settles when the backend first answers (or fails to start). The renderer can
// ask for the port while the splash is still up; it gets it once it is usable.
let resolveBackendReady;
const backendReady = new Promise((resolve) => { resolveBackendReady = resolve; });

async function startBackend() {
  apiPort = await findFreePort(47291);
  const dbPath = getDbPath();
  const jwtSecret = getOrCreateJwtSecret();
  const encryptionKey = getOrCreateEncryptionKey();

  // On Windows, backslashes in file paths break libsql's "file:" URL scheme.
  // Normalise to forward slashes for cross-platform SQLite URLs.
  const dbPathNormalised = dbPath.replace(/\\/g, "/");

  log(`[main] Starting backend on port ${apiPort}, db=${dbPathNormalised}`);
  const env = {
    ...process.env,
    LUMO_PORT: String(apiPort),
    // Only this machine may reach the local backend. Unset, it would listen on
    // every network interface, so anyone on the same Wi-Fi could call it, and
    // it is allowed to reach private addresses (below), which made it a relay
    // into the user's network. The renderer and the health check use 127.0.0.1.
    LUMO_HOST: "127.0.0.1",
    LUMO_DB_PATH: dbPathNormalised,
    LUMO_JWT_SECRET: jwtSecret,
    LUMO_ENCRYPTION_KEY: encryptionKey,
    // The backend runs on this machine, so the user's AI base URL may point at a
    // local model server (Ollama, LM Studio). The hosted server never sets this.
    LUMO_ALLOW_PRIVATE_OUTBOUND: "1",
    // Cloud backend origin for the in-process sync client (P1b). The backend
    // appends `/v1`. Resolved from local machine-owner config only (saved
    // custom endpoint → operator env → default) — never from an HTTP request.
    LUMO_CLOUD_API_BASE: getCloudApiBase(),
    // In packaged builds, @libsql/* native modules live in extraResources.
    // NODE_PATH lets the forked bundle resolve them at runtime.
    ...(app.isPackaged
      ? { NODE_PATH: path.join(process.resourcesPath, "backend", "node_modules") }
      : {}),
  };

  function pipeOutput(proc) {
    const onData = (prefix) => (chunk) => {
      String(chunk).split(/\r?\n/).filter(Boolean).forEach((line) => log(`${prefix} ${line}`));
    };
    proc.stdout?.on("data", onData("[backend:out]"));
    proc.stderr?.on("data", onData("[backend:err]"));
    proc.on("exit", (code) => {
      log(`[backend] process exited with code ${code}`);
    });
  }

  if (app.isPackaged) {
    // ── Packaged: use Electron's built-in Node.js via utilityProcess.fork() ───
    const backendEntry = path.join(process.resourcesPath, "backend", "bundle.cjs");
    log(`[main] Backend entry (packaged): ${backendEntry}`);
    log(`[main] Entry exists: ${fs.existsSync(backendEntry)}`);

    backendProcess = utilityProcess.fork(backendEntry, [], { env, stdio: "pipe" });
    pipeOutput(backendProcess);
  } else {
    // ── Dev: use tsx with system Node.js ──────────────────────────────────────
    const distEntry = path.join(__dirname, "../../backend/dist/index.js");
    const tsxBin = path.join(__dirname, "../../backend/node_modules/.bin/tsx");
    const tsSrc = path.join(__dirname, "../../backend/src/index.ts");

    let cmd, args;
    // LUMO_USE_DIST=1 forces the pre-built bundle (useful for Playwright tests on Windows)
    const forceUseDist = process.env.LUMO_USE_DIST === "1";
    const tsxCmd = path.join(__dirname, "../../backend/node_modules/.bin/tsx.cmd");
    const tsxExe = fs.existsSync(tsxCmd) ? tsxCmd : (fs.existsSync(tsxBin) ? tsxBin : "tsx");

    if (fs.existsSync(distEntry) && (forceUseDist || !process.execPath.toLowerCase().includes("electron"))) {
      cmd = process.execPath;
      args = [distEntry];
    } else if (fs.existsSync(distEntry) && process.execPath.toLowerCase().includes("electron")) {
      cmd = tsxExe;
      args = [tsSrc];
    } else {
      cmd = tsxExe;
      args = [tsSrc];
    }

    log(`[main] Backend entry (dev): ${cmd} ${args.join(" ")}`);
    // .cmd files on Windows require shell:true to execute
    const needsShell = process.platform === "win32" && cmd.endsWith(".cmd");
    backendProcess = spawn(cmd, args, { env, stdio: "pipe", shell: needsShell });
    pipeOutput(backendProcess);
  }

  try {
    // Allow more time on Windows where process startup can be slower.
    const startupTimeout = process.platform === "win32" ? 30000 : 15000;
    await waitForPort(apiPort, startupTimeout);
    log(`[main] Backend ready on port ${apiPort}`);
  } catch (err) {
    log(`[main] ERROR: Backend did not become ready — ${err?.message ?? err}`);
    throw err;
  }
}

/**
 * Stop the backend and wait for it to exit (bounded), so its database files
 * are closed — e.g. before copying them elsewhere.
 */
function stopBackend(timeoutMs = 5000) {
  const proc = backendProcess;
  backendProcess = null;
  if (!proc) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, timeoutMs);
    proc.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
    try {
      proc.kill();
    } catch {
      clearTimeout(timer);
      resolve();
    }
  });
}

// ── Window ────────────────────────────────────────────────────────────────────

const APP_INDEX = path.join(__dirname, "../dist/index.html");
const SPLASH_PAGE = path.join(__dirname, "splash.html");

const WINDOW_OPTIONS = {
  width: 1280,
  height: 800,
  minWidth: 900,
  minHeight: 600,
  title: "Lumo Task",
  backgroundColor: "#080b0a",
  frame: false,
  show: false,
};

/** The app's main window, or null while only the splash is up / after it closed. */
let mainWindow = null;

/**
 * The splash window, shown the moment Electron is ready while the bundled
 * backend starts (on a fresh install that includes creating the database).
 * Previously no window appeared for several seconds — and the Windows
 * installer, which waits for the launched app to become responsive, looked
 * frozen too.
 *
 * It is a SEPARATE window from the app on purpose. The splash is draggable
 * all over (`-webkit-app-region: drag` on its body, the window is frameless).
 * Chromium only reports drag regions for pages that declare some, so when the
 * same window navigated from the splash to the app, macOS kept the splash's
 * whole-window drag region: on the onboarding and login pages (which declare
 * none) every click started a window drag instead of reaching the page, and
 * the app looked stuck. A fresh window never inherits those regions.
 */
function createSplashWindow() {
  const splash = new BrowserWindow({
    ...WINDOW_OPTIONS,
    webPreferences: { contextIsolation: true, nodeIntegration: false },
  });
  splash.once("ready-to-show", () => splash.show());
  logRendererProblems(splash, "splash");
  splash.loadFile(SPLASH_PAGE, { query: { lang: app.getLocale().toLowerCase().startsWith("zh") ? "zh" : "en" } });
  return splash;
}

/**
 * Create the app window. `onShown` runs once it is on screen (used to close the
 * splash only when there is something to replace it with).
 */
function createMainWindow({ bounds, onShown } = {}) {
  const win = new BrowserWindow({
    ...WINDOW_OPTIONS,
    ...(bounds ?? {}),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, "preload.cjs"),
    },
  });
  mainWindow = win;
  win.once("ready-to-show", () => {
    win.show();
    if (onShown) onShown();
  });
  win.on("closed", () => {
    if (mainWindow === win) mainWindow = null;
  });
  logRendererProblems(win, "app");
  win.loadFile(APP_INDEX);
  return win;
}

/**
 * Copy the renderer's errors into the log file. Without this the log ends at
 * "Backend ready" and a window that failed to load, crashed or hung leaves no
 * trace for the user to send us.
 */
function logRendererProblems(win, name) {
  const wc = win.webContents;
  wc.on("console-message", (...args) => {
    // Electron 35+ passes one event object with the details; older versions
    // pass (event, level, message, line, sourceId).
    const [e, legacyLevel, legacyMessage, legacyLine, legacySource] = args;
    const level = typeof e?.level === "string" ? e.level : ["verbose", "info", "warning", "error"][legacyLevel] ?? "info";
    if (level !== "error" && level !== "warning") return;
    const message = e?.message ?? legacyMessage;
    const source = e?.sourceId ?? legacySource ?? "";
    const line = e?.lineNumber ?? legacyLine ?? "";
    log(`[renderer:${name}] ${level}: ${message} (${source}:${line})`);
  });
  wc.on("did-fail-load", (_e, code, description, url) => {
    log(`[renderer:${name}] failed to load ${url}: ${code} ${description}`);
  });
  wc.on("render-process-gone", (_e, details) => {
    log(`[renderer:${name}] renderer process gone: ${details.reason} (exit ${details.exitCode})`);
  });
  win.on("unresponsive", () => log(`[renderer:${name}] window not responding`));
  win.on("responsive", () => log(`[renderer:${name}] window responding again`));
  wc.on("did-finish-load", () => log(`[renderer:${name}] loaded ${wc.getURL()}`));
}

/** The window an IPC message came from (null if it has since closed). */
function senderWindow(event) {
  const win = BrowserWindow.fromWebContents(event.sender);
  return win && !win.isDestroyed() ? win : null;
}

/**
 * IPC handlers are registered ONCE, not per window. They used to be added in
 * createWindow(), so on macOS — where the app stays running after its window is
 * closed and the Dock icon opens a new one — the second window threw
 * "Attempted to register a second handler for 'get-api-port'" and its window
 * buttons acted on the closed window.
 */
function registerIpcHandlers() {
  ipcMain.on("win:minimize", (e) => senderWindow(e)?.minimize());
  ipcMain.on("win:maximize", (e) => {
    const win = senderWindow(e);
    if (!win) return;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  });
  ipcMain.on("win:close", (e) => senderWindow(e)?.close());

  ipcMain.handle("get-api-port", async () => {
    await backendReady;
    return apiPort;
  });

  // ── Storage / database path IPC ───────────────────────────────────────────

  /** Returns the absolute path to lumo.db currently in use. */
  ipcMain.handle("db:getPath", () => getDbPath());

  /**
   * Opens a native folder-picker dialog.
   * Returns the selected folder path, or null if the user cancelled.
   */
  ipcMain.handle("db:chooseFolder", async (e) => {
    const options = {
      properties: ["openDirectory", "createDirectory"],
      title: "Choose Lumo Database Location",
      buttonLabel: "Select Folder",
    };
    const win = senderWindow(e);
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    return result.canceled ? null : result.filePaths[0];
  });

  /**
   * Copies lumo.db to newDir, saves the path preference, then relaunches the app.
   * The copy is atomic from the user's perspective because the app restarts.
   */
  ipcMain.handle("db:moveTo", async (_event, newDir) => {
    if (!newDir || typeof newDir !== "string") return { ok: false, error: "Invalid path" };
    // Reject network paths (\\server\share, //server/share) and anything
    // that doesn't resolve to the user's home directory or userData.
    const resolved = path.resolve(newDir);
    const allowedRoots = [os.homedir(), app.getPath("userData"), app.getPath("documents")];
    const isAllowed = allowedRoots.some((r) => resolved.startsWith(r));
    if (!isAllowed) return { ok: false, error: "Path must be within your home directory" };
    const currentDbPath = getDbPath();
    const newDbPath = path.join(newDir, "lumo.db");

    try {
      // Ensure destination directory exists
      fs.mkdirSync(newDir, { recursive: true });

      // Stop the backend first so the database (WAL mode) is closed and its
      // files are a consistent pair, then copy it with its WAL — recent writes
      // may still live there. The original stays as a safety backup.
      await stopBackend();
      copyDatabaseFiles(currentDbPath, newDbPath);

      // Persist the new preference
      saveDbDirPref(newDir);

      // Relaunch so the backend starts with the new LUMO_DB_PATH
      app.relaunch();
      app.exit(0);
      return { ok: true };
    } catch (err) {
      log(`[db:moveTo] failed: ${err?.stack ?? err}`);
      // The copy failed after the backend was stopped: bring it back on the
      // current database so the app keeps working.
      if (!backendProcess) {
        try { await startBackend(); } catch (restartErr) { log(`[db:moveTo] backend restart failed: ${restartErr}`); }
      }
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  /** Reveals lumo.db in Finder / Explorer. */
  ipcMain.on("db:showInFolder", () => {
    shell.showItemInFolder(getDbPath());
  });

  // ── Cloud endpoint IPC (self-hosted / custom server) ──────────────────────
  //
  // Cloud sync itself is an in-process backend loop driven by the HTTP
  // endpoints (/sync/enable|disable|now|status). What IS configurable from the
  // UI is WHICH cloud that loop signs into: self-hosters point it at their own
  // server. The chosen origin is persisted locally (userData/storage.json) and
  // injected into the backend env on the next launch — never taken from the
  // network API.

  /**
   * Current cloud endpoint plus enough context for the UI to show whether it's
   * the default or a user override, and what the default is.
   */
  ipcMain.handle("cloud:getEndpoint", () => {
    const saved = validateCloudEndpoint(readPrefs().cloudApiBase ?? "");
    return {
      endpoint: getCloudApiBase(),
      isCustom: saved !== null,
      defaultEndpoint: DEFAULT_CLOUD_API_BASE,
    };
  });

  /**
   * Persist a custom cloud endpoint (or reset to default when empty), then
   * relaunch so the backend restarts against the new origin — mirrors db:moveTo.
   * Returns { ok, error? }; on success the app relaunches and this never
   * resolves in the renderer.
   */
  ipcMain.handle("cloud:setEndpoint", (_event, raw) => {
    const trimmed = typeof raw === "string" ? raw.trim() : "";

    // Empty, or exactly the default → clear any override and fall back to default.
    if (!trimmed || validateCloudEndpoint(trimmed) === DEFAULT_CLOUD_API_BASE) {
      writePrefs({ cloudApiBase: undefined });
    } else {
      const normalised = validateCloudEndpoint(trimmed);
      if (!normalised) {
        return { ok: false, error: "INVALID_ENDPOINT" };
      }
      writePrefs({ cloudApiBase: normalised });
    }

    // Relaunch so startBackend() picks up the new LUMO_CLOUD_API_BASE.
    app.relaunch();
    app.exit(0);
    return { ok: true };
  });

  // ── Pet focus compact mode ────────────────────────────────────────────────
  // Per-window saved geometry, so a reopened window (macOS) starts clean.
  const compactState = new WeakMap();
  ipcMain.on("win:enter-focus", (e) => {
    const win = senderWindow(e);
    if (!win) return;
    const wasMaximized = win.isMaximized();
    // Save bounds before unmaximize to avoid racing getBounds() against the
    // async unmaximize animation on Windows.
    compactState.set(win, { wasMaximized, savedBounds: win.getBounds() });
    if (wasMaximized) win.unmaximize();
    // workArea, not workAreaSize: on macOS the menu bar (and a Dock on the
    // left) offset the usable area, so its origin is not (0, 0).
    const { x, y, width, height } = screen.getDisplayMatching(win.getBounds()).workArea;
    win.setMinimumSize(1, 1);
    win.setAlwaysOnTop(true, "floating");
    // 240×280 physical pixels keeps the widget correctly sized across DPI scales:
    // 125% → 192×224 CSS px, 150% → 160×187 CSS px, 200% → 120×140 CSS px.
    win.setSize(240, 280, true);
    win.setPosition(x + width - 260, y + height - 300);
    // Pre-focus so the first click restores the window instead of just activating it.
    win.focus();
  });
  ipcMain.on("win:exit-focus", (e) => {
    const win = senderWindow(e);
    if (!win) return;
    const { wasMaximized = false, savedBounds = null } = compactState.get(win) ?? {};
    compactState.delete(win);
    win.setAlwaysOnTop(false);
    win.setMinimumSize(900, 600);
    if (wasMaximized) {
      // Skip setBounds — maximize() restores the correct pre-compact geometry.
      win.maximize();
    } else if (savedBounds) {
      win.setBounds(savedBounds, true);
    } else {
      win.setSize(1280, 800, true);
      win.center();
    }
  });
}

/**
 * Hand a link to the system browser or mail app, but only https, mailto and
 * http to this machine (`linkPolicy.cjs`); anything else is dropped and logged.
 */
function openExternalSafely(url, from) {
  if (isSafeExternalUrl(url)) {
    shell.openExternal(url).catch((err) => log(`[main] openExternal failed: ${err?.message ?? err}`));
  } else {
    log(`[main] Blocked external link from ${from}: ${String(url).slice(0, 80)}`);
  }
}

// Every window and webview gets the same rules: new windows become a link in
// the system browser (never a window inside the app), the page may not
// navigate away from its own file, and <webview> tags are refused.
app.on("web-contents-created", (_event, contents) => {
  contents.setWindowOpenHandler(({ url }) => {
    openExternalSafely(url, "window.open");
    return { action: "deny" };
  });
  contents.on("will-navigate", (event, url) => {
    if (isAppNavigation(url, contents.getURL())) return;
    event.preventDefault();
    openExternalSafely(url, "navigation");
  });
  contents.on("will-attach-webview", (event) => event.preventDefault());
});

app.whenReady().then(async () => {
  const logFile = initLogger();
  log(`[main] App ready — version ${app.getVersion()}, platform=${process.platform}/${process.arch}, userData=${app.getPath("userData")}`);
  log(`[main] Log file: ${logFile}`);
  registerIpcHandlers();

  // Show the splash right away, and start the backend alongside it.
  const startedAt = Date.now();
  const splash = createSplashWindow();

  try {
    await startBackend();
    log(`[main] Backend ready after ${Date.now() - startedAt} ms`);
    resolveBackendReady();
  } catch (err) {
    log(`[main] FATAL: Failed to start backend — ${err?.stack ?? err}`);
    if (!splash.isDestroyed()) splash.destroy();
    const { response } = await dialog.showMessageBox({
      type: "error",
      title: "Lumo Task — Backend Error",
      message: "The backend service failed to start.",
      detail:
        `Port ${apiPort} did not become ready.\n\n` +
        `Log file: ${logFile}\n\n` +
        "Please check the log file for details, then restart the app. " +
        "If the problem persists, reinstall Lumo Task.",
      buttons: ["Quit", "Open Log Folder"],
      defaultId: 0,
    });
    if (response === 1) {
      shell.showItemInFolder(logFile);
    }
    app.quit();
    return;
  }

  // The user may have closed the splash meanwhile: elsewhere the app is then
  // quitting; on macOS it stays in the Dock and `activate` opens the window.
  if (splash.isDestroyed()) return;
  // Open the app where the splash is, then close the splash once the app is
  // on screen, so there is no gap and no jump.
  createMainWindow({
    bounds: splash.getBounds(),
    onShown: () => { if (!splash.isDestroyed()) splash.close(); },
  });
});

app.on("window-all-closed", () => {
  // macOS convention: closing the last window keeps the app running (Dock
  // icon, Cmd+Q to quit) and clicking the Dock icon reopens it — so the
  // backend must keep running too. It used to be killed here, and a reopened
  // window then waited on a backend that no longer existed.
  if (process.platform !== "darwin") app.quit();
});

app.on("activate", () => {
  // Dock click / reopening the app with no window open (macOS).
  if (!app.isReady() || BrowserWindow.getAllWindows().length > 0) return;
  createMainWindow();
});

let quitting = false;
app.on("before-quit", (event) => {
  if (quitting || !backendProcess) return;
  // Let the backend exit (closing the database) before the app goes away.
  quitting = true;
  event.preventDefault();
  stopBackend(3000).finally(() => app.quit());
});
