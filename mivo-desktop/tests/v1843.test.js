// v1.8.45: seeking and HLS both died on the same clock.
//
// hls.js was configured with a flat 4.5s fragment timeout and a single
// retry. One 6s 1080p fragment is ~3.75 MB, which takes ~10s on a
// 3 Mbps line, so every HLS attempt timed out at 2 x 4.5s with no
// frame at all (his log: stall-timeout 10543ms and 9024ms,
// firstFrame=0) and a seek, which always loads a fresh fragment, hit
// the same wall. The timeout is now derived from the level's bitrate
// and fragment duration against the measured bandwidth, with a floor.
//
// The proxy side: a mid-file read was windowed at 1 MB, so the player
// came back for every megabyte with a fresh upstream round trip and
// only 1 MB of read-ahead. Seeking lives in exactly that path.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const O = require("../src/orchestrator.js");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");
const lib = read("src-tauri/src/lib.rs");

const MB = 1_000_000;

test("no level or no estimate yet: a usable default, not a 4.5s guess", () => {
  assert.equal(O.hlsFragmentTimeoutMs({}), 20000);
  assert.equal(O.hlsFragmentTimeoutMs({ bitrate: 5 * MB }), 20000);
  assert.equal(O.hlsFragmentTimeoutMs({ bandwidthBps: 3 * MB }), 20000);
});

test("the timeout follows one fragment's real download time", () => {
  // 5 Mbps level, 6s fragment = 30 Mbit = 3.75 MB.
  const at3 = O.hlsFragmentTimeoutMs({ bitrate: 5 * MB, fragSeconds: 6, bandwidthBps: 3 * MB });
  const at10 = O.hlsFragmentTimeoutMs({ bitrate: 5 * MB, fragSeconds: 6, bandwidthBps: 10 * MB });
  // 3 Mbps needs ~10s for that fragment: the old 4.5s could never pass.
  assert.ok(at3 >= 25000 && at3 <= 30000, `3 Mbps -> ${at3}ms`);
  // 10 Mbps needs ~3s, which the 15s floor still covers.
  assert.equal(at10, 15000);
  // Slower line never gets a shorter timeout.
  assert.ok(at3 > at10);
});

test("floor, cap, and monotonicity across the bandwidth range", () => {
  let prev = Infinity;
  for (const mbps of [1, 2, 3, 5, 8, 12, 20, 50, 100]) {
    const ms = O.hlsFragmentTimeoutMs({
      bitrate: 5 * MB, fragSeconds: 6, bandwidthBps: mbps * MB });
    assert.ok(ms >= 15000 && ms <= 60000, `${mbps} Mbps -> ${ms}ms`);
    assert.ok(ms <= prev, `timeout grew with bandwidth at ${mbps} Mbps`);
    prev = ms;
  }
  // A huge expected time is capped rather than waiting forever.
  assert.equal(O.hlsFragmentTimeoutMs({
    bitrate: 40 * MB, fragSeconds: 10, bandwidthBps: 1 * MB }), 60000);
  // Caller-supplied bounds are honoured.
  assert.equal(O.hlsFragmentTimeoutMs({ bitrate: 5 * MB, bandwidthBps: 1 * MB,
    floorMs: 5000, capMs: 12000 }), 12000);
});

test("hls.js is configured from the policy, and re-tuned as ABR learns", () => {
  assert.ok(main.includes("fragLoadingTimeOut: ORCH?.hlsFragmentTimeoutMs"),
    "the flat fragment timeout is back");
  assert.ok(!/fragLoadingTimeOut: 4500/.test(main), "the 4.5s timeout survived");
  assert.ok(/fragLoadingMaxRetry: [2-9]/.test(main), "a slow fragment still gets one try");
  assert.ok(main.includes("const retuneHlsTimeouts = () =>"));
  assert.ok(main.includes("hls.on(window.Hls.Events.LEVEL_UPDATED, retuneHlsTimeouts)"));
  assert.ok(main.includes("hls.on(window.Hls.Events.FRAG_CHANGED, retuneHlsTimeouts)"));
  assert.ok(main.includes("hls.config.fragLoadingTimeOut = next"));
});

test("the proxy reads a mid-file seek in 4 MB windows, not 1 MB", () => {
  const file = lib.match(/const MAX_FILE_WINDOW: usize = (\d+) \* 1024 \* 1024;/);
  assert.ok(file, "MAX_FILE_WINDOW is not a MB constant any more");
  assert.equal(Number(file[1]), 4, "seek window is not 4 MB");
  // The first window stays small: it is what delays the first frame.
  assert.ok(lib.includes("const MAX_FIRST_WINDOW: usize = 512 * 1024;"));
  // Both windows are still bounded and both still answer a real 206.
  assert.ok(lib.includes('headers.push(("Content-Range".to_string(),'));
  assert.ok(lib.includes('("Accept-Ranges".to_string(), "bytes".to_string())'));
});

test("a seek still never re-resolves the source", () => {
  // The player seeks by moving the playhead: no extractor, no manifest
  // reload, no source re-selection. If any of those appear in the seek
  // handler, a seek would pay for a whole new hunt.
  const at = main.indexOf("const scheduleSeek = (t, delay = 180) =>");
  const handler = main.slice(at, at + 1400);
  // Stage 0, task 4: the playhead move goes through the playback
  // engine now; the element assignment remains the fallback path.
  assert.ok(handler.includes("engine?.seek(plan ? plan.target : seekTarget)")
    || handler.includes("video.currentTime = plan ? plan.target : seekTarget"));
  for (const forbidden of ["extract_stream", "loadSource", "collectCandidates", "openPlayer"])
    assert.ok(!handler.includes(forbidden), `seek handler calls ${forbidden}`);
});

test("orchestrator exports the v1.8.63 policy", () => {
  assert.equal(typeof O.hlsFragmentTimeoutMs, "function");
});
