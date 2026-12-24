// Full-window screenshots of the built desktop app, driven over the
// Chrome DevTools Protocol instead of UIAutomation.
//
// Why: WebView2 exposes no UIAutomation Invoke patterns, so the old
// script could not click anything inside the page and two of its four
// shots were duplicates. Here the app is launched with a remote
// debugging port, the page is driven by DOM selector, each width is
// forced with Emulation.setDeviceMetricsOverride, and the capture is
// the app's own viewport rather than the runner's desktop.
//
// Nothing is drawn or faked: every stage logs what it did, and a stage
// that cannot find its target logs FAIL and moves on.

import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, readdirSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const OUT = 'ci-shots';
const PORT = 9222;
const WIDTHS = [
  [1024, 720],
  [1280, 720],
  [1366, 768],
  [1600, 900],
];

mkdirSync(OUT, { recursive: true });
const lines = [];
function log(msg) {
  const line = `${new Date().toISOString()} ${msg}`;
  console.log(line);
  lines.push(line);
  writeFileSync(`${OUT}/ci-shots.log`, lines.join('\n'));
}

const exe = readdirSync('src-tauri/target/release').find(
  (f) => f.toLowerCase().endsWith('.exe') && !/setup|install/i.test(f)
);
if (!exe) {
  log('FAIL no built exe in src-tauri/target/release');
  process.exit(1);
}
const exePath = `src-tauri/target/release/${exe}`;

process.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = `--remote-debugging-port=${PORT}`;
log(`launch ${exePath}`);
const app = spawn(exePath, [], { env: process.env, stdio: 'ignore' });

let target = null;
for (let i = 0; i < 90; i++) {
  try {
    const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
    const list = await res.json();
    target = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
    if (target) break;
  } catch {
    /* not up yet */
  }
  await sleep(1000);
}
if (!target) {
  log(`FAIL no CDP page on port ${PORT} after 90s`);
  try { app.kill(); } catch {}
  process.exit(1);
}
log(`cdp target ${target.url}`);

const ws = new WebSocket(target.webSocketDebuggerUrl);
let seq = 0;
const pending = new Map();
ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg);
    pending.delete(msg.id);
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
  const r = await send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (r.error) return `FAIL ${r.error.message}`;
  return r.result?.result?.value;
}

async function shot(name, width, height) {
  await send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await sleep(1500);
  const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  const data = r.result?.data;
  if (!data) {
    log(`FAIL shot ${name} (${width}x${height})`);
    return false;
  }
  writeFileSync(`${OUT}/${name}.png`, Buffer.from(data, 'base64'));
  log(`shot ${name} ${width}x${height}`);
  return true;
}

const clickByText = (re, tag = 'button,[role="button"],a') =>
  js(`(() => {
    const rx = ${re};
    const el = [...document.querySelectorAll(${JSON.stringify(tag)})]
      .find((n) => rx.test((n.getAttribute('aria-label') || '') + ' ' + (n.textContent || '')));
    if (!el) return 'not found';
    el.click();
    return 'clicked ' + ((el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 40));
  })()`);

await send('Page.enable');
await send('Runtime.enable');

// Let the window paint and the catalog settle.
await sleep(6000);

log(`welcome guest: ${await clickByText('/guest/i')}`);
await sleep(2500);

for (const [w, h] of WIDTHS) {
  await shot(`home-${w}x${h}`, w, h);
}

// Open the first title card, then the player.
await send('Emulation.setDeviceMetricsOverride', {
  width: 1280,
  height: 720,
  deviceScaleFactor: 1,
  mobile: false,
});
await sleep(1200);
log(
  `open card: ${await js(`(() => {
    const cards = [...document.querySelectorAll('#view [class*="card"], #view article, #view button')]
      .filter((n) => n.getBoundingClientRect().height > 80 && n.getBoundingClientRect().width > 60);
    if (!cards.length) return 'no cards';
    cards[0].click();
    return 'clicked card';
  })()`)}`
);
await sleep(4000);
await shot('detail-1280x720', 1280, 720);

log(`play: ${await clickByText('/^\\s*(play|watch now)\\s*$/i')}`);
await sleep(14000);
await shot('player-1280x720', 1280, 720);
log(`player body: ${await js(`(document.querySelector('#player') || document.body).innerText.replace(/\\s+/g, ' ').slice(0, 300)`)}`);

log(`alive=${!app.killed}`);
try { app.kill(); } catch {}
ws.close();
process.exit(0);
