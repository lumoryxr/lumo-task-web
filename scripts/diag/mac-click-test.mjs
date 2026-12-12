// Real-click check: wait for the onboarding screen, click its primary button
// with a REAL OS mouse event (scripts/diag/click.swift), and report whether
// the page reacted. A JS .click() would bypass the window's drag regions —
// exactly what this needs to catch.
// usage: node scripts/diag/mac-click-test.mjs <port> <clickBinary> <label>
import { execFileSync } from "node:child_process";

const [port, clicker, label] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function pageTarget() {
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const t = list.find((x) => x.type === "page" && x.url.includes("index.html"));
      if (t) return t;
    } catch {}
    await sleep(1000);
  }
  throw new Error("app page never appeared");
}

function cdp(url) {
  const ws = new WebSocket(url);
  let id = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(String(ev.data));
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  };
  const ready = new Promise((r) => (ws.onopen = r));
  return {
    ready,
    send: (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); }),
    close: () => ws.close(),
  };
}

const t = await pageTarget();
const c = cdp(t.webSocketDebuggerUrl);
await c.ready;
const evalv = async (expr) => (await c.send("Runtime.evaluate", { expression: expr, returnByValue: true })).result?.result?.value;

for (let i = 0; i < 60; i++) {
  if ((await evalv(`document.body.innerText`))?.includes("STEP 1")) break;
  await sleep(1000);
}
await sleep(2000);
const before = await evalv(`(() => { const m = document.body.innerText.match(/STEP (\\d) \\/ 4/); return m ? m[1] : null })()`);
const target = await evalv(`(() => {
  const b = [...document.querySelectorAll("button")].find(b => /set it up|开始设置|Continue|继续/i.test(b.innerText));
  if (!b) return null;
  const r = b.getBoundingClientRect();
  return { text: b.innerText, x: window.screenX + r.left + r.width / 2, y: window.screenY + r.top + r.height / 2, sx: window.screenX, sy: window.screenY };
})()`);
console.log(`[${label}] before step=${before} button=${JSON.stringify(target)}`);
if (!target) { console.log(`[${label}] RESULT: no button found`); process.exit(2); }
console.log(execFileSync(clicker, [String(Math.round(target.x)), String(Math.round(target.y))], { encoding: "utf8" }).trim());
await sleep(1500);
const after = await evalv(`(() => { const m = document.body.innerText.match(/STEP (\\d) \\/ 4/); return m ? m[1] : null })()`);
const pos = await evalv(`({ sx: window.screenX, sy: window.screenY })`);
console.log(`[${label}] after step=${after} window=${JSON.stringify(pos)}`);
console.log(`[${label}] RESULT: ${after !== before ? "CLICK WORKED" : "CLICK IGNORED (page did not react)"}`);
c.close();
process.exit(0);
