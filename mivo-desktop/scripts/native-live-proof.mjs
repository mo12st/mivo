// The HTML5 half of the live proof.
//
// The app is launched by the runner script with --proof=<type>:<id>:<s>:<e>,
// so it starts the play itself through its own hunt. This attaches over CDP
// only to do the one thing a launch argument cannot: turn the native engine
// off before the play starts, by writing the setting and reloading so boot
// reads it again. Then it waits for the video element's clock to move.
//
// No clock, no pass: the same title, the same flow, one engine apart.
import { writeFileSync, mkdirSync } from "node:fs";

const port = Number(process.argv[2] || 9222);
const outDir = process.argv[3] || "proof-out";
const waitSeconds = Number(process.env.MIVO_PROOF_WAIT || 120);
mkdirSync(outDir, { recursive: true });

const log = (m) => console.log(`[proof:html5] ${m}`);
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
  throw new Error(`no devtools page on port ${port}: the app never took MIVO_CDP_PORT`);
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
    }, 45000);
  });
}

async function main() {
  const target = await waitForTarget();
  log(`target ${target.url}`);
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", () => reject(new Error("websocket error")), { once: true });
    setTimeout(() => reject(new Error("websocket open timed out")), 15000);
  });
  const send = client(ws);
  await send("Runtime.enable");
  await send("Page.enable");

  const evalJs = async (expression) => {
    const r = await send("Runtime.evaluate", {
      expression, returnByValue: true, awaitPromise: true });
    if (r?.exceptionDetails) {
      throw new Error(`js: ${r.exceptionDetails.text || "exception"} ${r.exceptionDetails.exception?.description || ""}`);
    }
    return r?.result?.value;
  };

  const until = Date.now() + 20000;
  let where = "";
  while (Date.now() < until) {
    where = String(await evalJs("location.href").catch(() => ""));
    if (where.includes("tauri.localhost")) break;
    await sleep(400);
  }
  if (!where.includes("tauri.localhost")) throw new Error(`not the app page: ${where}`);
  log(`page ${where}`);

  // The engine is the one thing this pass changes. A configured stream is
  // removed so the hunt (and the proxy with it) is the only way to a picture.
  const before = await evalJs(`(() => {
    const s = JSON.parse(localStorage.getItem('mivo-settings') || '{}');
    const was = s.nativeEngine;
    s.onboarded = true;
    delete s.streamUrl;
    s.nativeEngine = false;
    // Without the marker the boot migration (nativeMigrated) turns the
    // native engine straight back on after the reload, and this pass
    // silently measures mpv a second time instead of HTML5.
    s.nativeMigrated = true;
    localStorage.setItem('mivo-settings', JSON.stringify(s));
    return { was };
  })()`);
  log(`nativeEngine was ${before?.was}, set to false`);
  await send("Page.reload", { ignoreCache: false });
  await sleep(4000);

  const videoState = () => evalJs(`(() => {
    const v = document.querySelector('#p-video') || document.querySelector('#player video');
    return v ? { ready: v.readyState, t: v.currentTime, paused: v.paused,
      w: v.videoWidth, err: v.error ? v.error.code : null,
      src: String(v.currentSrc || v.src || "") } : null;
  })()`).catch(() => null);
  const ring = () => evalJs("(window.__mivoPhaseRing || []).map(String)").catch(() => []);

  const until2 = Date.now() + waitSeconds * 1000;
  let ok = false;
  let last = null;
  while (Date.now() < until2) {
    await sleep(1000);
    last = await videoState();
    if (last && last.ready >= 2 && Number(last.t) > 0.2) { ok = true; break; }
  }

  const lines = await ring();
  const shot = await send("Page.captureScreenshot", { format: "png" });
  if (shot?.data) writeFileSync(`${outDir}/player-html5.png`, Buffer.from(shot.data, "base64"));

  // Which door the picture came through. The whole point of this pass is
  // that it is the loopback socket and not the custom scheme, so it is
  // measured rather than assumed.
  // HLS through hls.js plays from a MediaSource blob, so currentSrc can
  // never show the loopback door for an HLS stream (run 51621569339:
  // door=other, src=blob:...). The door for HLS is read from the ring:
  // stream-base said loopback and hls.js attached, so its XHRs went to
  // the socket. The runner script also counts the Rust loopback lines
  // for this pass, which is the harder evidence.
  const src = String(last?.src || "");
  const ringDoor = lines.some((l) => /stream-base door=loopback/.test(l))
    && lines.some((l) => /hls-attach/.test(l));
  const door = /^http:\/\/127\.0\.0\.1:\d+\//.test(src)
    ? "loopback"
    : (src.startsWith("blob:") && ringDoor ? "loopback" : (src ? "other" : "none"));
  log(`ok=${ok} door=${door} video=${JSON.stringify(last)}`);
  // The discriminator pair, in one place: the preflight probe fetches the
  // stream from Rust without going through the proxy, so "prepared" there
  // plus a stall here means the streams are fine and the proxy is the fault,
  // and a probe failure means the stream was never playable.
  const probes = lines.filter((l) => /prep-probe|prep-ready|probe-verdict|probe_stream|probe /.test(l));
  log(`probe lines=${probes.length} prepared=${lines.filter((l) => /prep-ready|prepared/.test(l)).length}`);
  for (const l of probes.slice(-8)) log(`probe ${String(l).replace(/^\S+\s+/, "")}`);
  for (const l of lines.filter((l) => /open-player|hls-attach|proxy|extract-fail|media-guard|native/.test(l)).slice(-25)) {
    log(`ring ${l.replace(/^\S+\s+/, "")}`);
  }
  writeFileSync(`${outDir}/proof-html5.json`, JSON.stringify({
    ok, door, video: last, ring: lines, at: new Date().toISOString() }, null, 2));
  ws.close();
  process.exit(ok && door === "loopback" ? 0 : 2);
}

main().catch((e) => {
  log(`harness failed: ${e.message}`);
  try { writeFileSync(`${outDir}/proof-html5.json`, JSON.stringify({
    ok: false, reason: e.message }, null, 2)); } catch { /* nothing to write to */ }
  process.exit(2);
});
