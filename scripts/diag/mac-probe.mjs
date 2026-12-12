// Diagnostic probe: attach to a running Electron app over the Chrome DevTools
// Protocol (--remote-debugging-port) and record what every window shows over
// time: URL, title, visible text, console messages, uncaught errors and a
// screenshot. Used by .github/workflows/mac-diagnostics.yml.
//
// usage: node scripts/diag/mac-probe.mjs <port> <outDir> <seconds>
import fs from "node:fs";
import path from "node:path";

const [port = "9222", outDir = "probe-out", secondsArg = "90"] = process.argv.slice(2);
const seconds = Number(secondsArg);
fs.mkdirSync(outDir, { recursive: true });
const logFile = path.join(outDir, "probe.log");
const out = (line) => {
  const entry = `${new Date().toISOString()} ${line}`;
  console.log(entry);
  fs.appendFileSync(logFile, entry + "\n");
};

const sockets = new Map(); // targetId -> { ws, nextId, pending }

function connect(target) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    const conn = { ws, nextId: 1, pending: new Map() };
    ws.onopen = () => resolve(conn);
    ws.onerror = (e) => reject(new Error(`ws error ${e?.message ?? ""}`));
    ws.onmessage = (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && conn.pending.has(msg.id)) {
        conn.pending.get(msg.id)(msg);
        conn.pending.delete(msg.id);
        return;
      }
      const tag = `[${target.id.slice(0, 6)}]`;
      if (msg.method === "Runtime.consoleAPICalled") {
        const args = msg.params.args.map((a) => a.value ?? a.description ?? a.type).join(" ");
        out(`${tag} console.${msg.params.type}: ${args}`);
      } else if (msg.method === "Runtime.exceptionThrown") {
        const d = msg.params.exceptionDetails;
        out(`${tag} EXCEPTION: ${d.exception?.description ?? d.text}`);
      } else if (msg.method === "Log.entryAdded") {
        const e = msg.params.entry;
        out(`${tag} log.${e.level} (${e.source}): ${e.text} ${e.url ?? ""}`);
      } else if (msg.method === "Network.loadingFailed") {
        out(`${tag} net FAILED ${msg.params.errorText} ${msg.params.requestId}`);
      } else if (msg.method === "Network.requestWillBeSent") {
        out(`${tag} net -> ${msg.params.request.method} ${msg.params.request.url}`);
      } else if (msg.method === "Network.responseReceived") {
        out(`${tag} net <- ${msg.params.response.status} ${msg.params.response.url}`);
      }
    };
  });
}

function send(conn, method, params = {}) {
  return new Promise((resolve) => {
    const id = conn.nextId++;
    conn.pending.set(id, resolve);
    conn.ws.send(JSON.stringify({ id, method, params }));
    setTimeout(() => {
      if (conn.pending.has(id)) {
        conn.pending.delete(id);
        resolve({ error: { message: `timeout ${method}` } });
      }
    }, 10_000);
  });
}

const deadline = Date.now() + seconds * 1000;
let round = 0;
while (Date.now() < deadline) {
  round++;
  let targets = [];
  try {
    const r = await fetch(`http://127.0.0.1:${port}/json/list`);
    targets = await r.json();
  } catch (err) {
    out(`round ${round}: devtools not reachable yet (${err.message})`);
    await new Promise((r) => setTimeout(r, 3000));
    continue;
  }
  out(`round ${round}: ${targets.length} target(s): ${targets.map((t) => `${t.type}:${t.url}`).join(" | ")}`);
  for (const t of targets.filter((t) => t.type === "page")) {
    try {
      let conn = sockets.get(t.id);
      if (!conn) {
        conn = await connect(t);
        sockets.set(t.id, conn);
        await send(conn, "Runtime.enable");
        await send(conn, "Log.enable");
        await send(conn, "Network.enable");
        await send(conn, "Page.enable");
      }
      const ev = await send(conn, "Runtime.evaluate", {
        expression: `JSON.stringify({href: location.href, title: document.title, ready: document.readyState, text: (document.body && document.body.innerText || "").slice(0, 1200), electron: !!window.electronAPI, hasFocus: document.hasFocus(), vis: document.visibilityState})`,
        returnByValue: true,
      });
      out(`[${t.id.slice(0, 6)}] state: ${ev.result?.result?.value ?? JSON.stringify(ev.error ?? ev.result)}`);
      const shot = await send(conn, "Page.captureScreenshot", { format: "png" });
      if (shot.result?.data) {
        fs.writeFileSync(path.join(outDir, `shot-${String(round).padStart(2, "0")}-${t.id.slice(0, 6)}.png`), Buffer.from(shot.result.data, "base64"));
      } else {
        out(`[${t.id.slice(0, 6)}] screenshot failed: ${JSON.stringify(shot.error)}`);
      }
    } catch (err) {
      out(`[${t.id.slice(0, 6)}] probe error: ${err.message}`);
      sockets.delete(t.id);
    }
  }
  await new Promise((r) => setTimeout(r, 8000));
}
for (const c of sockets.values()) try { c.ws.close(); } catch {}
out("probe done");
process.exit(0);
