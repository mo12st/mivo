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

async function waitForTarget(deadlineMs = 60000) {
  const until = Date.now() + deadlineMs;
  let lastErr = "no attempt";
  while (Date.now() < until) {
    try {
      const list = await targets();
      const page = list.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
      if (page) return page;
      lastErr = `no page target among ${list.length}`;
    } catch (e) {
      lastErr = e.message;
    }
    await sleep(1000);
  }
  throw new Error(`no devtools target after ${deadlineMs}ms (${lastErr})`);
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
