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

// The app creates its webview seconds after launch, so this races it.
// Poll the list fresh on every attempt for the whole window, and keep
// the two failures apart: a devtools endpoint that never opened is a
// different finding from one that opened without the app's page.
async function waitForTarget(deadlineMs = 180000) {
  const until = Date.now() + deadlineMs;
  let last = [];
  let endpointOpened = false;
  let attempts = 0;
  while (Date.now() < until) {
    attempts++;
    try {
      const list = await targets();      // fresh every attempt
      endpointOpened = true;
      last = list;
      const page = list.find((t) => t.type === "page"
        && t.webSocketDebuggerUrl && String(t.url || "").includes(APP_URL));
      if (page) { log(`target after ${attempts} attempts`); return page; }
    } catch { /* not listening yet */ }
    await sleep(1000);
  }
  const seen = last.map((t) => `${t.type}:${t.url}`).join(", ") || "none";
  if (!endpointOpened)
    throw new Error(`devtools endpoint never opened on port ${port} after ${attempts} attempts: the app did not take MIVO_CDP_PORT`);
  throw new Error(`devtools opened but no ${APP_URL} page target in ${attempts} attempts (targets: ${seen})`);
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
  if (process.argv.includes("--play")) {
    try { await playGate(send, outDir); }
    finally { ws.close(); }
    return;
  }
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

// ---- play gate (stage 1.1, objective 2) -------------------------------
// Runs only with --play. Clicks a real title, then Play, through CDP at
// the element's centre (UIAutomation has no coordinates for a WebView2
// control, which is why the old walkthrough clicked nothing and called
// the home page player-1024x720.png). Then it asserts on the app's own
// state: a video element with a moving clock, and a ttff record in the
// ring the app already keeps. No frame, no pass.
async function playGate(send, outDir) {
  const evalJs = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text || "eval failed");
    return r.result?.value;
  };
  const click = async (selector) => {
    const box = await evalJs(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return null;
      el.scrollIntoView({block:"center"});
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return null;
      return {x: r.left + r.width/2, y: r.top + r.height/2, tag: el.tagName};
    })()`);
    if (!box) return null;
    for (const type of ["mousePressed", "mouseReleased"])
      await send("Input.dispatchMouseEvent", {
        type, x: box.x, y: box.y, button: "left", clickCount: 1 });
    return box;
  };

  // Onboarding sits over the home page on a first run, so the title
  // click lands behind it and the gate fails for the wrong reason.
  // Dismiss it first, and say plainly when it cannot be dismissed.
  const dismissOnboarding = async () => {
    const hit = await evalJs(`(() => {
      const want = /continue as guest|guest|skip|متابعة|تخطي|زائر/i;
      const nodes = [...document.querySelectorAll('button,[role="button"],a,[data-a]')];
      const el = nodes.find((n) => want.test((n.textContent||"").trim())
        && n.getBoundingClientRect().width > 0);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width/2, y: r.top + r.height/2,
        text: (el.textContent||"").trim().slice(0,40) };
    })()`);
    if (!hit) return { dismissed: false, why: "no guest/continue control on screen" };
    for (const type of ["mousePressed", "mouseReleased"])
      await send("Input.dispatchMouseEvent", {
        type, x: hit.x, y: hit.y, button: "left", clickCount: 1 });
    await sleep(1500);
    const gone = await evalJs(`(() => {
      const want = /continue as guest|guest|متابعة|تخطي|زائر/i;
      return ![...document.querySelectorAll('button,[role="button"],a,[data-a]')]
        .some((n) => want.test((n.textContent||"").trim())
          && n.getBoundingClientRect().width > 0);
    })()`);
    return { dismissed: !!gone, text: hit.text };
  };

  const onboard = await dismissOnboarding();
  log(`onboarding ${JSON.stringify(onboard)}`);
  if (!onboard.dismissed)
    throw new Error(`could not dismiss onboarding: ${onboard.why || onboard.text || "control still on screen"}`);
  await sleep(1500);

  // Deterministic local media: the gate must test the player, not the
  // internet. The URL comes from the probe job's own HTTP server.
  const mediaUrl = process.env.MIVO_TEST_MEDIA_URL || "";
  if (mediaUrl) {
    log(`local media ${mediaUrl}`);
    await evalJs(`(() => {
      const s = JSON.parse(localStorage.getItem('mivo-settings')||'{}');
      s.streamUrl = ${JSON.stringify(mediaUrl)};
      s.onboarded = true;
      localStorage.setItem('mivo-settings', JSON.stringify(s));
      return true;
    })()`);
    await send("Page.reload", { ignoreCache: false });
    const until = Date.now() + 30000;
    let ready = false;
    while (Date.now() < until) {
      await sleep(1000);
      ready = await evalJs("!!document.querySelector('[data-a], .card, #home, body *')").catch(() => false);
      if (ready) break;
    }
    if (!ready) throw new Error("app did not come back after reload with local media");
    await sleep(2000);
  }

  const cardSel = await evalJs(`(() => {
    const cands = ['[data-a="open"]','.card','[data-card]','.poster','.tile'];
    for (const s of cands) if (document.querySelector(s)) return s;
    return null;
  })()`);
  if (!cardSel) throw new Error("no title card selector matched on the home page");
  log(`clicking a title with ${cardSel}`);
  const card = await click(cardSel);
  if (!card) throw new Error(`card ${cardSel} had no box`);
  await sleep(6000);

  if (mediaUrl) {
    const srcSel = await evalJs(`(() => {
      const cands = ['[data-a="psources"]','[data-a="sources"]','.pl-srcbtn'];
      for (const s of cands) if (document.querySelector(s)) return s;
      return null;
    })()`);
    if (!srcSel) throw new Error("local media: no sources control on the title page");
    log(`opening sources with ${srcSel}`);
    if (!(await click(srcSel))) throw new Error(`sources control ${srcSel} had no box`);
    await sleep(2000);
    const customSel = '[data-a="stream-custom"]';
    const hasCustom = await evalJs(`!!document.querySelector('${customSel}')`);
    if (!hasCustom) throw new Error("local media: the custom-stream row is not in the sources list");
    log("playing the local file through the custom stream row");
    if (!(await click(customSel))) throw new Error("custom stream row had no box");
    await sleep(1000);
  }

  const playSel = await evalJs(`(() => {
    const cands = ['[data-a="play"]','#p-play','button[data-a="resume"]','.btn.play'];
    for (const s of cands) if (document.querySelector(s)) return s;
    return null;
  })()`);
  if (!playSel) throw new Error("no play control found after opening a title");
  if (mediaUrl && await evalJs("!!document.querySelector('#p-video')")) {
    log("custom stream opened the player; no separate Play press needed");
  } else {
  log(`pressing play with ${playSel}`);
  if (!(await click(playSel))) throw new Error(`play control ${playSel} had no box`);
  }

  // A frame is a video element with a clock that moved.
  const until = Date.now() + 45000;
  let frame = null;
  while (Date.now() < until) {
    await sleep(2000);
    frame = await evalJs(`(() => {
      const v = document.querySelector('#p-video');
      if (!v) return {found:false};
      return {found:true, ready:v.readyState, t:v.currentTime, w:v.videoWidth, h:v.videoHeight,
        paused:v.paused, err:v.error ? v.error.code : null};
    })()`);
    if (frame?.found && frame.ready >= 2 && frame.t > 0.2) break;
  }
  log(`video state ${JSON.stringify(frame)}`);
  const shot = await send("Page.captureScreenshot", { format: "png" });
  if (shot?.data) writeFileSync(`${outDir}/player-frame.png`, Buffer.from(shot.data, "base64"));

  const ttff = await evalJs(`(() => {
    try { const r = JSON.parse(localStorage.getItem('mivo-ttff')||'[]');
      return r.length ? r[r.length-1] : null; } catch (e) { return null; }
  })()`);
  log(`ttff ring latest ${JSON.stringify(ttff)}`);

  writeFileSync(`${outDir}/play-gate.json`, JSON.stringify({
    frame, ttff, cardSel, playSel, at: new Date().toISOString() }, null, 2));
  if (!(frame?.found && frame.ready >= 2 && frame.t > 0.2))
    throw new Error(`no moving frame: ${JSON.stringify(frame)}`);
  if (!ttff || !(ttff.total > 0))
    throw new Error("no ttff record in the ring: the play never reached first frame");
  log(`PLAY GATE PASSED ttff=${ttff.total}ms gaps=${JSON.stringify(ttff.gaps || {})}`);
}
