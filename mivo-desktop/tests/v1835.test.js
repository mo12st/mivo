// v1.8.38: his Dec 17 log -- prep-ready in 2.0s, then five
// attempts died stall-timeout at ~4.0s each (TopCinema/MyCima
// ping-pong), two emitted `playing` 1-3s later as stale events,
// and another title needed 7.79s to first frame with 2 rebuffers.
// Causes: 4s startup floor, waiting/stalled resetting the
// buffered-progress baseline, resume ranges collecting a whole
// 4 MB proxy window before any byte, same-provider failover.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");
const lib = read("src-tauri/src/lib.rs");
const ORCH = require("../src/orchestrator.js");

test("startup stall floor survives his measured first frame", () => {
  const base = { phase: "startup", alternatives: true };
  // Unknown/fast-reported downlink no longer means a 4s kill:
  // his successful title needed 7.79s.
  assert.ok(ORCH.stallTimeoutMs({ ...base, downlinkMbps: 20 }) >= 7000);
  assert.ok(ORCH.stallTimeoutMs({ ...base }) >= 7000);
  assert.ok(ORCH.stallTimeoutMs({ ...base, downlinkMbps: 1.5 })
    > ORCH.stallTimeoutMs({ ...base, downlinkMbps: 20 }));
  // Prepared candidate + resume seek earn more, bounded.
  const rich = ORCH.stallTimeoutMs({ ...base, downlinkMbps: 20,
    prepared: true, resume: true });
  assert.ok(rich > ORCH.stallTimeoutMs({ ...base, downlinkMbps: 20 }));
  assert.ok(rich <= 15000);
  assert.ok(ORCH.stallTimeoutMs({ phase: "playback",
    alternatives: true, downlinkMbps: 20 }) > 7000);
});

test("recent media progress extends, silence does not", () => {
  const base = { now: 10000, attemptStartedAt: 0, timeoutMs: 3000,
    bufferedEnd: 18, lastBufferedEnd: 18 };
  // Metadata/data arrived recently inside the resume range.
  assert.strictEqual(ORCH.stallProgressDeadline(
    { ...base, readyState: 2, lastProgressAt: 9000 }), 13000);
  // No progress event, no buffered growth: dead stays dead.
  assert.strictEqual(ORCH.stallProgressDeadline(
    { ...base, readyState: 0, lastProgressAt: 0 }), null);
  assert.strictEqual(ORCH.stallProgressDeadline(
    { ...base, readyState: 2, lastProgressAt: 1000 }), null);
  // Hard cap still applies to a trickling attempt.
  assert.strictEqual(ORCH.stallProgressDeadline(
    { ...base, now: 21000, readyState: 2, lastProgressAt: 20500 }), null);
  // Wiring: baseline survives waiting/stalled re-arms.
  assert.ok(main.includes("lastMediaProgressAt"));
  assert.ok(main.includes("(hasPlayed && !stallDeadline)"));
  assert.ok(main.includes("readyState: video.readyState"));
});

test("stall failover leaves the same provider behind others", () => {
  const cands = [
    { source: "TopCinema", url: "a" },
    { source: "TopCinema", url: "b" },
    { source: "MyCima", url: "c" },
    { source: "TopCinema", url: "d" },
    { source: "Aniworld", url: "e" },
  ];
  const out = ORCH.failoverOrderAfterStall(cands, 0);
  assert.deepEqual(out.map((c) => c.url), ["a", "c", "e", "b", "d"]);
  // Nothing else exists: order unchanged, nothing dropped.
  const only = ORCH.failoverOrderAfterStall(cands.slice(0, 2), 0);
  assert.deepEqual(only.map((c) => c.url), ["a", "b"]);
  assert.ok(main.includes("failoverOrderAfterStall"));
  assert.ok(main.includes('category === "stall-timeout"'));
});

test("proxy windows are small and upstream range is bounded", () => {
  assert.ok(lib.includes("MAX_FIRST_WINDOW: usize = 512 * 1024"));
  // v1.8.45: 4 MB mid-file windows (the seek read path).
  assert.ok(lib.includes("MAX_FILE_WINDOW: usize = 4 * 1024 * 1024"));
  assert.ok(lib.includes("fn proxy_request_range"));
  assert.ok(lib.includes("upstream_range.as_deref()"));
  assert.ok(lib.includes('Some("bytes=4000000-8194303")'));
  // First-frame gate outlives a slow start.
  assert.ok(main.includes("firstFrameGateUntil = Date.now() + 20000"));
});

test("the version is one number in package.json, tauri.conf.json and Cargo.toml", () => {
  // Pinning the literal here meant every version bump turned the prebuild
  // gate red and blocked the release (1.8.145 and 1.8.146 both died on
  // this). The invariant is that the three files agree, not that they say
  // any particular number.
  const fs = require("node:fs"), path = require("node:path");
  const at = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");
  const pkg = JSON.parse(at("package.json")).version;
  const conf = JSON.parse(at("src-tauri/tauri.conf.json")).version;
  const cargo = /\[package\][\s\S]*?\nversion = "([^"]+)"/.exec(at("src-tauri/Cargo.toml"))[1];
  assert.match(pkg, /^\d+\.\d+\.\d+$/);
  assert.equal(conf, pkg);
  assert.equal(cargo, pkg);
});
