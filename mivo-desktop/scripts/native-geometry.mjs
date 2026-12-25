// Where the app thinks the player is, at the instant the runner grabs the
// screen. Measurement only: it asserts nothing and it fails nothing.
//
// The question it answers: run 51626132110 showed the app on the player
// route with mpv's log saying "VO: [gpu-next] 640x360 yuv420p", while the
// screen grab of the same window showed a black player area. Either the
// picture is drawn into a child window the compositor covers, or there is
// no picture. The route says whether the player was even open; #player's
// rect says where the app asked for the picture; the runner reads the
// child window's real rect and visibility from Windows beside this.
//
// Usage: node scripts/native-geometry.mjs <port> <outDir>
import { writeFileSync, mkdirSync, rmSync } from "node:fs";

const port = Number(process.argv[2] || 9222);
const outDir = process.argv[3] || "proof-out";
mkdirSync(outDir, { recursive: true });
// Never let a failed read be judged from the previous snapshot.
rmSync(`${outDir}/geometry.json`, { force: true });

const log = (m) => console.log(`[geometry] ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForTarget() {
  const until = Date.now() + 60000;
  while (Date.now() < until) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      const list = await res.json();
      const page = list.find((t) => t.type === "page" && /tauri\.localhost/.test(t.url));
      if (page?.webSocketDebuggerUrl) return page;
    } catch { /* the port is not up yet */ }
    await sleep(400);
  }
  throw new Error(`no devtools page on port ${port}`);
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
      if (msg.error) reject(new Error(JSON.stringify(msg.error)));
      else resolve(msg.result);
    }
  });
  return (method, params = {}) => new Promise((resolve, reject) => {
    const mid = ++id;
    pending.set(mid, { resolve, reject });
    ws.send(JSON.stringify({ id: mid, method, params }));
    setTimeout(() => {
      if (pending.has(mid)) { pending.delete(mid); reject(new Error(`${method} timed out`)); }
    }, 30000);
  });
}

const snapshot = `(() => {
  const el = document.querySelector('#player');
  const r = el ? el.getBoundingClientRect() : null;
  const v = document.querySelector('#p-video') || document.querySelector('#player video');
  const hdr = document.querySelector('#player h1, .player-title, [data-player-title]');
  return {
    href: String(location.href),
    hash: String(location.hash || ''),
    player: r ? { x: Math.round(r.x), y: Math.round(r.y),
                  w: Math.round(r.width), h: Math.round(r.height) } : null,
    video: v ? { ready: v.readyState, t: v.currentTime, paused: v.paused,
                 w: v.videoWidth, src: String(v.currentSrc || v.src || '').slice(0, 120) } : null,
    title: hdr ? String(hdr.textContent || '').slice(0, 80) : null,
    play: (() => { const b = document.querySelector('#p-play');
      if (!b) return null; const r = b.getBoundingClientRect();
      return { x: Math.round(r.x), y: Math.round(r.y),
               w: Math.round(r.width), h: Math.round(r.height) }; })(),
    timeText: document.querySelector('#p-time')?.textContent || null,
    fail: (() => { const f = document.querySelector('#pl-fail');
      if (!f) return null; const r = f.getBoundingClientRect();
      return { text: String(f.innerText || f.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 240),
        x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
        display: getComputedStyle(f).display, visibility: getComputedStyle(f).visibility }; })(),
    ctlDisplay: (() => { const c = document.querySelector('#player .ctl');
      return c ? getComputedStyle(c).display : null; })(),
    playerClass: el ? el.className : null,
    atPlay: (() => { const b = document.querySelector('#p-play');
      if (!b) return null; const r = b.getBoundingClientRect();
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      const ctl = document.querySelector('#player .ctl');
      const cs = ctl ? getComputedStyle(ctl) : null;
      return { hit: hit ? (hit.id || hit.className || hit.tagName) : null,
        ctlOpacity: cs?.opacity, ctlPointer: cs?.pointerEvents }; })(),
    // The panel click's DOM verdict, measured where the click lands:
    // what elementFromPoint returns at the audiosubs centre, the stack
    // under it, and whether the toggle itself carries a handler. A
    // rect alone cannot tell an overlay from a dead handler.
    atAudiosubs: (() => { const b = document.querySelector('#p-audiosubs');
      if (!b) return null; const r = b.getBoundingClientRect();
      const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
      const describe = (e) => { if (!e) return null;
        const cs = getComputedStyle(e);
        return { tag: e.tagName.toLowerCase(), id: e.id || '',
          cls: String(e.className?.baseVal ?? e.className ?? '').slice(0, 60),
          pointer: cs.pointerEvents, z: cs.zIndex, pos: cs.position,
          opacity: cs.opacity }; };
      const hit = document.elementFromPoint(cx, cy);
      const ctl = document.querySelector('#player .ctl');
      const cs = ctl ? getComputedStyle(ctl) : null;
      return { cx: Math.round(cx), cy: Math.round(cy),
        hit: describe(hit), hitIsToggle: hit === b,
        hitInsideToggle: !!hit && b.contains(hit),
        toggleOnclick: typeof b.onclick,
        ctlOpacity: cs?.opacity, ctlPointer: cs?.pointerEvents,
        stack: document.elementsFromPoint(cx, cy).slice(0, 6).map(describe) }; })(),
    idle: !!el?.classList.contains('idle'),
    fullscreen: !!document.fullscreenElement,
    windowFullscreen: window.innerWidth >= screen.width - 2 && window.innerHeight >= screen.height - 2,
    panels: Object.fromEntries(['#p-aspanel','#p-qmenu','#p-moremenu','#p-smenu']
      .map((sel) => [sel, !!document.querySelector(sel)?.hidden])),
    audiosubs: (() => { const b=document.querySelector('#p-audiosubs');
      if(!b) return null; const r=b.getBoundingClientRect();
      return {x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height)}; })(),
    // The picture rect the page asks Rust for, recomputed the same way
    // nativeVideoRect() in main.js computes it: player rect minus the
    // header band on top and the control strip (timeline top) below,
    // reserving Skip/Next-Up while shown, clipped to the viewport.
    // CSS pixels, one decimal: the harness scales by dpr and compares
    // against the native container window's screen rect (<=2px).
    picture: (() => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const top = el.querySelector('.top')?.getBoundingClientRect();
      const inset = top ? Math.max(0, Math.round(top.bottom - r.top)) : 0;
      const tl = el.querySelector('#p-tl')?.getBoundingClientRect()
        || el.querySelector('.ctl')?.getBoundingClientRect();
      let bottom = tl ? Math.max(0, Math.round(r.top + r.height - tl.top)) : 0;
      for (const sel of ['#p-skip', '#p-nextup']) {
        const n = el.querySelector(sel);
        if (n && !n.hidden)
          bottom = Math.max(bottom,
            Math.round(r.top + r.height - n.getBoundingClientRect().top) + 8);
      }
      const left = Math.max(0, r.left), topEdge = Math.max(0, r.top + inset);
      const right = Math.min(window.innerWidth, r.left + r.width);
      const bottomEdge = Math.min(window.innerHeight, r.top + r.height - bottom);
      if (right - left < 2 || bottomEdge - topEdge < 2) return null;
      const one = (v) => Math.round(v * 10) / 10;
      return { x: one(left), y: one(topEdge),
               w: one(right - left), h: one(bottomEdge - topEdge) };
    })(),
    timeline: (() => { const t = document.querySelector('#p-tl');
      if (!t) return null; const r = t.getBoundingClientRect();
      const one = (v) => Math.round(v * 10) / 10;
      return { x: one(r.x), y: one(r.y), w: one(r.width), h: one(r.height) }; })(),
    ctl: (() => { const c = document.querySelector('#player .ctl');
      if (!c) return null; const r = c.getBoundingClientRect();
      return { x: Math.round(r.x), y: Math.round(r.y),
               w: Math.round(r.width), h: Math.round(r.height) }; })(),
    vol: document.querySelector('#p-vol')?.value || null,
    speed: document.querySelector('#p-speedlabel')?.textContent || null,
    nativeRows: document.querySelectorAll('[data-naudio],[data-nsub]').length,
    dpr: window.devicePixelRatio || 1,
    inner: { w: window.innerWidth, h: window.innerHeight },
    ring: (window.__mivoPhaseRing || []).slice(-14).map(String),
  };
})()`;

async function main() {
  const target = await waitForTarget();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", () => reject(new Error("websocket error")), { once: true });
    setTimeout(() => reject(new Error("websocket open timed out")), 15000);
  });
  const send = client(ws);
  await send("Runtime.enable");
  const evalJs = async (expression) => {
    const r = await send("Runtime.evaluate", {
      expression, returnByValue: true, awaitPromise: true });
    if (r?.exceptionDetails) {
      throw new Error(`js: ${r.exceptionDetails.text || "exception"} ${r.exceptionDetails.exception?.description || ""}`);
    }
    return r?.result?.value;
  };

  let snap = null;
  const until = Date.now() + 40000;
  while (Date.now() < until) {
    snap = await evalJs(snapshot).catch(() => null);
    // Wait until the player route is up and asking for a rect, or the time
    // runs out: a snapshot of the home page answers a different question.
    const expectFail = process.env.MIVO_GEOMETRY_EXPECT === "fail";
    const clock = Number(String(snap?.timeText || "").split("/")[0].split(":").reduce((a, n) => a * 60 + (Number(n) || 0), 0));
    if (snap?.player && snap.player.w > 1 && snap.player.h > 1
        && (process.env.MIVO_GEOMETRY_FAST === "1"
          || (expectFail ? (snap.fail && snap.fail.w > 1 && snap.fail.h > 1 && snap.fail.text)
                       : (snap.play && clock > 0)))) break;
    await sleep(1000);
  }
  if (!snap) { log("no snapshot: the page never answered"); process.exit(1); }

  // What is inside #player, element by element, with the rect it occupies.
  // The picture is its own window now, so this dump beside the screen grab
  // is what says which of the app's own elements the window covers.
  const dom = await evalJs(`(() => {
    const root = document.querySelector('#player');
    if (!root) return [];
    const out = [];
    const walk = (el, depth) => {
      if (out.length > 120) return;
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      out.push({ d: depth, tag: el.tagName.toLowerCase(), id: el.id || "",
        cls: String(el.className || "").slice(0, 60),
        x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
        display: cs.display, visibility: cs.visibility, opacity: cs.opacity, hidden: el.hidden === true });
      for (const c of el.children) walk(c, depth + 1);
    };
    walk(root, 0);
    return out;
  })()`).catch(() => []);
  writeFileSync(`${outDir}/dom.json`, JSON.stringify(dom, null, 2));
  for (const e of dom.filter((e) => e.d <= 1).slice(0, 20)) {
    log(`dom ${"  ".repeat(e.d)}${e.tag}${e.id ? "#" + e.id : ""}${e.cls ? "." + e.cls.split(" ")[0] : ""} ${e.x},${e.y} ${e.w}x${e.h} display=${e.display} opacity=${e.opacity}${e.hidden ? " hidden" : ""}`);
  }

  writeFileSync(`${outDir}/geometry.json`, JSON.stringify(snap, null, 2));
  log(`href=${snap.href}`);
  log(`hash=${snap.hash || "(none)"} title=${JSON.stringify(snap.title)}`);
  log(`player=${JSON.stringify(snap.player)} dpr=${snap.dpr} inner=${snap.inner.w}x${snap.inner.h}`);
  log(`video=${JSON.stringify(snap.video)}`);
  log(`play=${JSON.stringify(snap.play)} time=${JSON.stringify(snap.timeText)} ctl=${snap.ctlDisplay}`);
  log(`picture=${JSON.stringify(snap.picture)} timeline=${JSON.stringify(snap.timeline)} audiosubs=${JSON.stringify(snap.audiosubs)}`);
  log(`atAudiosubs=${JSON.stringify(snap.atAudiosubs)} class=${snap.playerClass} idle=${snap.idle}`);
  log(`fail=${JSON.stringify(snap.fail)}`);
  for (const l of snap.ring.slice(-8)) log(`ring ${l.replace(/^\S+\s+/, "")}`);
  ws.close();
  process.exit(0);
}

main().catch((e) => {
  log(`failed: ${e.message}`);
  process.exit(0); // measurement only: never fails the job
});
