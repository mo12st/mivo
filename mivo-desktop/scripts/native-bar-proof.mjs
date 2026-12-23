// Native bar proof: does Mivo's own bar draw over the native mpv picture?
//
// This drives the same Tauri command the app calls on a native play
// (`mpv_play`) through CDP, then waits for the artifacts the bar script
// writes from inside mpv: the mpv window screenshot (picture + bar) and
// its JSON report. A pass means mpv really rendered both, not that a
// command returned.
//
// Usage: node scripts/native-bar-proof.mjs <port> <outDir> <mediaUrl>

import { readFileSync, writeFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import { resolve } from "node:path";

const port = Number(process.argv[2] || 9222);
const outDir = process.argv[3] || "ci-shots";
const mediaUrl = process.argv[4] || process.env.MIVO_TEST_MEDIA_URL || "";
const shot = process.env.MIVO_BAR_PROOF_SHOT || resolve(outDir, "mivo-bar.png");

// The card's still is raw RGBA: overlay-add takes pixels, not a JPEG, so the
// proof writes the pixels the app would write. A plain gradient with a bright
// band, big enough that a wrong crop or a wrong stride shows.
if (process.env.MIVO_BAR_PROOF_STILL) {
  const w = 320;
  const h = 180;
  const buf = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const band = y > 96 && y < 128;
      // mpv's overlay-add takes premultiplied BGRA and nothing else, so the
      // proof writes the same order the app has to.
      const r = band ? 250 : Math.round(20 + (x / w) * 90);
      const g = band ? 210 : Math.round(40 + (y / h) * 70);
      const b = band ? 90 : 120;
      buf[i] = b;
      buf[i + 1] = g;
      buf[i + 2] = r;
      buf[i + 3] = 255;
    }
  }
  mkdirSync(outDir, { recursive: true });
  writeFileSync(process.env.MIVO_BAR_PROOF_STILL, buf);
}
const reportPath = `${shot}.json`;

mkdirSync(outDir, { recursive: true });
const log = (m) => console.log(`[bar-proof] ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (!mediaUrl) {
  console.error("[bar-proof] no media url: pass it as the third argument");
  process.exit(2);
}

const APP_URL = "tauri.localhost";

async function waitForTarget(deadlineMs = 180000) {
  const until = Date.now() + deadlineMs;
  let last = [];
  while (Date.now() < until) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (res.ok) {
        last = await res.json();
        const page = last.find((t) => t.type === "page"
          && t.webSocketDebuggerUrl && String(t.url || "").includes(APP_URL));
        if (page) return page;
      }
    } catch { /* not listening yet */ }
    await sleep(1000);
  }
  const seen = last.map((t) => `${t.type}:${t.url}`).join(", ") || "none";
  throw new Error(`no ${APP_URL} page target on port ${port} (targets: ${seen})`);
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
      if (pending.has(myId)) {
        pending.delete(myId);
        reject(new Error(`${method} timed out`));
      }
    }, 30000);
  });
}

async function main() {
  const target = await waitForTarget();
  log(`target url=${target.url}`);
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.addEventListener("open", res, { once: true });
    ws.addEventListener("error", () => rej(new Error("websocket error")), { once: true });
    setTimeout(() => rej(new Error("websocket open timed out")), 15000);
  });
  const send = client(ws);
  await send("Runtime.enable");
  const evalJs = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text || "eval failed");
    return r.result?.value;
  };

  // The app's page must be there before anything is invoked on it.
  const until = Date.now() + 30000;
  let where = null;
  while (Date.now() < until) {
    where = await evalJs("location.href");
    if (String(where || "").includes(APP_URL)) break;
    await sleep(500);
  }
  if (!String(where || "").includes(APP_URL)) throw new Error(`page is ${where}, not the app`);

  const view = await evalJs("({w: window.innerWidth, h: window.innerHeight})");
  log(`view ${view.w}x${view.h}`);
  if (!view || view.w < 600 || view.h < 400) throw new Error(`window too small: ${JSON.stringify(view)}`);

  const hasInvoke = await evalJs("!!(window.__TAURI__ && (window.__TAURI__.core || window.__TAURI__).invoke)");
  if (!hasInvoke) throw new Error("window.__TAURI__.invoke is missing: cannot reach the native player");

  // The same command the app's own native path calls, with the same shape.
  const invoked = await evalJs(`(async () => {
    const invoke = window.__TAURI__.core ? window.__TAURI__.core.invoke : window.__TAURI__.invoke;
    try {
      const r = await invoke("mpv_play", {
        url: ${JSON.stringify(mediaUrl)},
        headers: [],
        nativeControls: true,
        x: 0, y: 0,
        w: ${Math.round(view.w)}, h: ${Math.round(view.h)},
      });
      return { ok: true, result: String(r) };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  })()`);
  log(`mpv_play ${JSON.stringify(invoked)}`);
  if (!invoked?.ok) throw new Error(`mpv_play refused: ${invoked?.error}`);

  // The bar script writes the screenshot from inside mpv once the file is
  // loaded, so the artifacts appearing is the proof that it ran.
  const deadline = Date.now() + 150000;
  let report = null;
  while (Date.now() < deadline) {
    if (existsSync(reportPath)) {
      try {
        report = JSON.parse(readFileSync(reportPath, "utf8"));
        break;
      } catch { /* still being written */ }
    }
    await sleep(1000);
  }
  if (!report) {
    const marker = `${shot}.loaded`;
    if (existsSync(marker)) {
      throw new Error(`the bar script loaded but wrote no report at ${reportPath} within 150s`
        + ` (marker: ${readFileSync(marker, "utf8").trim()})`);
    }
    throw new Error(`the bar script never loaded: no ${marker} and no report within 150s`);
  }
  log(`report ${JSON.stringify(report)}`);

  const problems = [];
  if (report.script !== "mivo_bar.lua") problems.push(`report is not from the bar (script=${report.script})`);
  if (!(report.osd_width > 0) || !(report.osd_height > 0)) problems.push("the bar never learned the OSD size");
  if (!(report.bar_height > 0)) problems.push("the bar reported no height");
  if (!(report.video_height > 0)) problems.push("no decoded video height: nothing was playing");
  if (!(report.duration > 0)) problems.push("no duration: the file did not load");
  if (!(report.time_pos > 0)) problems.push("the clock never moved");
  if (!(report.overlay_bytes > 0)) problems.push("the overlay had no content: the bar drew nothing");
  // "window" is the mode that carries the OSD, so it is the only one that
  // can show a bar at all. mpv returns nothing useful from the command, so
  // the file itself is the evidence.
  if (report.shot_mode !== "window") problems.push(`screenshot mode is ${report.shot_mode}, not window: no OSD in it`);
  if (!(report.shot_bytes > 1000)) problems.push(`screenshot is empty or missing (${report.shot_bytes} bytes)`);
  if (report.json_selftest !== "ok") problems.push(`the bar cannot read messages from the app (json_selftest=${report.json_selftest})`);
  // The card's and the sheet's boxes are read off the bar's own overlay dump,
  // not off a guess at the pixels: the fill and its border are the same
  // rounded path, so the width that appears twice in the dump is the box.
  // Gated on the tier the bar actually drew, which the check below has already
  // held to the tier the run asked for.
  if (process.env.MIVO_BAR_PROOF_DUMP) {
    const want = { A: { upnext: 340, more: 356 }, C: { upnext: 272, more: 300 } }[report.tier];
    if (want) {
      for (const [panel, width] of Object.entries(want)) {
        const dump = shot.replace(/\.png$/, `-${panel}.png.ass`);
        if (!existsSync(dump)) continue;
        const counts = new Map();
        for (const line of readFileSync(dump, "utf8").split("\n")) {
          const xs = [];
          const m = /\bm (-?[\d.]+) (-?[\d.]+)/.exec(line);
          if (m) xs.push(Number(m[1]));
          for (const l of line.matchAll(/\bl (-?[\d.]+) (-?[\d.]+)/g)) xs.push(Number(l[1]));
          if (xs.length < 2) continue;
          const w = Math.round(Math.max(...xs) - Math.min(...xs));
          if (w < 150 || w > 500) continue;
          counts.set(w, (counts.get(w) || 0) + 1);
        }
        const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
        const got = ranked.length ? ranked[0][0] : null;
        if (got !== width) {
          problems.push(`the ${panel} box is ${got} wide at tier ${report.tier}, not ${width}`);
        }
      }
    }
  }
  // A proof that asks for a tier must have drawn that tier: a window size the
  // app ignored would otherwise pass as evidence of a layout it never drew.
  if (process.env.MIVO_BAR_PROOF_TIER && report.tier !== process.env.MIVO_BAR_PROOF_TIER) {
    problems.push(`this run drew tier ${report.tier}, not ${process.env.MIVO_BAR_PROOF_TIER}: the window size did not pick the tier`);
  }
  const wantedPanels = (process.env.MIVO_BAR_PROOF_PANELS || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (wantedPanels.includes("upnext") && !report.upnext_title) {
    problems.push("the up-next card drew with no copy: the app message never reached the bar");
  }
  // Every panel the proof asked for has its own frame: a panel that stops
  // drawing fails here instead of passing on the bar shot alone.
  for (const name of wantedPanels) {
    const p = shot.replace(/\.png$/, `-${name}.png`);
    if (!existsSync(p)) problems.push(`no panel frame at ${p}`);
    else if (statSync(p).size <= 1000) problems.push(`the ${name} panel frame is empty (${p})`);
  }
  if (!existsSync(shot)) problems.push(`no screenshot at ${shot}`);
  if (process.env.MIVO_BAR_PROOF_ERROR) {
    const frames = ["-error.png"];
    if (process.env.MIVO_BAR_PROOF_ARABIC) frames.push("-error-ar.png");
    for (const suffix of frames) {
      const p = shot.replace(/\.png$/, suffix);
      if (!existsSync(p)) problems.push(`no error card frame at ${p}`);
      else if (statSync(p).size <= 1000) problems.push(`the error card frame is empty (${p})`);
    }
  }
  if (process.env.MIVO_BAR_PROOF_ARABIC) {
    for (const suffix of ["-arabic.png", "-buffering-ar.png"]) {
      const p = shot.replace(/\.png$/, suffix);
      if (!existsSync(p)) problems.push(`no Arabic proof frame at ${p}`);
      else if (statSync(p).size <= 1000) problems.push(`the Arabic frame is empty (${p})`);
    }
  }
  if (process.env.MIVO_BAR_PROOF_HOVER) {
    const dir = process.env.MIVO_BAR_PROOF_HOVER;
    const card = shot.replace(/\.png$/, `-hover-${dir}.png`);
    if (!existsSync(card)) problems.push(`no hover card shot at ${card}`);
    else if (statSync(card).size <= 1000) problems.push(`the hover card shot is empty (${statSync(card).size} bytes)`);
  }
  if (process.env.MIVO_BAR_PROOF_CAPTION) {
    // Four frames, and the override the bar actually applied for each: the two
    // with no number must be empty, or the pair with a number proves nothing.
    const want = {
      "-caption.png": /^MarginR=\d+$/,
      "-caption-none.png": /^$/,
      "-caption-ar.png": /^MarginL=\d+,Alignment=3$/,
      "-caption-ar-none.png": /^$/,
    };
    const note = `${shot}.caption`;
    const applied = existsSync(note)
      ? Object.fromEntries(readFileSync(note, "utf8").trim().split("\n").map((l) => {
        const i = l.indexOf("=");
        return [l.slice(0, i), l.slice(i + 1)];
      }))
      : {};
    for (const [suffix, pattern] of Object.entries(want)) {
      const p = shot.replace(/\.png$/, suffix);
      if (!existsSync(p)) problems.push(`no caption frame at ${p}`);
      else if (statSync(p).size <= 1000) problems.push(`the caption frame is empty (${p})`);
      const got = applied[suffix];
      if (got === undefined) problems.push(`the bar recorded no inset for ${suffix}`);
      else if (!pattern.test(got)) problems.push(`${suffix} applied "${got}", expected ${pattern}`);
    }
  }
  if (process.env.MIVO_BAR_PROOF_SUBFILE) {
    // The bar's Load from file row, the app's half: the proof sent the same
    // message the app sends, so the list must have grown by exactly one track
    // and there must be a frame of it. A handler that stopped adding the
    // track fails here.
    const frame = shot.replace(/\.png$/, "-subfile.png");
    if (!existsSync(frame)) problems.push(`no load-from-file frame at ${frame}`);
    else if (statSync(frame).size <= 1000) problems.push(`the load-from-file frame is empty (${frame})`);
    const note = `${shot}.subfile`;
    if (!existsSync(note)) {
      problems.push("the bar recorded no track count for the load-from-file pass");
    } else {
      const counts = JSON.parse(readFileSync(note, "utf8"));
      if (!(counts.after === counts.before + 1)) {
        problems.push(`load from file left ${counts.before}->${counts.after} subtitle tracks, not +1`);
      }
    }
  }
  if (process.env.MIVO_BAR_PROOF_BUFFERING) {
    const pill = shot.replace(/\.png$/, "-buffering.png");
    if (!existsSync(pill)) problems.push(`no buffering pill shot at ${pill}`);
    else if (statSync(pill).size <= 1000) problems.push(`the buffering pill shot is empty (${statSync(pill).size} bytes)`);
  }
  if (problems.length) {
    // The workflow only keeps this process's stdout, so a failure printed to
    // stderr alone is a red run with no reason in the log.
    const line = `[bar-proof] FAIL: ${problems.join("; ")}`;
    console.log(line);
    console.error(line);
    process.exit(1);
  }
  log(`PASS: bar drew ${report.overlay_bytes} bytes over a ${report.video_height}p picture at ${report.time_pos}s`);
  // The CDP socket keeps the event loop alive, and the PowerShell step reads
  // this process's stdout to completion: without this the step hangs after a
  // pass and the job dies on its 20 minute timeout.
  process.exit(0);
}

main().catch((e) => {
  console.error(`[bar-proof] FAIL: ${e.message}`);
  process.exit(1);
});
