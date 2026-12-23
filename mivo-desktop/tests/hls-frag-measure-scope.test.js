// Play-log defect, 22 Dec 22:23 on 1.8.182: the first fragment of a play
// threw "ms is not defined", which hls.js reported as
// `hls-error type=otherError details=internalException`.
//
// Cause: the FRAG_LOADED handler declared `const ms` and `const bytes`
// inside a block, then read them again after that block closed (the
// bandwidth sample). A block-scoped const is not visible outside it, so the
// first read of `ms` threw a ReferenceError on every first fragment.
//
// This test does not grep for a line. It takes the real source of that
// region out of main.js and runs it in a vm with stubs, so the defect
// reproduces as the same ReferenceError the app logged, and the fix is
// proven by the same code running clean and recording the sample.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const main = fs.readFileSync(path.join(__dirname, "..", "src", "main.js"), "utf8")
  .replace(/\r\n/g, "\n");

const START = "// separates the three on his next play instead of guessing.";
const END = 'loadMs=${Number.isFinite(ms) ? Math.round(ms) : "?"}`);';

function region() {
  const a = main.indexOf(START);
  assert.ok(a > 0, "the first-fragment measurement region is gone from main.js");
  const b = main.indexOf(END, a);
  assert.ok(b > a, "the end of the bandwidth sample is gone from main.js");
  return main.slice(a, b + END.length);
}

function run(overrides = {}) {
  const logs = [];
  const samples = [];
  const ctx = {
    hls: { levels: [{ bitrate: 5000000 }], currentLevel: 0,
      config: { abrEwmaDefaultEstimate: 2000000 },
      bandwidthEstimate: 3000000, autoLevelEnabled: true,
      nextLevel: 0, loadLevel: 0, firstLevel: 0 },
    d: { frag: { stats: { loading: { start: 1000, end: 2000 } }, duration: 6 } },
    opts: { timing: { firstFragBytes: 3000000, firstFragDur: 6, get: () => null } },
    startSeed: 2000000,
    BW_MIN_SAMPLE_BYTES: 100000,
    logEvent: (line) => logs.push(String(line)),
    // The accepted sample is also written to the phase ring (the
    // Windows probe exports it), so the region needs that sink too.
    phaseLog: (line) => logs.push(String(line)),
    retuneHlsTimeouts: () => {},
    rememberBandwidth: (...args) => samples.push(args),
    Math, Number, console,
    ...overrides,
  };
  vm.runInNewContext(region(), vm.createContext(ctx), { timeout: 2000 });
  return { logs, samples };
}

test("the first fragment's measurement does not throw out of its block", () => {
  // Before the fix this call itself threw: ReferenceError: ms is not defined.
  const out = run();
  assert.ok(out.logs.some((l) => l.startsWith("hls-start")),
    "the measurement line was not written");
  assert.equal(out.samples.length, 1, "the measured sample was not recorded");
  const [bps, src] = out.samples[0];
  assert.equal(src, "measured");
  // 3,000,000 bytes over 1000ms is 24 Mbps, which must land inside the
  // accepted range rather than being skipped.
  assert.equal(bps, 24000000);
});

test("a first fragment too small to measure is skipped, not thrown", () => {
  const out = run({
    opts: { timing: { firstFragBytes: 50000, firstFragDur: 6, get: () => null } },
  });
  assert.equal(out.samples.length, 0, "a sample below the floor must not be stored");
  assert.ok(out.logs.some((l) => l.includes("bw-skip reason=no-sample")),
    "the skip was not logged with its reason");
});

test("a missing load time reads as unknown instead of throwing", () => {
  const out = run({
    d: { frag: { stats: { loading: {} }, duration: 6 } },
  });
  assert.equal(out.samples.length, 0);
  assert.ok(out.logs.some((l) => l.includes("loadMs=?")),
    "an unmeasurable load time must log ? rather than a number");
});
