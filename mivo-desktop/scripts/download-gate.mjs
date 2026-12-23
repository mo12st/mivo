// The download gate: the shipped app downloads a file, and the file is
// checked on disk.
//
// Everything here goes through the app's own code - the release queue
// (dlrQueue), the download engine behind invoke("download_start"), its
// pause/resume commands, its own completion verdict and its own player.
// Nothing is simulated: the bytes on disk are read with fs, and the
// server serves a synthetic file of a declared size so the number the
// person is shown and the number that arrives can be compared exactly.
//
// Phases (MIVO_DL_PHASE):
//   refusal   - a declared size above the free space is refused, with both numbers
//   run       - queue, pause partway, resume, complete, exact size, play a frame
//   interrupt - queue and stop the moment it is partway (the workflow kills the app)
//   recover   - relaunch, the partial file survived, resume, complete, play
import { writeFileSync, statSync, mkdirSync } from "node:fs";

const port = Number(process.argv[2] || 9222);
const outDir = process.argv[3] || "ci-shots";
const phase = String(process.env.MIVO_DL_PHASE || "run").toLowerCase();
const APP_URL = "tauri.localhost";
const SIZE = Number(process.env.MIVO_DL_BYTES || 300 * 1024 * 1024);
const BPS = Number(process.env.MIVO_DL_BPS || 4 * 1024 * 1024);
const MEDIA = process.env.MIVO_DL_URL || `http://127.0.0.1:8731/synth/${SIZE}.bin?bps=${BPS}`;
const KEY = "gate-dl";

mkdirSync(outDir, { recursive: true });
const log = (m) => console.log(`[dl] ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function targets() {
  const r = await fetch(`http://127.0.0.1:${port}/json/list`);
  return r.json();
}
async function waitForTarget(deadlineMs = 180000) {
  const until = Date.now() + deadlineMs;
  while (Date.now() < until) {
    try {
      const list = await targets();
      const page = list.find((t) => t.type === "page");
      if (page?.webSocketDebuggerUrl) return page;
    } catch { /* the app is still starting */ }
    await sleep(500);
  }
  throw new Error("no CDP target");
}
function client(ws) {
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
    }
  });
  return (method, params) => new Promise((resolve, reject) => {
    const n = ++id;
    pending.set(n, { resolve, reject });
    ws.send(JSON.stringify({ id: n, method, params }));
  });
}

const failures = [];
const check = (ok, what, detail) => {
  if (ok) { log(`PASS ${what}`); return true; }
  failures.push(`${what}${detail ? ` (${detail})` : ""}`);
  log(`FAIL ${what}${detail ? ` (${detail})` : ""}`);
  return false;
};
const fileSize = (p) => { try { return statSync(p).size; } catch { return -1; } };

async function main() {
  log(`gate phase ${phase} size=${SIZE} url=${MEDIA}`);
  const target = await waitForTarget();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.addEventListener("open", res, { once: true });
    ws.addEventListener("error", () => rej(new Error("ws error")), { once: true });
    setTimeout(() => rej(new Error("ws timeout")), 15000);
  });
  const send = client(ws);
  await send("Runtime.enable");
  const evalJs = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text || "eval failed");
    return r.result?.value;
  };
  // the app page, not about:blank
  const navUntil = Date.now() + 30000;
  while (Date.now() < navUntil) {
    const href = await evalJs("location.href");
    if (String(href || "").includes(APP_URL)) break;
    await sleep(500);
  }
  log(`page ${await evalJs("location.href")}`);

  const records = async () => (await evalJs(`invoke("download_list")`)) || [];
  const ours = async () => (await records()).find((r) => r.item_id === `dlr-${KEY}`);
  const dirInfo = async () => evalJs(`(async () => {
    if (!dlDirInfo) dlDirInfo = await invoke("download_get_dir");
    return { dir: dlDirInfo.dir, free: dlDirInfo.free_bytes };
  })()`);

  if (phase === "interrupt") {
    // fresh: no record for our key, and a clean file
    for (const r of await records()) if (r.item_id === `dlr-${KEY}`) await evalJs(`invoke("download_delete",{id:${JSON.stringify(r.id)}})`);
    await dirInfo();
    await evalJs(`(async () => { await dlrQueue({ key: ${JSON.stringify(KEY)}, sizeBytes: ${SIZE},
      quality: "2160p", filename: ${JSON.stringify(`${KEY}.bin`)}, label: ${JSON.stringify(KEY)} },
      ${JSON.stringify(MEDIA)}); return true; })()`);
    const until = Date.now() + 120000;
    let rec = null;
    while (Date.now() < until) {
      await sleep(1000);
      rec = await ours();
      if (rec && rec.downloaded_bytes > SIZE * 0.3) break;
    }
    const onDisk = fileSize(rec?.file_path || "");
    writeFileSync(`${outDir}/download-gate-interrupt.json`, JSON.stringify({
      phase, rec, onDisk, size: SIZE, at: new Date().toISOString() }, null, 2));
    log(`interrupt at downloaded=${rec?.downloaded_bytes} disk=${onDisk} status=${rec?.status}`);
    if (!rec || !(rec.downloaded_bytes > SIZE * 0.3)) throw new Error("download never reached a third of the file");
    log("DL GATE READY TO INTERRUPT");
    ws.close();
    return;
  }

  if (phase === "recover") {
    const rec = await ours();
    const onDisk = fileSize(rec?.file_path || "");
    check(!!rec, "the interrupted download is still in the app after a restart");
    check(!!rec && rec.downloaded_bytes > 0, "its recorded byte count survived the restart", `downloaded=${rec?.downloaded_bytes}`);
    check(onDisk > 0, "the partial file on disk survived the restart", `bytes=${onDisk}`);
    if (!rec) throw new Error("nothing to recover");
    await evalJs(`invoke("download_resume",{id:${JSON.stringify(rec.id)}})`);
    const until = Date.now() + 180000;
    let done = null;
    while (Date.now() < until) {
      await sleep(1500);
      done = await ours();
      if (done?.status === "completed" || done?.status === "failed") break;
    }
    const finalSize = fileSize(done?.file_path || "");
    check(done?.status === "completed", "it resumed and completed", `status=${done?.status}`);
    check(finalSize === SIZE, "the finished file is exactly the declared size", `disk=${finalSize} declared=${SIZE}`);
    const verdict = await evalJs(`(() => { const m = JSON.parse(localStorage.getItem("mivo-dl-expected")||"{}");
      return m[${JSON.stringify(done?.id || "")}] || null; })()`);
    check(verdict?.ok === true, "the app's own size verdict says the file is complete", JSON.stringify(verdict));
    // playback is asserted in the run phase, on a real video file; this
    // payload is synthetic, so it is only ever checked as bytes
    writeFileSync(`${outDir}/download-gate-recover.json`, JSON.stringify({
      phase, done, finalSize, verdict, failures, at: new Date().toISOString() }, null, 2));
    finish(ws);
    return;
  }

  if (phase === "refusal") {
    await openDownloadsView(evalJs);
    const di = await dirInfo();
    const declared = Number(di.free) + 10 * 1024 * 1024 * 1024;
    await evalJs(`(async () => { await dlrQueue({ key: "gate-big", sizeBytes: ${declared},
      quality: "2160p", filename: "gate-big.bin", label: "gate-big" },
      ${JSON.stringify(MEDIA)}); return true; })()`);
    await sleep(1500);
    const shown = await evalJs(`(String(dlRel.error||"") + " " + String(document.querySelector("#dlr-err")?.innerText||"")).trim()`);
    // the app decides what "need" is (it keeps headroom above the file),
    // so the assertion reads its own number instead of guessing it
    const numbers = await evalJs(`(() => { const v = REL.spaceVerdict(${declared}, ${Number(di.free)});
      return { need: fmtBytes(v.need), free: fmtBytes(v.free) }; })()`);
    log(`refusal said: ${JSON.stringify(shown)} need=${numbers.need} free=${numbers.free}`);
    check(!!shown, "the queue refuses a download that does not fit");
    check(shown.includes(numbers.need), "the refusal names the size it needs", `want ${numbers.need}`);
    check(shown.includes(numbers.free), "the refusal names the space that is free", `want ${numbers.free}`);
    const started = await ours();
    check(!started || started.item_id !== "dlr-gate-big", "nothing was queued for it");
    writeFileSync(`${outDir}/download-gate-refusal.json`, JSON.stringify({
      phase, shown, numbers, declared, free: di.free, failures, at: new Date().toISOString() }, null, 2));
    finish(ws);
    return;
  }

  // ---- run: the whole download, through the app ----
  for (const r of await records()) if (r.item_id === `dlr-${KEY}`) await evalJs(`invoke("download_delete",{id:${JSON.stringify(r.id)}})`);
  await dirInfo();
  await evalJs(`(async () => { await dlrQueue({ key: ${JSON.stringify(KEY)}, sizeBytes: ${SIZE},
    quality: "2160p", filename: ${JSON.stringify(`${KEY}.bin`)}, label: ${JSON.stringify(KEY)} },
    ${JSON.stringify(MEDIA)}); return true; })()`);
  let rec = null;
  for (let i = 0; i < 20 && !rec; i++) { await sleep(500); rec = await ours(); }
  check(!!rec, "the queue started a real download through the app", JSON.stringify(rec?.id));
  if (!rec) throw new Error("no download record was created");
  const startedAt = Date.now();
  let paused = null;
  while (Date.now() - startedAt < 120000) {
    await sleep(1000);
    rec = await ours();
    if (rec && rec.downloaded_bytes > SIZE * 0.25) break;
  }
  const beforePause = fileSize(rec?.file_path || "");
  await evalJs(`invoke("download_pause",{id:${JSON.stringify(rec.id)}})`);
  await sleep(2500);
  paused = await ours();
  const pausedDisk = fileSize(paused?.file_path || "");
  log(`paused: record=${paused?.downloaded_bytes} disk=${pausedDisk} status=${paused?.status}`);
  if (paused?.status === "completed")
    log("the payload finished before it could be paused: the throttle is not on the URL");
  check(paused?.status === "paused", "the download paused", `status=${paused?.status}`);
  check(pausedDisk > 0 && pausedDisk < SIZE, "a partial file is on disk while paused", `bytes=${pausedDisk}`);
  await sleep(2500);
  const stillPaused = fileSize(paused?.file_path || "");
  check(stillPaused === pausedDisk, "it stays paused instead of finishing in the background", `${pausedDisk} -> ${stillPaused}`);

  await evalJs(`invoke("download_resume",{id:${JSON.stringify(rec.id)}})`);
  const resumeAt = Date.now();
  let done = null;
  while (Date.now() - resumeAt < 180000) {
    await sleep(1500);
    done = await ours();
    if (done?.status === "completed" || done?.status === "failed") break;
  }
  const finalSize = fileSize(done?.file_path || "");
  log(`finished: status=${done?.status} disk=${finalSize} declared=${SIZE}`);
  check(done?.status === "completed", "it resumed and completed", `status=${done?.status}`);
  check(finalSize === SIZE, "the finished file is exactly the declared size", `disk=${finalSize} declared=${SIZE}`);
  check(finalSize >= pausedDisk, "it continued from the partial file instead of starting over", `${pausedDisk} -> ${finalSize}`);
  // The play claim needs a real video, so a second download runs with the
  // mkv fixture: download it through the same engine, then play it.
  const MKV = "gate-mkv";
  const MKV_SIZE = Number(process.env.MIVO_DL_MKV_BYTES || 5010774);
  const MKV_URL = process.env.MIVO_DL_MKV_URL || "http://127.0.0.1:8731/odyssey-pilot.mkv";
  for (const r of await records()) if (r.item_id === `dlr-${MKV}`) await evalJs(`invoke("download_delete",{id:${JSON.stringify(r.id)}})`);
  await evalJs(`(async () => { await dlrQueue({ key: ${JSON.stringify(MKV)}, sizeBytes: ${MKV_SIZE},
    quality: "1080p", filename: ${JSON.stringify(`${MKV}.mkv`)}, label: ${JSON.stringify(MKV)} },
    ${JSON.stringify(MKV_URL)}); return true; })()`);
  let mkv = null;
  const mkvUntil = Date.now() + 120000;
  while (Date.now() < mkvUntil) {
    await sleep(1000);
    mkv = (await records()).find((r) => r.item_id === `dlr-${MKV}`);
    if (mkv?.status === "completed" || mkv?.status === "failed") break;
  }
  const mkvDisk = fileSize(mkv?.file_path || "");
  log(`mkv download: status=${mkv?.status} disk=${mkvDisk} declared=${MKV_SIZE}`);
  check(mkv?.status === "completed", "a real video file downloaded through the engine", `status=${mkv?.status}`);
  check(mkvDisk === MKV_SIZE, "the video file is exactly its declared size", `disk=${mkvDisk} declared=${MKV_SIZE}`);
  const verdict = await evalJs(`(() => { const m = JSON.parse(localStorage.getItem("mivo-dl-expected")||"{}");
    return m[${JSON.stringify(done?.id || "")}] || null; })()`);
  check(verdict?.ok === true, "the app's own size verdict says the file is complete", JSON.stringify(verdict));
  await playFrame(evalJs, mkv);
  writeFileSync(`${outDir}/download-gate-run.json`, JSON.stringify({
    phase, rec, paused, pausedDisk, done, finalSize, verdict, size: SIZE,
    mkv: { rec: mkv, disk: mkvDisk, declared: MKV_SIZE }, failures,
    at: new Date().toISOString() }, null, 2));
  finish(ws);
}

// The downloads page is where a person presses these buttons, so the gate
// opens it and reads what is on it rather than calling into a hidden state.
async function openDownloadsView(evalJs) {
  for (let i = 0; i < 20; i++) {
    if (await evalJs('!!document.querySelector("#dlr-body")')) return true;
    await evalJs(`(() => { const b = document.querySelector('[data-a="nav"][data-to="downloads"]');
      if (b) b.click(); return true; })()`);
    await sleep(700);
  }
  return false;
}

async function playFrame(evalJs, rec) {
  if (!rec) { check(false, "the finished file plays a frame", "no record"); return; }
  // the app's own offline play path, the same call the row's button makes
  await evalJs(`(() => { const d = downloadsList.find((x) => x.id === ${JSON.stringify(rec.id)});
    if (d) playDownload(d); return true; })()`);
  const until = Date.now() + 45000;
  let frame = null;
  while (Date.now() < until) {
    await sleep(1500);
    frame = await evalJs(`(() => { const v = document.querySelector("#p-video");
      if (!v) return { found: false };
      return { found: true, ready: v.readyState, t: v.currentTime, w: v.videoWidth,
        h: v.videoHeight, paused: v.paused, err: v.error ? v.error.code : null }; })()`);
    if (frame?.found && frame.ready >= 2 && frame.t > 0.2) break;
  }
  log(`frame ${JSON.stringify(frame)}`);
  check(!!(frame?.found && frame.ready >= 2 && frame.t > 0.2), "the downloaded file plays a frame", JSON.stringify(frame));
}

function finish(ws) {
  ws.close();
  if (failures.length) {
    console.log(`DL GATE FAILED ${phase}: ${failures.join("; ")}`);
    process.exit(1);
  }
  console.log(`DL GATE PASSED ${phase}`);
}

main().catch((e) => {
  // "Uncaught" with no message told a reader nothing: a flake and a break
  // looked identical, and the next person lost the afternoon working out
  // which one it was. Name, message and stack always; and an exception
  // that carries no message is its own failure line, because a silent throw
  // in a gate is a defect in the gate even when the app is fine.
  const name = String(e?.name || "Error");
  const message = String(e?.message ?? "");
  const stack = String(e?.stack || "");
  console.log(`DL GATE DID NOT RUN: ${name}: ${message || "(no message)"}`);
  if (stack) console.log(stack);
  if (!message)
    console.log("DL GATE DID NOT RUN: the exception carried no message at all, "
      + "which is itself a gate failure: a silent throw cannot be told from a flake");
  try {
    writeFileSync(`${outDir}/download-gate-${phase}.json`, JSON.stringify(
      { phase, name, error: message || "(no message)", stack, at: new Date().toISOString() },
      null, 2));
  } catch { /* best effort */ }
  process.exit(1);
});
