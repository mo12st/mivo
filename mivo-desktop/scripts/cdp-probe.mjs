// CDP probe for the Windows playback lab (stage 1.1, objective 2).
//
// The question this answers, before any fixture work: does a real CDP
// connection reach the Tauri app's WebView2? If it does, the lab can
// drive a play through the same DOM the UI uses. If it does not, the
// plan changes and we say so instead of building on an assumption.
//
// Zero dependencies: the runner's Node has a global WebSocket, so this
// speaks the DevTools protocol directly.
//
// Usage: node scripts/cdp-probe.mjs <port> <outDir>

import { writeFileSync, mkdirSync } from "node:fs";

const port = Number(process.argv[2] || 9222);
const outDir = process.argv[3] || "ci-shots";
mkdirSync(outDir, { recursive: true });

const log = (m) => console.log(`[cdp] ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function targets() {
  const res = await fetch(`http://127.0.0.1:${port}/json/list`, { method: "GET" });
  if (!res.ok) throw new Error(`devtools http ${res.status}`);
  return res.json();
}

// The app's own page, not the first page target that happens to exist.
// v1.8.165 passed against about:blank because it took the first one; a
// probe that passes without the app is worse than no probe at all.
const APP_URL = "tauri.localhost";

async function waitForTarget(deadlineMs = 90000) {
  const until = Date.now() + deadlineMs;
  let last = [];
  while (Date.now() < until) {
    try {
      const list = await targets();
      last = list;
      const page = list.find((t) => t.type === "page"
        && t.webSocketDebuggerUrl && String(t.url || "").includes(APP_URL));
      if (page) return page;
    } catch { /* not listening yet */ }
    await sleep(1000);
  }
  const seen = last.map((t) => `${t.type}:${t.url}`).join(", ") || "none";
  throw new Error(`no ${APP_URL} page target after ${deadlineMs}ms (targets: ${seen})`);
}

function client(ws) {
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message || "cdp error"));
      else resolve(msg.result);
    }
  });
  return (method, params = {}) => new Promise((resolve, reject) => {
    const myId = ++id;
    pending.set(myId, { resolve, reject });
    ws.send(JSON.stringify({ id: myId, method, params }));
    setTimeout(() => {
      if (pending.has(myId)) { pending.delete(myId); reject(new Error(`${method} timed out`)); }
    }, 15000);
  });
}

async function main() {
  const target = await waitForTarget();
  log(`target url=${target.url} type=${target.type}`);
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", () => reject(new Error("websocket error")), { once: true });
    setTimeout(() => reject(new Error("websocket open timed out")), 10000);
  });
  log("websocket open");
  const send = client(ws);
  await send("Runtime.enable");
  const title = await send("Runtime.evaluate", {
    expression: "document.title", returnByValue: true });
  const dom = await send("Runtime.evaluate", {
    expression: "({url: location.href, nodes: document.querySelectorAll('*').length, player: !!document.querySelector('#player')})",
    returnByValue: true });
  if (!String(dom.result?.value?.url || "").includes(APP_URL))
    throw new Error(`attached to the wrong page: ${dom.result?.value?.url}`);
  if (!title.result?.value)
    throw new Error("attached page has no title: not the app");
  log(`document.title=${JSON.stringify(title.result?.value)}`);
  log(`dom=${JSON.stringify(dom.result?.value)}`);
  await send("Page.enable");
  const shot = await send("Page.captureScreenshot", { format: "png" });
  if (shot?.data) {
    writeFileSync(`${outDir}/cdp-probe.png`, Buffer.from(shot.data, "base64"));
    log(`screenshot bytes=${Buffer.from(shot.data, "base64").length}`);
  }
  writeFileSync(`${outDir}/cdp-probe.json`, JSON.stringify({
    reached: true, title: title.result?.value, dom: dom.result?.value,
    at: new Date().toISOString() }, null, 2));
  ws.close();
  log("CDP REACHED THE APP");
}

main().catch((e) => {
  log(`CDP DID NOT REACH THE APP: ${e.message}`);
  try {
    writeFileSync(`${outDir}/cdp-probe.json`,
      JSON.stringify({ reached: false, error: e.message, at: new Date().toISOString() }, null, 2));
  } catch { /* best effort */ }
  process.exit(1);
});
