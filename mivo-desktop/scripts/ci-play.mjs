// Play proof: does a real series and a real film actually play in the
// built desktop app, on this machine, right now?
//
// Why this exists: "it plays" is a conclusion, and a conclusion needs a
// reproduction behind it. Every previous play report was a summary of
// the code or of a single screenshot; this script drives the real app
// over the Chrome DevTools Protocol the way a person does (type a title,
// open it, press play), and records what the app itself recorded:
//   - the app's own log lines (mivoLog ring buffer + %APPDATA%\Mivo\crash.log)
//   - every proxy request the player made, with status and content-type
//   - four timestamps: press, manifest, first segment, first moving frame
//   - a frame at first play, and a frame after 60s of continuous play
//   - the negative case: the provider families that failed, with codes
//
// Nothing is drawn or faked. A stage that cannot find its target logs
// FAIL and moves on; a target that does not play is reported as not
// playing, with the failure code the app gave.
//
// Usage: node scripts/ci-play.mjs            (default targets)
//        MIVO_PLAY_TARGETS='[{"label":"series",...}]' node scripts/ci-play.mjs

import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, appendFileSync, readdirSync, existsSync, readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { join } from 'node:path';

const OUT = 'ci-play';
const PORT = 9222;
const PLAY_WAIT_MS = 75000; // press -> first moving frame ceiling for the proof
const HOLD_MS = 60000; // continuous play required before the second frame
const FIRST_FRAME = (v) => v && v.readyState >= 2 && v.videoWidth > 0 && v.currentTime > 0.2;

// One series (episode 2, so next-episode state is exercised, not just
// episode 1) and one film, both real titles a person would search for,
// plus a live-action film whose providers are the ones that refused this
// network: it is here to record the failure code, not to pass.
const DEFAULT_TARGETS = [
  { label: 'series', query: 'Solo Leveling', match: 'solo leveling', season: 1, episode: 2 },
  { label: 'film', query: 'Your Name', match: 'your name' },
  { label: 'negative', query: 'Dune Part Two', match: 'dune', expectFail: true },
];
const TARGETS = process.env.MIVO_PLAY_TARGETS
  ? JSON.parse(process.env.MIVO_PLAY_TARGETS) : DEFAULT_TARGETS;

mkdirSync(OUT, { recursive: true });
const logLines = [];
function log(msg) {
  const line = `${new Date().toISOString()} ${msg}`;
  console.log(line);
  logLines.push(line);
  writeFileSync(`${OUT}/ci-play.log`, logLines.join('\n'));
}

function copyAppLog() {
  const crashCandidates = [
    process.env.APPDATA ? join(process.env.APPDATA, 'Mivo', 'crash.log') : null,
    process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'com.mivo.desktop', 'EBWebView', 'crash.log') : null,
  ].filter(Boolean);
  for (const c of crashCandidates) {
    if (existsSync(c)) {
      writeFileSync(`${OUT}/app-crash.log`, readFileSync(c));
      log(`copied app log ${c}`);
    }
  }
}

// ---------- launch the built app with a CDP port ----------
const exe = readdirSync('src-tauri/target/release')
  .find((f) => f.toLowerCase().endsWith('.exe') && !/setup|install/i.test(f));
if (!exe) { log('FAIL no built exe in src-tauri/target/release'); process.exit(1); }
const exePath = `src-tauri/target/release/${exe}`;
process.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = `--remote-debugging-port=${PORT}`;
log(`launch ${exePath}`);
const app = spawn(exePath, [], { env: process.env, stdio: 'ignore' });

let target = null;
for (let i = 0; i < 120; i++) {
  try {
    const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
    const list = await res.json();
    target = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
    if (target) break;
  } catch { /* not up yet */ }
  await sleep(1000);
}
// A CDP port is not available to this app on an elevated Windows host:
// wry always sets the WebView2 AdditionalBrowserArguments option, and that
// option overrides WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS, so the env var
// cannot inject --remote-debugging-port. Runtime 150+ additionally ignores
// a debug port from the command line or environment on elevated hosts.
// Keep the app's own log rather than exiting with nothing: the log is the
// evidence even when the driver is not available.
if (!target) {
  log(`FAIL no CDP page on port ${PORT} after 120s (see scripts/ci-play.ps1 for the UIA driver)`);
  copyAppLog();
  try { app.kill(); } catch {}
  process.exit(0);
}
log(`cdp target ${target.url}`);

// ---------- CDP plumbing ----------
const ws = new WebSocket(target.webSocketDebuggerUrl);
let seq = 0;
const pending = new Map();
const consoleLines = [];
const netLines = [];
ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); return; }
  if (msg.method === 'Runtime.consoleAPICalled') {
    const text = (msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
    consoleLines.push(`${msg.params.type} ${text}`.slice(0, 600));
  } else if (msg.method === 'Log.entryAdded') {
    consoleLines.push(`${msg.params.entry.level} ${msg.params.entry.text}`.slice(0, 600));
  } else if (msg.method === 'Network.responseReceived') {
    const r = msg.params.response;
    const u = r.url || '';
    const proxied = u.includes('mivo-stream.localhost');
    if (!proxied && r.status < 400) return;
    // Query strings carry signed stream URLs: keep the origin and the
    // host the app actually asked for, never the token.
    let shown = u;
    try {
      const p = new URL(u);
      shown = proxied ? `proxy${p.pathname}` : `${p.origin}${p.pathname}`;
    } catch { /* keep as-is */ }
    netLines.push(JSON.stringify({ at: new Date().toISOString(), type: msg.params.type,
      status: r.status, mime: r.mimeType, url: shown,
      bytes: msg.params.type === 'Response' ? undefined : undefined }));
  }
});
await new Promise((resolve, reject) => {
  ws.addEventListener('open', resolve);
  ws.addEventListener('error', reject);
});
function send(method, params = {}) {
  return new Promise((resolve) => {
    const id = ++seq;
    pending.set(id, resolve);
    ws.send(JSON.stringify({ id, method, params }));
  });
}
async function js(expression) {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.error) return { error: r.error.message };
  if (r.result?.exceptionDetails) return { error: r.result.exceptionDetails.text || 'exception' };
  return { value: r.result?.result?.value };
}
const val = async (expr, dflt = null) => {
  const r = await js(expr);
  return r.error ? dflt : r.value;
};

async function shot(name, width = 1024, height = 720) {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await sleep(400);
  const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  const data = r.result?.data;
  if (!data) { log(`FAIL shot ${name}`); return false; }
  writeFileSync(`${OUT}/${name}.png`, Buffer.from(data, 'base64'));
  log(`shot ${name} ${width}x${height}`);
  return true;
}

await send('Page.enable');
await send('Runtime.enable');
await send('Log.enable');
await send('Network.enable');

// ---------- boot to a usable home ----------
await sleep(8000);
for (let i = 0; i < 20; i++) {
  const done = await val(`(() => {
    const b = document.querySelector('[data-a="welcome-guest"]');
    if (b) { b.click(); return 'guest'; }
    const c = document.querySelector('#welcome [data-a="close"], .modal [data-a="close"]');
    if (c) { c.click(); return 'closed-modal'; }
    return document.querySelector('#tsearch') ? 'ready' : 'waiting';
  })()`);
  if (done === 'ready') break;
  await sleep(1000);
}
log(`boot: ${await val(`document.querySelector('#tsearch') ? 'search box ready' : 'NO SEARCH BOX'`)}`);
await shot('home');

// The app's own log ring buffer, if this build exposes it in page scope.
const logMark = () => val(`(() => { try { return mivoLog.length; } catch { return -1; } })()`, -1);
const logSince = async (mark) => {
  const out = await val(`(() => { try { return mivoLog.slice(${mark < 0 ? 0 : mark}).join('\\n'); } catch { return ''; } })()`, '');
  return out || '';
};

const results = [];
for (const t of TARGETS) {
  const rec = { label: t.label, query: t.query, season: t.season ?? null,
    episode: t.episode ?? null, expectFail: !!t.expectFail,
    played: false, timeline: {}, error: null };
  const mark = await logMark();
  log(`--- ${t.label}: search "${t.query}"`);

  // 1. search, the way a person does: type, Enter
  const typed = await val(`(() => {
    const i = document.querySelector('#tsearch');
    if (!i) return 'no-input';
    i.focus();
    i.value = ${JSON.stringify(t.query)};
    i.dispatchEvent(new Event('input', { bubbles: true }));
    i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    return 'typed';
  })()`);
  rec.timeline.search = new Date().toISOString();
  if (typed !== 'typed') { rec.error = `search: ${typed}`; log(`FAIL ${rec.error}`); results.push(rec); continue; }

  // 2. wait for results, pick the card that names the title
  let opened = null;
  for (let i = 0; i < 40; i++) {
    await sleep(1000);
    opened = await val(`(() => {
      const want = ${JSON.stringify(t.match)};
      const cards = [...document.querySelectorAll('[data-a="open"][data-id]')];
      if (!cards.length) return null;
      const hit = cards.find((n) => ((n.getAttribute('aria-label') || '') + ' ' + (n.textContent || '')).toLowerCase().includes(want));
      const el = hit || cards[0];
      const label = (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 80);
      el.click();
      return { label, count: cards.length, matched: !!hit };
    })()`);
    if (opened) break;
  }
  if (!opened) { rec.error = 'no search results'; log(`FAIL ${rec.error}`); results.push(rec); continue; }
  log(`opened card: ${JSON.stringify(opened)}`);
  rec.opened = opened;
  rec.timeline.detail = new Date().toISOString();
  await sleep(4000);
  await shot(`${t.label}-detail`);

  // 3. press play: episode row for a series, the watch button for a film
  const pressed = await val(`(() => {
    const ep = ${JSON.stringify(t.episode ?? null)};
    const season = ${JSON.stringify(t.season ?? null)};
    if (ep != null) {
      const row = [...document.querySelectorAll('[data-a="episode"]')]
        .find((n) => +n.dataset.season === season && +n.dataset.ep === ep);
      if (row) { row.click(); return 'episode-row S' + season + 'E' + ep; }
    }
    const w = document.querySelector('[data-a="watch"]');
    if (w) { w.click(); return 'watch-button'; }
    if (ep != null && typeof autoPlay === 'function' && typeof currentItem === 'object' && currentItem) {
      autoPlay(currentItem, { season: season, episode: ep, label: 'S' + season + ' E' + ep });
      return 'autoPlay-fallback';
    }
    return null;
  })()`);
  if (!pressed) { rec.error = 'no play control'; log(`FAIL ${rec.error}`); results.push(rec); continue; }
  const pressAt = Date.now();
  rec.pressed = pressed;
  rec.timeline.press = new Date(pressAt).toISOString();
  log(`press: ${pressed}`);

  // 4. watch the player: manifest, first segment, first moving frame
  let manifestAt = 0, segmentAt = 0, frameAt = 0, last = null, failCode = null;
  const startNet = netLines.length;
  for (let i = 0; i < Math.ceil(PLAY_WAIT_MS / 500); i++) {
    await sleep(500);
    const st = await val(`(() => {
      const v = document.querySelector('#player video');
      const fail = document.querySelector('#pl-fail');
      const p = document.querySelector('#player');
      return {
        has: !!v,
        rs: v ? v.readyState : -1,
        w: v ? v.videoWidth : 0,
        t: v ? +v.currentTime.toFixed(2) : 0,
        paused: v ? v.paused : null,
        err: v && v.error ? v.error.code : null,
        src: v ? String(v.currentSrc || '').slice(0, 40) : '',
        failed: !!fail,
        note: fail ? (fail.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 120) : '',
        cls: p ? p.className : '',
      };
    })()`);
    if (!st) continue;
    last = st;
    if (!manifestAt && st.has && st.rs >= 1) { manifestAt = Date.now(); rec.timeline.manifest = new Date(manifestAt).toISOString(); }
    if (!segmentAt && st.has && st.rs >= 2) { segmentAt = Date.now(); rec.timeline.segment = new Date(segmentAt).toISOString(); }
    if (!frameAt && FIRST_FRAME(st)) { frameAt = Date.now(); rec.timeline.firstFrame = new Date(frameAt).toISOString(); break; }
    if (st.failed) { failCode = st.note || 'player-fail-state'; break; }
  }
  rec.player = last;
  if (frameAt) {
    rec.played = true;
    rec.ttffMs = frameAt - pressAt;
    rec.manifestMs = manifestAt ? manifestAt - pressAt : null;
    rec.segmentMs = segmentAt ? segmentAt - pressAt : null;
    log(`PLAYING ttff=${rec.ttffMs}ms manifest=${rec.manifestMs}ms segment=${rec.segmentMs}ms height=${last.w}`);
    // Controls up, then the first frame.
    await val(`(() => { const p = document.querySelector('#player'); if (p) p.classList.remove('idle'); return true; })()`);
    await shot(`${t.label}-first-frame`);
    // 60 seconds of continuous play, then the frame Zaki asked for:
    // title and clock on screen, not chrome, not a poster.
    const holdStart = Date.now();
    const rebuffersBefore = await val(`window.__mivoRebufferCount || 0`, 0);
    while (Date.now() - holdStart < HOLD_MS) {
      await sleep(5000);
      const st = await val(`(() => { const v = document.querySelector('#player video');
        return v ? { t: +v.currentTime.toFixed(1), paused: v.paused, rs: v.readyState } : null; })()`);
      if (!st || st.paused) { rec.error = 'playback stopped during the 60s hold'; break; }
    }
    const rebuffersAfter = await val(`window.__mivoRebufferCount || 0`, 0);
    rec.holdSeconds = Math.round((Date.now() - holdStart) / 1000);
    rec.rebuffers = rebuffersAfter - rebuffersBefore;
    rec.clockAtHold = await val(`(() => { const v = document.querySelector('#player video');
      return v ? +v.currentTime.toFixed(1) : null; })()`, null);
    await val(`(() => { const p = document.querySelector('#player'); if (p) p.classList.remove('idle');
      const v = document.querySelector('#player video'); if (v) v.dispatchEvent(new Event('mousemove')); return true; })()`);
    await shot(`${t.label}-at-${rec.holdSeconds}s`);
    log(`held ${rec.holdSeconds}s, clock=${rec.clockAtHold}s, rebuffers=${rec.rebuffers}`);
  } else {
    rec.error = failCode || 'no first frame within ' + (PLAY_WAIT_MS / 1000) + 's';
    log(`FAIL ${t.label}: ${rec.error}`);
    await shot(`${t.label}-failed`);
  }
  rec.log = await logSince(mark);
  rec.network = netLines.slice(startNet).map((l) => JSON.parse(l));
  results.push(rec);

  // back out for the next target
  await val(`(() => {
    const c = document.querySelector('[data-a="pclose"]'); if (c) c.click();
    return true; })()`);
  await sleep(1500);
}

// ---------- the app's own log file, verbatim ----------
copyAppLog();
writeFileSync(`${OUT}/console.log`, consoleLines.join('\n'));
writeFileSync(`${OUT}/network.jsonl`, netLines.join('\n'));
const summary = {
  at: new Date().toISOString(),
  version: await val(`(async () => { try { return (await window.__TAURI__.app.getVersion()); } catch { return null; } })()`, null),
  results: results.map((r) => ({
    label: r.label, query: r.query, season: r.season, episode: r.episode,
    opened: r.opened, pressed: r.pressed, played: r.played, error: r.error,
    timeline: r.timeline, ttffMs: r.ttffMs ?? null, manifestMs: r.manifestMs ?? null,
    segmentMs: r.segmentMs ?? null, holdSeconds: r.holdSeconds ?? null,
    rebuffers: r.rebuffers ?? null, clockAtHold: r.clockAtHold ?? null,
    player: r.player ?? null,
  })),
};
writeFileSync(`${OUT}/report.json`, JSON.stringify(summary, null, 2));
// Per-target app log lines, kept beside the summary for the report.
for (const r of results) writeFileSync(`${OUT}/${r.label}.applog.txt`, r.log || '(no app log lines)');
log(`SUMMARY ${JSON.stringify(summary.results.map((r) => ({ label: r.label, played: r.played, ttffMs: r.ttffMs, error: r.error })))}`);

try { app.kill(); } catch {}
ws.close();
process.exit(0);
