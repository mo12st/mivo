// Wrong-work duration evidence (v1.8.66). The guard always judged the
// short side; the long side was episodes-only, so a film playing a
// stream 24 minutes longer than its runtime was never compared to
// anything. His screenshot: Spider-Man (2002, 2h 1m) playing 2:25:00.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ORCH = require("../src/orchestrator.js");

const FILM = { episode: false };
const EP = { episode: true };
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");

test("a film playing 24 minutes longer than its runtime is the wrong work", () => {
  assert.equal(ORCH.durationMismatch(121, 145 * 60, FILM), true); // his case
  assert.deepEqual(ORCH.durationMismatchDetail(121, 145 * 60, FILM),
    { side: "long", expectedSec: 7260, actualSec: 8700, allowedSec: 1089 });
});

test("a release that runs a minute or two over is still the same film", () => {
  assert.equal(ORCH.durationMismatch(121, 121 * 60 + 90, FILM), false);
  assert.equal(ORCH.durationMismatch(121, 128 * 60, FILM), false); // +7 min
  assert.equal(ORCH.durationMismatch(121, 139 * 60, FILM), false); // +18 min = 15%
});

test("the allowance is 15% of the runtime with a ten-minute floor", () => {
  assert.equal(ORCH.durationMismatch(90, 99 * 60, FILM), false);   // +9 min
  assert.equal(ORCH.durationMismatch(90, 106 * 60, FILM), true);   // +16 min
  assert.equal(ORCH.durationMismatch(180, 205 * 60, FILM), false); // +25 of 27
  assert.equal(ORCH.durationMismatch(180, 209 * 60, FILM), true);  // +29 of 27
});

test("a short work is judged on the short side only", () => {
  assert.equal(ORCH.durationMismatch(24, 40 * 60, FILM), false);
  assert.equal(ORCH.durationMismatch(24, 10 * 60, FILM), true);
});

test("episodes keep their own long-side rule", () => {
  assert.equal(ORCH.durationMismatch(25, 7242, EP), true);
  assert.equal(ORCH.durationMismatch(24, 48 * 60, EP), true); // compilation
  assert.equal(ORCH.durationMismatch(48, 48 * 60, EP), false); // real double ep
  assert.equal(ORCH.durationMismatch(45, 90 * 60, EP), true);
});

test("no length evidence is never a mismatch", () => {
  assert.equal(ORCH.durationMismatch(121, NaN, FILM), false);
  assert.equal(ORCH.durationMismatch(0, 8700, FILM), false);
  assert.equal(ORCH.durationMismatchDetail(121, NaN, FILM), null);
});

test("a probe that measures the wrong length carries the numbers", () => {
  const hls = { hls: true, url: "https://x.test/a.m3u8" };
  const verdict = ORCH.probeVerdict({ category: "ok", duration: 145 * 60 },
    hls, { expectedMin: 121, episode: false });
  assert.equal(verdict.state, "invalid");
  assert.equal(verdict.category, "wrong-work");
  assert.equal(verdict.durationDetail.side, "long");
  assert.equal(verdict.durationDetail.expectedSec, 7260);
  assert.equal(verdict.durationDetail.actualSec, 8700);
});

test("the rejection is logged with its numbers, on all three paths", () => {
  const main = read("src/main.js");
  assert.match(main, /wrong-work side=\$\{detail \? detail\.side/);
  assert.match(main, /expected=\$\{detail \? detail\.expectedSec/);
  assert.match(main, /actual=\$\{Math\.round\(video\.duration\)\}s/);
  assert.match(main, /allowed=\$\{detail \? detail\.allowedSec/);
  // probe rejection and preparation rejection carry the same fields
  assert.equal((main.match(/verdict\.durationDetail\.side/g) || []).length, 2);
});
