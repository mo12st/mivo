// The first-fragment bandwidth sample.
//
// Named for the defect it exists to prevent: main.js computed this with
// consts scoped to an inner block and read them outside it, so the
// FRAG_LOADED handler threw "ms is not defined" on the first fragment
// of every HLS play. hls.js caught it as internalException, playback
// carried on, and the only real bandwidth measurement the app has never
// landed - the weak playlist estimate was the only thing left.
//
// A pure function with a returned value cannot lose its scope, so these
// tests are about the numbers, and the scope bug becomes unrepresentable.

const test = require("node:test");
const assert = require("node:assert/strict");
const O = require("../src/orchestrator.js");

const event = (start, end, extra = {}) => ({
  frag: { stats: { loading: { start, end }, ...extra } },
});

test("a real fragment gives ms, bytes and the implied rate", () => {
  const s = O.fragmentSample(event(1000, 1500), 500000);
  assert.equal(s.ms, 500);
  assert.equal(s.bytes, 500000);
  assert.equal(s.usable, true);
  // 500000 bytes * 8 / 500ms = 8000 kbps
  assert.equal(s.impliedKbps, 8000);
});

test("missing stats are not a throw and not a measurement", () => {
  const s = O.fragmentSample({}, 1234);
  assert.equal(Number.isFinite(s.ms), false);
  assert.equal(s.usable, false);
  assert.equal(s.impliedKbps, 0);
  assert.equal(s.bytes, 1234, "the fallback byte count still comes back");
});

test("a zero-length or inverted load is not a measurement", () => {
  assert.equal(O.fragmentSample(event(500, 500), 1000).usable, false);
  assert.equal(O.fragmentSample(event(900, 100), 1000).usable, false);
  assert.equal(O.fragmentSample(event(900, 100), 1000).impliedKbps, 0);
});

test("no fragment and no fallback yields zeros, not NaN in the rate", () => {
  const s = O.fragmentSample(null, undefined);
  assert.equal(s.bytes, 0);
  assert.equal(s.impliedKbps, 0);
  assert.equal(s.usable, false);
});

test("byte counts fall back to the stats totals when no size is passed", () => {
  assert.equal(O.fragmentSample(event(0, 1000, { total: 250000 })).bytes, 250000);
  assert.equal(O.fragmentSample(event(0, 1000, { loaded: 125000 })).bytes, 125000);
});

test("a slow fragment and a fast one differ by their own numbers", () => {
  const slow = O.fragmentSample(event(0, 4000), 1000000);
  const fast = O.fragmentSample(event(0, 1000), 1000000);
  assert.equal(slow.impliedKbps, 2000);
  assert.equal(fast.impliedKbps, 8000);
});
