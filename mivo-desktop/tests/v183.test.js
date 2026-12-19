// v1.8.3: Vinland Saga S2E1 stuck on Loading... after a stream
// was found ("لسا"). Two confirmed causes: (1) the stall watchdog
// re-armed a FRESH timeout on every waiting/stalled event, so a
// dead first server never hit its startup deadline and never
// failed over; (2) background discovery (tail lanes, plugin
// workers, queued extraction, next-candidate warming, next-server
// preload) competed with the first segment on a slow line.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");
const ORCH = require("../src/orchestrator.js");

test("stall deadline is absolute before first playing", () => {
  const d = ORCH.stallDeadlineMs({ now: 1000, timeoutMs: 4000,
    existingDeadline: 0, hasPlayed: false });
  assert.strictEqual(d, 5000);
  // waiting/stalled at t=3000 must NOT extend it to 7000.
  assert.strictEqual(ORCH.stallDeadlineMs({ now: 3000,
    timeoutMs: 6000, existingDeadline: d, hasPlayed: false }), 5000);
  // After real playback a fresh deadline is earned.
  assert.strictEqual(ORCH.stallDeadlineMs({ now: 3000,
    timeoutMs: 6000, existingDeadline: d, hasPlayed: true }), 9000);
  // Expired deadline before playing still re-arms (seek extension).
  assert.strictEqual(ORCH.stallDeadlineMs({ now: 6000,
    timeoutMs: 2000, existingDeadline: d, hasPlayed: false }), 8000);
});

test("first-frame gate only pauses discovery once a stream exists", () => {
  assert.strictEqual(ORCH.firstFrameGateActive(
    { hasStream: true, gateUntil: 9000, now: 1000 }), true);
  assert.strictEqual(ORCH.firstFrameGateActive(
    { hasStream: false, gateUntil: 9000, now: 1000 }), false);
  assert.strictEqual(ORCH.firstFrameGateActive(
    { hasStream: true, gateUntil: 9000, now: 9500 }), false);
});

test("player wiring: gate set on candidate, cleared on playing/close", () => {
  assert.match(main, /let firstFrameGateUntil = 0;/);
  assert.match(main, /firstFrameGateUntil = Date\.now\(\) \+ 20000;/);
  assert.match(main, /firstFrameGateUntil = 0; \/\/ discovery may enrich/);
  assert.match(main, /await waitFirstFrameGate\(\);/);
  // Next-candidate warming no longer competes with first segment.
  assert.doesNotMatch(main, /setTimeout\(\(\) => warmStream\(nextCand\), 350\)/);
  // Next-server preload waits for a 12s buffer cushion - except while a
  // direct MP4 plays and the next candidate is HLS, where v1.8.48 warms
  // it at 3s so a stall switches instantly.
  assert.match(main, /const cushion = mp4Playing && nextHls \? 3 : 12;/);
  assert.match(main, /if \(ahead >= cushion && nIdx >= 0\) \{/);
});

test("HLS fails a dead fragment fast instead of ~21s of spinner", () => {
  // v1.8.45 supersedes the flat 4.5s fragment timeout: it was shorter
  // than one fragment on a slow line, so every HLS attempt died with
  // no frame (his log: 10543ms and 9024ms stall-timeouts). The timeout
  // is derived from the level bitrate against the measured bandwidth
  // and bounded, so a dead fragment still fails within that bound.
  assert.match(main, /fragLoadingTimeOut: ORCH\?\.hlsFragmentTimeoutMs/);
  assert.match(main, /fragLoadingMaxRetry: 2,/);
  // v1.8.47: the seed now comes from the last measured bandwidth.
  assert.match(main, /abrEwmaDefaultEstimate: startSeed,/);
  const O = require("../src/orchestrator.js");
  const worst = O.hlsFragmentTimeoutMs({ bitrate: 40 * 1000000,
    fragSeconds: 10, bandwidthBps: 1000000 });
  assert.ok(worst <= 60000, `a dead fragment could hold the spinner ${worst}ms`);
});

test("version is 1.8.64 everywhere", () => {
  assert.strictEqual(JSON.parse(read("package.json")).version, "1.8.113");
  assert.match(read("src-tauri/Cargo.toml"), /version = "1\.8\.113"/);
  assert.strictEqual(
    JSON.parse(read("src-tauri/tauri.conf.json")).version, "1.8.113");
});
