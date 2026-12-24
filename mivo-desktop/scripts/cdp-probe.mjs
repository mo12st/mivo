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
import fixtureGuard from "./probe-fixture-guard.cjs";
import { pickSessionTtff, RING_KEY } from "./ttff-ring.mjs";

const port = Number(process.argv[2] || 9222);
const outDir = process.argv[3] || "ci-shots";
mkdirSync(outDir, { recursive: true });

const log = (m) => {
  console.log(`[cdp] ${m}`);
  if (/video state|ttff ring|PLAY GATE|frame already|no sources|opening a title|player opened|AUDIO|DOWNLOAD|SETTINGS|CDP DID/.test(m))
    console.log(`::warning title=cdp-play::${String(m).replace(/%/g, "%25").slice(0, 400)}`);
};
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
  // The websocket opens while the webview is still on about:blank, so
  // the first read of location can be the blank one. Poll until the app
  // page is really there instead of judging on the first answer.
  const navUntil = Date.now() + 10000;
  let where = null;
  while (Date.now() < navUntil) {
    where = await send("Runtime.evaluate", {
      expression: "location.href", returnByValue: true });
    if (String(where.result?.value || "").includes(APP_URL)) break;
    await sleep(300);
  }
  log(`location ${JSON.stringify(where?.result?.value)}`);
  if (!String(where?.result?.value || "").includes(APP_URL))
    throw new Error(`attached page never navigated to the app: ${where?.result?.value}`);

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
  if (process.argv.includes("--hunt-timing")) {
    try { await huntTiming(send, outDir); }
    finally { ws.close(); }
    return;
  }
  if (process.argv.includes("--settings")) {
    try { await settingsGate(send, outDir); }
    finally { ws.close(); }
    return;
  }
  ws.close();
  log("CDP REACHED THE APP");
}

main().catch((e) => {
  log(`CDP DID NOT REACH THE APP: ${e.message}`);
  // The annotation is the one failure line readable without artifact
  // access; name the actual gate failure, not just exit code 1.
  console.log(`::error title=cdp-probe::${String(e.message).replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A")}`);
  try {
    writeFileSync(`${outDir}/cdp-probe.json`,
      JSON.stringify({ reached: false, error: e.message, at: new Date().toISOString() }, null, 2));
  } catch { /* best effort */ }
  process.exit(1);
});

// ---- hunt timing (datacenter harness) --------------------------------
// Runs only with --hunt-timing. It presses Play on a real title with no
// fixture configured, so the app hunts the real providers from this runner,
// and prints the app's own hunt-timeline line (src/hunt-timeline.js).
//
// Two facts the harness prints with every number, so no reader has to know
// them beforehand:
//  - this is a datacenter measurement, and the runner's egress IP is on the
//    line, because that IP changes between runs;
//  - it cannot measure the movie path: vidrift, the family the film path
//    leans on, refuses the runner with a 403 and a 9-byte body.
async function huntTiming(send, outDir) {
  const evalJs = async (expression) => {
    const r = await send("Runtime.evaluate",
      { expression, returnByValue: true, awaitPromise: true });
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
      return {x: r.left + r.width/2, y: r.top + r.height/2};
    })()`);
    if (!box) return null;
    for (const type of ["mousePressed", "mouseReleased"])
      await send("Input.dispatchMouseEvent",
        { type, x: box.x, y: box.y, button: "left", clickCount: 1 });
    return box;
  };
  const id = String(process.env.MIVO_HUNT_ID || "tt1160419").trim();
  const ip = String(process.env.MIVO_RUNNER_IP || "unknown").trim();
  const label = (msg) => log(`[hunt-timing] ${msg}`);
  label(`datacenter=yes runner_ip=${ip} title=${id}`);
  label("not his line: a datacenter runner, and the movie path cannot be measured here "
    + "(vidrift, the family films lean on, answers this runner with 403 and a 9-byte body)");

  // No streamUrl: a configured stream would short-circuit the hunt and the
  // number would be a fixture number wearing a datacenter label.
  await evalJs(`(() => {
    const s = JSON.parse(localStorage.getItem('mivo-settings')||'{}');
    s.onboarded = true;
    delete s.streamUrl;
    localStorage.setItem('mivo-settings', JSON.stringify(s));
    return true;
  })()`);
  await send("Page.reload", { ignoreCache: false });
  await sleep(6000);
  const guest = '[data-a="welcome-guest"]';
  if (await evalJs(`!!document.querySelector('${guest}')`)) {
    await click(guest);
    await sleep(1500);
  }

  // The bundled home snapshot carries real ids, so this works with no
  // catalog call: [data-a="watch"][data-id="tt..."] is the card's own button.
  const sel = `[data-a="watch"][data-id="${id}"]`;
  let haveCard = await evalJs(`!!document.querySelector(${JSON.stringify(sel)})`);
  if (!haveCard) {
    // The card may not be on the first rail; search the whole page.
    haveCard = await evalJs(`[...document.querySelectorAll('[data-a="watch"]')]
      .some((e) => e.dataset.id === ${JSON.stringify(id)})`);
  }
  if (!haveCard) {
    label(`no card for ${id} on the home page: the harness has nothing to press`);
    process.exit(2);
  }
  // el.click(), not a synthetic mouse event at coordinates: the card's
  // Watch button sits under a poster whose hover actions cover it, and a
  // coordinate click lands on the poster and opens details instead (the
  // play gate hit exactly that). A real click on the element runs the same
  // handler and cannot miss.
  // Three ways to press Play, tried in order, each logged, because the card's
  // Watch button lives in a hover panel that the poster covers until the
  // pointer is over the card:
  //  1. hover the card, then click the button (the way a person does it);
  //  2. click the card itself, which opens details, then press Play there;
  //  3. the hero's own Play button if this title is the hero.
  const hoverCard = async () => evalJs(`(() => {
    const el = document.querySelector(${JSON.stringify(sel)});
    if (!el) return null;
    const card = el.closest('.car') || el.parentElement || el;
    card.scrollIntoView({ block: "center" });
    const r = card.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`);
  const pressWatch = () => clickTopmost(send, evalJs, sel, label);
  let pressed = false;
  const at = await hoverCard();
  if (at) {
    await send("Input.dispatchMouseEvent",
      { type: "mouseMoved", x: at.x, y: at.y, button: "none" });
    await sleep(500);
    try { await pressWatch(); pressed = true; }
    catch (e) { label(`hover then click did not land: ${e.message}`); }
  }
  if (!pressed) {
    // The card body is the details link: open the title, then press the
    // details page's own Play, which is an ordinary button with nothing on
    // top of it. Opening details is not pressing Play - the first version of
    // this counted the open click as a press and then waited 90 seconds on a
    // player that had never been asked to play.
    const openSel = `[data-a="open"][data-id="${id}"]`;
    try {
      await clickTopmost(send, evalJs, openSel, label);
      await sleep(3000);
      await pressWatch();
      pressed = true;
    } catch (e) {
      label(`details route did not land: ${e.message}`);
    }
  }
  label(`pressed Play on ${id}: ${pressed}`);

  // #player exists in the DOM on the home page too, so its presence proves
  // nothing. The frame is a video element whose clock moves, and the
  // timeline lands in the phase ring at that frame; wait for either, with a
  // heartbeat so a stuck run says what it is stuck on.
  const videoState = () => evalJs(`(() => {
    const v = document.querySelector('#p-video');
    return v ? { ready: v.readyState, t: v.currentTime, paused: v.paused,
      w: v.videoWidth, err: v.error ? v.error.code : null } : null;
  })()`);
  const until = Date.now() + 120000;
  let lines = [], frame = null, lastBeat = 0;
  while (Date.now() < until) {
    lines = await evalJs(`(window.__mivoPhaseRing || [])
      .filter((l) => /hunt-timeline|hunt-giveup|hunt-family|hunt-wait|ttff total/.test(l))`);
    if (lines && lines.some((l) => l.includes("hunt-timeline")
      || l.includes("hunt-giveup"))) break;
    frame = await videoState();
    if (frame && frame.ready >= 2 && frame.t > 0.2) {
      await sleep(2000);
      lines = await evalJs(`(window.__mivoPhaseRing || [])
        .filter((l) => /hunt-timeline|hunt-giveup|hunt-family|hunt-wait/.test(l))`);
      if (lines && lines.some((l) => l.includes("hunt-timeline"))) break;
    }
    if (Date.now() - lastBeat > 15000) {
      lastBeat = Date.now();
      label(`waiting: video=${JSON.stringify(frame)} ringLines=${(lines || []).length}`);
    }
    await sleep(2000);
  }
  for (const l of lines || []) label(l.replace(/^\S+\s+/, ""));
  const measured = (lines || []).some((l) => l.includes("hunt-timeline"));
  // A give-up is a measurement too, and it is the one that needs the play
  // lines: the numbers say it did not reach a frame, the ring says why.
  const gaveUp = (lines || []).some((l) => l.includes("hunt-giveup"));
  if (!measured || gaveUp) {
    let sheet = "a give-up line, so the sheet is not the evidence";
    let text = "";
    if (!measured) {
      sheet = await evalJs(`(() => {
        const b = document.querySelector('[data-a="psources"]');
        if (!b) return "no sources control on screen";
        b.click();
        return "opened the sources sheet";
      })()`);
      await sleep(1500);
      text = await evalJs(`(() => {
        const m = document.querySelector('.modal');
        return m ? m.innerText.replace(/\s+/g, " ").slice(0, 600) : "no sheet";
      })()`);
    }
    // The app already records why an attempt died (fail-attrib names the
    // origin, the code, the provider and the host), and the last six ring
    // lines never reach it. Print the play-relevant slice and keep the whole
    // ring as an artifact, so a failure can be named instead of guessed.
    const ring = await evalJs(`(window.__mivoPhaseRing || [])`);
    const relevant = (ring || []).filter((l) =>
      /fail-attrib|cand-reject|cand-accept|probe-|media-guard|hls-|play-|extract-|dub-audio|player-src/.test(String(l)));
    label(measured ? "give-up measured: play lines below"
      : `no hunt-timeline line within 120s (${sheet}): ${text}`);
    label(`video=${JSON.stringify(await videoState())}`);
    // Every relevant line, not the last forty: the line that explains a
    // failure is usually the earliest one, and a cap hides exactly that.
    for (const l of relevant.slice(-200))
      label(`ring: ${String(l).replace(/^\S+\s+/, "")}`);
    try {
      writeFileSync(`${outDir}/hunt-timing-ring.json`,
        JSON.stringify({ title: id, ip, at: new Date().toISOString(),
          ring: ring || [], relevant }, null, 2));
      label(`wrote ${outDir}/hunt-timing-ring.json (${(ring || []).length} ring lines, ${relevant.length} play lines)`);
    } catch (e) { label(`could not write the ring: ${e.message}`); }
    label("this is the honest datacenter result for today: the hunt did not reach a frame here");
    process.exit(measured ? 0 : 2);
  }
  label(`measured runner_ip=${ip} - datacenter numbers, not his line`);
}

// ---- one click rule for every harness --------------------------------
// Click the element that is actually topmost at its own centre. A card's
// Watch button sits inside a poster whose hover actions cover it, so a
// plain centre click lands on the poster and opens details instead of
// playing. The play gate learned that months ago and the workaround stayed
// inside that one function, so the hunt harness repeated the same mistake
// and pressed nothing for 90 seconds. It lives here now, for both.
async function clickTopmost(send, evalJs, selector, log = () => {}) {
  const pick = await evalJs(`(() => {
    const els = [...document.querySelectorAll(${JSON.stringify(selector)})];
    for (let i = 0; i < els.length; i++) {
      const el = els[i];
      el.scrollIntoView({ block: "center" });
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) continue;
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      const hit = document.elementFromPoint(x, y);
      if (hit && (hit === el || el.contains(hit) || hit.contains(el)))
        return { x, y, index: i, count: els.length, tag: el.tagName };
    }
    const el = els[0];
    let at = null;
    if (el) { const r = el.getBoundingClientRect();
      const h = document.elementFromPoint(r.left + r.width/2, r.top + r.height/2);
      at = h ? h.tagName + "." + String(h.className || "").slice(0,60) : null; }
    return { none: true, count: els.length, topmost: at };
  })()`);
  if (pick?.none)
    throw new Error(`no clickable ${selector}: ${pick.count} found, `
      + `topmost at the first one is ${pick.topmost || "nothing"}`);
  for (const type of ["mousePressed", "mouseReleased"])
    await send("Input.dispatchMouseEvent",
      { type, x: pick.x, y: pick.y, button: "left", clickCount: 1 });
  log(`clicked ${selector} index=${pick.index}/${pick.count} at `
    + `${Math.round(pick.x)},${Math.round(pick.y)}`);
  return pick;
}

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

  // Exact facts read from main.js, not guessed:
  //  - settings live in localStorage "mivo-settings"; onboarding is
  //    suppressed when that blob carries onboarded:true (main.js:635,658).
  //  - a card's Watch button is [data-a="watch"] with data-id/data-type
  //    (main.js:2854) and opens the player directly.
  //  - the player's sources button is [data-a="psources"] (main.js:15612).
  //  - the custom-stream row is [data-a="stream-custom"] and plays
  //    settings.streamUrl as a direct file (main.js:19060).
  //  - the play/pause control is #p-play (main.js:15883).
  const mediaUrl = process.env.MIVO_TEST_MEDIA_URL || "";
  if (!mediaUrl) throw new Error("MIVO_TEST_MEDIA_URL is not set: the gate must play local media");
  // The audio cases each need a fresh app: the app resumes the last thing
  // it played, and a resumed previous case is what the panel then
  // describes (seen: the hls-ar case played the mkv from the case before).
  const isAudioCase = !!String(process.env.MIVO_AUDIO_EXPECT || "").trim();
  await evalJs(`(() => {
    const s = JSON.parse(localStorage.getItem('mivo-settings')||'{}');
    s.onboarded = true;
    // These gates prove the HTML5 path on purpose: the audio panel, the
    // first-frame number and the play gate all read hls.js and the <video>
    // element. The native player is the default now, so it is turned off
    // here explicitly instead of being reached and falling back - the
    // native path has its own gates (native-bar-proof, native-default-proof)
    // where libmpv is beside the exe and the bar's own pixels are read.
    s.nativeEngine = false;
    // Explicit choice, with its marker: without nativeMigrated the boot
    // migration turns the native engine back on at reload and these
    // HTML5 gates silently measure mpv (run 51615771358, same defect
    // fixed in native-live-proof.mjs; this harness had it too).
    s.nativeMigrated = true;
    s.streamUrl = ${JSON.stringify(mediaUrl)};
    localStorage.setItem('mivo-settings', JSON.stringify(s));
    ${isAudioCase ? `for (const k of Object.keys(localStorage))
      // Both key families: playback memory lives under mivo.* dot keys
      // (mivo.workingSource.v2, mivo.candidateCache.v7, mivo.seriesPin.v1,
      // mivo.serverMemory.v2), so clearing only mivo-* left the previous
      // case's remembered source alive and the third audio case replayed
      // hls-ar-two instead of its own fixture.
      if (k !== 'mivo-settings' && (k.startsWith('mivo-') || k.startsWith('mivo.')))
        localStorage.removeItem(k);` : ''}
    return true;
  })()`);
  log(`settings written: onboarded=true streamUrl=${mediaUrl}`);
  await send("Page.reload", { ignoreCache: false });
  await sleep(6000);
  // Pre-seeding the blob above should mean the welcome never renders on
  // the second load. If it does, dismiss it by its own selector - never
  // by a text matcher: a bare "skip" matched the "Skip to content"
  // accessibility link and cost two runs.
  const guestSel = '[data-a="welcome-guest"]';
  if (await evalJs(`!!document.querySelector('${guestSel}')`)) {
    log(`dismissing onboarding with ${guestSel}`);
    if (!(await click(guestSel))) throw new Error(`${guestSel} had no box`);
    await sleep(1500);
    if (await evalJs(`!!document.querySelector('${guestSel}')`))
      throw new Error("could not dismiss onboarding: welcome-guest still on screen");
  } else {
    log("no onboarding modal on the second load (settings blob suppressed it)");
  }

  // Click the first candidate that is actually topmost at its own
  // centre. Coordinates hit whatever is on top, and the first
  // [data-a="watch"] sits inside a poster's hover actions, so the old
  // click landed on the poster and opened a details view instead.
  // Delegates to the shared rule: same behaviour, one owner.
  const clickFirstHit = (selector) => clickTopmost(send, evalJs, selector, log);
  const shotAt = async (name) => {
    const s2 = await send("Page.captureScreenshot", { format: "png" });
    if (s2?.data) writeFileSync(`${outDir}/${name}.png`, Buffer.from(s2.data, "base64"));
  };

  const watchSel = '[data-a="watch"]';
  const hasWatch = await evalJs(`!!document.querySelector('${watchSel}')`);
  if (!hasWatch) throw new Error(`no ${watchSel} on the home page: nothing to open`);
  log(`opening a title with ${watchSel}`);
  // Everything the ring holds from before this moment belongs to an
  // earlier session and may not satisfy this gate. main.js stamps each
  // record with `at: Date.now()` when the first frame lands.
  const playStartedAt = Date.now();
  await clickFirstHit(watchSel);
  const playerUntil = Date.now() + 15000;
  let playerOpen = false;
  while (Date.now() < playerUntil) {
    playerOpen = await evalJs("!!document.querySelector('#player')");
    if (playerOpen) break;
    await sleep(500);
  }
  if (!playerOpen) {
    await shotAt("no-player-after-watch");
    throw new Error(`the player never opened after clicking ${watchSel}; screenshot no-player-after-watch.png`);
  }
  log("player opened");
  await sleep(1500);

  // A ready player has no sources control: on 1.8.177 the player reached
  // class "pl show mode-cinematic ready" and the DOM carried pclose,
  // cc, dubsearch and no psources at all. So look for a frame first and
  // only fall back to the sources path when nothing is playing.
  let srcSel = null, customSel = null;
  // In CI a real provider stream is reachable, so the player can already be
  // showing the title's own stream when the gate looks. That stream is not
  // the fixture under test: when the audio panel is the subject, the gate
  // always drives the sources -> custom-stream path so the thing playing is
  // the local file, not whatever a provider handed over.
  const forceCustom = !!String(process.env.MIVO_AUDIO_EXPECT || "").trim();
  const frameNow = async () => evalJs(`(() => {
    const v = document.querySelector('#p-video');
    if (!v) return null;
    return { ready: v.readyState, t: v.currentTime, w: v.videoWidth, paused: v.paused };
  })()`);
  const earlyUntil = Date.now() + 20000;
  let early = null;
  while (Date.now() < earlyUntil) {
    early = await frameNow();
    if (early && early.ready >= 2 && early.t > 0.2) break;
    await sleep(1000);
  }
  if (early && early.ready >= 2 && early.t > 0.2 && !forceCustom) {
    log(`frame already playing before the sources step: ${JSON.stringify(early)}`);
  } else {
  if (early && early.ready >= 2 && early.t > 0.2)
    log(`a provider stream is already playing, switching to the local fixture: ${JSON.stringify(early)}`);
  srcSel = '[data-a="psources"]';
  // The audio cases are short on purpose: the fixture must still be
  // playing when the panel is read, so do not spend 30s hunting for a
  // sources button the cinematic shell does not show.
  const until2 = Date.now() + (forceCustom ? 3000 : 30000);
  let haveSrc = false;
  while (Date.now() < until2) {
    haveSrc = await evalJs(`!!document.querySelector('${srcSel}')`);
    if (haveSrc) break;
    await sleep(1000);
  }
  if (!haveSrc && forceCustom) {
    log("no sources button in this player shell; the configured stream is already playing, using it");
  } else if (!haveSrc) {
    await shotAt("no-sources-control");
    const seen = await evalJs(`(() => {
      const a = [...document.querySelectorAll('[data-a]')].map((e) => e.dataset.a);
      const pl = document.querySelector('#player');
      return { actions: [...new Set(a)].slice(0, 40),
        playerClass: pl ? pl.className : null,
        note: document.querySelector('#find-note')?.textContent || null };
    })()`);
    throw new Error(`no ${srcSel} after opening a title: `
      + `playerClass=${seen?.playerClass} note=${JSON.stringify(seen?.note)} `
      + `actions=[${(seen?.actions || []).join(",")}] (screenshot no-sources-control.png)`);
  }
  log(`opening sources with ${srcSel}`);
  if (haveSrc && !(await click(srcSel))) throw new Error(`${srcSel} had no box`);
  if (!haveSrc) { customSel = null; }
  else {
  await sleep(2000);

  customSel = '[data-a="stream-custom"]';
  const haveCustom = await evalJs(`!!document.querySelector('${customSel}')`);
  if (haveCustom) {
    log(`playing the local file with ${customSel}`);
    if (!(await click(customSel))) throw new Error(`${customSel} had no box`);
    await sleep(1500);
  } else {
    log(`no ${customSel} row; using the stream the player already opened`);
    customSel = null;
  }
  }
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
        paused:v.paused, err:v.error ? v.error.code : null, src:v.currentSrc};
    })()`);
    if (frame?.found && frame.ready >= 2 && frame.t > 0.2) break;
  }
  log(`video state ${JSON.stringify(frame)}`);
  const shot = await send("Page.captureScreenshot", { format: "png" });
  if (shot?.data) writeFileSync(`${outDir}/player-frame.png`, Buffer.from(shot.data, "base64"));

  // The ring is newest-first (main.js unshifts, then keeps 40), so index
  // 0 is this session. Reading the last element read the oldest record
  // still kept, and any earlier successful play satisfied it.
  const ring = await evalJs(`(() => {
    try { return JSON.parse(localStorage.getItem(${JSON.stringify(RING_KEY)})||'[]'); }
    catch (e) { return []; }
  })()`);
  // Identity we can assert today: the media host. main.js stamps
  // providerHost only when a server candidate exists, so a record that
  // carries none is reported absent rather than counted as a match.
  const expectHost = (() => { try { return new URL(mediaUrl).host; } catch { return ""; } })();
  const picked = pickSessionTtff(ring, { sinceMs: playStartedAt, expect: { providerHost: expectHost } });
  const ttff = picked.record;
  log(`ttff ring ${Array.isArray(ring) ? ring.length : 0} records; session started ${playStartedAt};`
    + ` newest at ${ttff ? ttff.at : "-"}; identity ${picked.identity} (${picked.reason})`);

  // ---- audio panel: the instrument he reads ---------------------------
  // With MIVO_AUDIO_EXPECT set, the gate opens the panel the user opens,
  // reads the rows as text, and asserts the Arabic state per fixture.
  // A panel that says the wrong thing is a fail, not a note.
  const expect = String(process.env.MIVO_AUDIO_EXPECT || "").trim().toLowerCase();
  if (expect) {
    // A failover right after the first frame resets the clock and the
    // rendition list (seen: t back to 0, hls levels 0). Read the panel
    // from a player that has been stable for a few seconds.
    const settleUntil = Date.now() + 15000;
    let stable = 0;
    while (Date.now() < settleUntil) {
      const st = await evalJs(`(() => {
        const v = document.querySelector('#p-video');
        const h = window.__mivoHls;
        return { t: v ? v.currentTime : -1, ready: v ? v.readyState : -1,
          levels: h ? (h.levels || []).length : -1,
          tracks: h ? (h.audioTracks || []).length : -1 };
      })()`);
      if (st && st.ready >= 2 && st.t > 0.2 && st.levels > 0) stable += 1; else stable = 0;
      log(`settle ${JSON.stringify(st)} stable=${stable}`);
      if (stable >= 2) break;
      await sleep(1000);
    }
  }
  let audio = null;
  if (expect) {
    audio = await readAudioPanel(send, evalJs, outDir);
    // Before judging the app, prove this case measured the fixture. The
    // gate clicks a real title, so the player can be showing a provider
    // stream; on 23 Dec a run did exactly that, measured a live stream
    // with no renditions, and reported the app as broken (see the probe's
    // own line "no [data-a=stream-custom] row; using the stream the player
    // already opened"). A case that measured the wrong stream is
    // inconclusive, and it must say so instead of blaming the app.
    const verdict = fixtureGuard.fixtureVerdict({
      expectedUrl: mediaUrl,
      hlsUrl: audio.diag && audio.diag.hlsUrl,
      videoSrc: audio.diag && audio.diag.src,
      hlsLevels: audio.diag && audio.diag.hlsLevels,
    });
    log(`AUDIO CASE measured=${verdict.measured || "-"} fixture=${mediaUrl}`
      + ` verdict=${verdict.ok ? "fixture" : "inconclusive"}`);
    if (!verdict.ok) {
      throw new Error("AUDIO CASE INCONCLUSIVE (harness, not the app): "
        + verdict.reason);
    }
    // Arabic is decided on the stream's own language code or its name:
    // "ara" and "ar" are codes, "Arabic" is a name, and a rendition can
    // be named "Fusha" or "Egyptian" with only the code to say it.
    const isArabic = (r) => /^ar/i.test(String(r.lang || ""))
      || /arab|عرب/i.test(String(r.name || ""));
    const ar = audio.rows.filter(isArabic);
    const names = [...new Set(ar.map((r) => r.name).filter(Boolean))];
    const noDub = /No dub found for this title|مفيش دبلجة/i.test(audio.text);
    const noAr = audio.rows.some((r) => /noarabic/i.test(r.noteKey || ""))
      || /No Arabic audio on this stream|مفيش صوت عربي/i.test(audio.text);
    const moved = Number.isFinite(audio.second.t) && Number.isFinite(audio.first.t)
      && audio.second.t > audio.first.t;
    const problems = [];
    if (!audio.opened) problems.push("the audio panel never opened");
    if (expect === "arabic") {
      if (!ar.length) problems.push("no Arabic rendition row in the panel");
      if (ar.some((r) => !r.name)) problems.push("an Arabic row has no name from the stream");
      if (noDub) problems.push('the panel still says "No dub found for this title."');
      if (!moved) problems.push(`the clock did not move while the panel was open (${audio.first.t} -> ${audio.second.t})`);
      if (ar.length && !audio.clickedOn)
        problems.push("clicking the Arabic row did not select it (no .on row after the click)");
    } else if (expect === "two") {
      if (names.length < 2) problems.push(`expected two named Arabic renditions, panel shows ${JSON.stringify(names)}`);
      if (noDub) problems.push('the panel still says "No dub found for this title."');
      if (!moved) problems.push(`the clock did not move while the panel was open (${audio.first.t} -> ${audio.second.t})`);
    } else if (expect === "none") {
      if (ar.length) problems.push(`panel lists Arabic renditions on a stream without Arabic: ${JSON.stringify(names)}`);
      if (!noAr) problems.push('the panel does not say there is no Arabic audio');
    } else {
      problems.push(`unknown MIVO_AUDIO_EXPECT=${expect}`);
    }
    writeFileSync(`${outDir}/audio-panel.json`, JSON.stringify({
      expect, audio, arabicRows: ar, arabicNames: names,
      noDub, noAr, moved, problems, at: new Date().toISOString() }, null, 2));
    log(`AUDIO PANEL (${expect}) text=${JSON.stringify(audio.text)}`);
    log(`AUDIO DIAG ${JSON.stringify(audio.diag)}`);
    log(`AUDIO PANEL arabic=${JSON.stringify(names)} noDub=${noDub} noArabic=${noAr} moved=${moved}`);
    if (problems.length)
      throw new Error(`audio panel wrong on ${expect}: ${problems.join("; ")}`);
    log(`AUDIO PANEL PASSED ${expect}`);
  }

  writeFileSync(`${outDir}/play-gate.json`, JSON.stringify({
    frame, ttff, mediaUrl, playing: frame?.src || null, ttffCheck: {
      ok: picked.ok, identity: picked.identity, reason: picked.reason,
      sinceMs: playStartedAt, ringLength: Array.isArray(ring) ? ring.length : 0,
      newestAt: ttff ? ttff.at : null,
    }, audio: audio ? {
      expect: audio.expect, text: audio.text, rows: audio.rows,
      clickedOn: audio.clickedOn } : null,
    selectors: { watch: watchSel, sources: srcSel, custom: customSel },
    at: new Date().toISOString() }, null, 2));
  if (!(frame?.found && frame.ready >= 2 && frame.t > 0.2))
    throw new Error(`no moving frame: ${JSON.stringify(frame)}`);
  if (!picked.ok)
    throw new Error(`ttff: ${picked.reason}`);
  log(`PLAY GATE PASSED ttff=${ttff.total}ms identity=${picked.identity}`
    + ` gaps=${JSON.stringify(ttff.gaps || {})}`);
}

// ---- the audio panel, read as text -----------------------------------
// He reads the panel, not a log, so the gate reads exactly what the
// panel shows: every row's visible text, the notes, and whether the
// clock kept moving while it was open.
async function readAudioPanel(send, evalJs, outDir) {
  const snapshot = () => evalJs(`(() => {
    const box = document.querySelector('#p-audioopts');
    const panel = document.querySelector('#p-aspanel');
    const clean = (s) => String(s || '').replace(/\\s+/g, ' ').trim();
    const rows = [...(box ? box.querySelectorAll('button.asopt') : [])].map((b) => ({
      text: clean(b.innerText),
      name: b.dataset.aname || clean(b.querySelector('span')?.innerText),
      lang: String(b.dataset.alang || '').toLowerCase(),
      kind: b.dataset.atrack !== undefined ? 'track' : (b.dataset.dub || 'other'),
      on: b.classList.contains('on'),
    }));
    const notes = [...(box ? box.querySelectorAll('.src-note') : [])].map((n) => ({
      text: clean(n.innerText),
      noteKey: n.dataset.noar ? 'noArabic' : (n.classList.contains('dub-ar') ? 'arabicRow' : ''),
    }));
    const v = document.querySelector('#p-video');
    return {
      panelOpen: panel ? !panel.hidden : false,
      rows, notes,
      text: clean(box ? box.innerText : ''),
      t: v ? v.currentTime : null,
    };
  })()`);
  const opened = await evalJs(`(() => {
    const b = document.querySelector('#p-audiosubs');
    if (!b) return false;
    b.click();
    // he reads the audio section, so the gate opens it the same way
    const sec = document.querySelector('#p-audiosec');
    if (sec) sec.open = true;
    return true;
  })()`);
  const paintUntil = Date.now() + 20000;
  let painted = null;
  while (Date.now() < paintUntil) {
    await sleep(1000);
    painted = await evalJs(`(() => {
      const box = document.querySelector('#p-audioopts');
      const v = document.querySelector('#p-video');
      return { rows: box ? box.querySelectorAll('button.asopt').length : -1,
        notes: box ? box.querySelectorAll('.src-note').length : -1,
        t: v ? v.currentTime : -1 };
    })()`);
    if (painted && painted.rows > 0 && painted.t > 0.2) break;
  }
  log(`panel painted ${JSON.stringify(painted)}`);
  const diag = await evalJs(`(() => {
    const box = document.querySelector('#p-audioopts');
    const panel = document.querySelector('#p-aspanel');
    const ring = Array.isArray(window.__mivoPhaseRing) ? window.__mivoPhaseRing : [];
    return {
      src: document.querySelector('#p-video')?.currentSrc || null,
      ringLen: Array.isArray(window.__mivoPhaseRing) ? window.__mivoPhaseRing.length : -1,
      hlsTracks: window.__mivoHls ? (window.__mivoHls.audioTracks || []).map((t) => ({
        name: t.name, lang: t.lang, active: !!t.active })) : null,
      hlsLevels: window.__mivoHls ? (window.__mivoHls.levels || []).length : -1,
      hlsUrl: window.__mivoHls ? String(window.__mivoHls.url || '') : null,
      panelExists: !!panel, panelHidden: panel ? panel.hidden : null,
      secOpen: document.querySelector('#p-audiosec')?.open ?? null,
      boxChildren: box ? box.children.length : -1,
      boxHtml: box ? box.innerHTML.length : -1,
      rowsRaw: box ? [...box.querySelectorAll('button.asopt')].map((b) => ({
        text: b.innerText, lang: b.dataset.alang || '', name: b.dataset.aname || '',
        atrack: b.dataset.atrack ?? null, dub: b.dataset.dub ?? null })) : [],
      phase: ring.filter((l) => /dub-audio|audio-panel|hls-attach|dub-selected|bw-measure src=frag/.test(l)).slice(-12),
    };
  })()`);
  const first = await snapshot();
  // Prove a rendition is really selectable: click the first Arabic row
  // through the app's own handler, then read whether it took.
  const clicked = await evalJs(`(() => {
    const box = document.querySelector('#p-audioopts');
    if (!box) return false;
    const row = [...box.querySelectorAll('button.asopt')].find((b) =>
      /^ar/i.test(b.dataset.alang || '') || /arab|عرب/i.test(b.dataset.aname || ''));
    if (!row) return false;
    row.click();
    return true;
  })()`);
  await sleep(2500);
  const second = await snapshot();
  const clickedOn = clicked && second.rows.some((r) =>
    r.on && (/^ar/i.test(String(r.lang || '')) || /arab|عرب/i.test(String(r.name || ''))));
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  if (shot?.data) writeFileSync(`${outDir}/audio-panel.png`, Buffer.from(shot.data, 'base64'));
  const notes = [...first.notes, ...second.notes];
  return {
    opened, clicked, clickedOn, diag,
    first: { t: first.t, rows: first.rows, notes: first.notes, text: first.text },
    second: { t: second.t, rows: second.rows, notes: second.notes, text: second.text },
    rows: second.rows.length ? second.rows : first.rows,
    notes,
    text: second.text || first.text,
  };
}

// ---- player settings gate ------------------------------------------------
// He asked for the player to have a real settings section. The failure that
// would embarrass the app is a section that looks right and is missing rows,
// or a row that changes nothing, so this opens Settings -> Player on the
// shipped UI, reads the controls out of the DOM, and fails if any of the rows
// it promises is absent. The screenshot is the record; the JSON is the proof.
async function settingsGate(send, outDir) {
  mkdirSync(outDir, { recursive: true });
  const evalJs = async (expression) => {
    const r = await send("Runtime.evaluate", {
      expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text || "eval failed");
    return r.result?.value;
  };
  const click = async (selector) => {
    const box = await evalJs(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return null;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return null;
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    if (!box) return false;
    for (const type of ["mousePressed", "mouseReleased"]) {
      await send("Input.dispatchMouseEvent", {
        type, x: box.x, y: box.y, button: "left", clickCount: 1 });
    }
    return true;
  };

  // A profile that never chose anything: the defaults are the subject, and an
  // earlier gate in this job may have written nativeEngine=false into the
  // same blob. Deleting the marker lets the one-time migration run again,
  // which is also the only way this gate can prove that migration works.
  await evalJs(`(() => {
    const s = JSON.parse(localStorage.getItem('mivo-settings') || '{}');
    s.onboarded = true;
    delete s.nativeEngine;
    delete s.nativeMigrated;
    localStorage.setItem('mivo-settings', JSON.stringify(s));
    return true;
  })()`);
  await send("Page.reload", { ignoreCache: false });
  await sleep(6000);
  if (await evalJs(`!!document.querySelector('[data-a="welcome-guest"]')`)) {
    await click('[data-a="welcome-guest"]');
    await sleep(1500);
  }
  log("opening settings");
  if (!(await click('[data-a="nav"][data-to="settings"]')))
    throw new Error("no settings button on the page");
  await sleep(1500);
  if (!(await click('[data-a="sec"][data-k="player"]')))
    throw new Error("no Player section in the settings navigation");
  await sleep(1200);

  const report = await evalJs(`(() => {
    const panel = document.querySelector('.spn') || document;
    const keys = [...new Set([...panel.querySelectorAll('[data-k]')]
      .map((e) => e.dataset.k))];
    const sec = document.querySelector('.set-sec[data-sec="player"]');
    return {
      section: !!sec,
      heading: sec ? (sec.querySelector('h2')?.textContent || "").trim() : "",
      keys,
      groups: document.querySelectorAll('.spn .grp').length,
      rows: document.querySelectorAll('.spn .sr').length,
      subPreview: !!document.querySelector('#set-subprev'),
      text: (sec ? sec.textContent : "").replace(/\s+/g, " ").slice(0, 3000),
    };
  })()`);

  // Every row he was told the section covers, plus the ones that were already
  // there and must not have been lost in the rebuild.
  // nativeControls is deliberately absent: Muse removed the row and the
  // setting when the bar became the only control surface on the native
  // path (run 8d0fd1cba -> 2c8281867), and a probe that still demands the
  // row would fail this job for a change that was asked for.
  const want = ["nativeEngine", "nativeHwdec", "nativeNormalize",
    "upscaleQuality", "shaderPreset",
    "playbackRate", "autoplayNext", "resumeEnabled", "skipIntro", "fullscreenOnPlay",
    "controlsHideSec", "seekStep", "volumeStep", "doubleClickSeek", "defaultVolume",
    "rememberVolume", "dubLang", "subLang", "size", "bg", "line", "delay"];
  const missing = want.filter((k) => !report.keys.includes(k));

  const shot = await send("Page.captureScreenshot", { format: "png" });
  if (shot?.data) {
    writeFileSync(`${outDir}/player-settings.png`, Buffer.from(shot.data, "base64"));
    log(`player settings screenshot bytes=${Buffer.from(shot.data, "base64").length}`);
  }
  writeFileSync(`${outDir}/player-settings.json`,
    JSON.stringify({ ...report, want, missing, at: new Date().toISOString() }, null, 2));
  log(`player section: heading=${JSON.stringify(report.heading)} rows=${report.rows} `
    + `groups=${report.groups} controls=${report.keys.length}`);

  if (!report.section) throw new Error("the player section did not render");
  if (missing.length) throw new Error(`the player section is missing rows: ${missing.join(", ")}`);
  log(`PLAYER SETTINGS GATE PASSED: ${report.keys.length} controls, ${report.rows} rows`);
}
