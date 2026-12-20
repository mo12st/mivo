// The five seconds between the manifest and the segment, and the window
// that killed an attempt which had already shown a frame (v1.8.80).
//
// His 1.8.78 log:
//   ttff total=7844ms largest=manifestParsed->firstSegment:5832ms
//   hls-start ... fragKB=4036 fragDur=10.3s loadMs=2487
//   source-attempt ... result=fail reason=stall-timeout ms=2517 firstFrame=1
//   bw-seed bps=400kbps from=measured measured=912kbps
// The download was 2487ms of the 5832ms, so the rest was spent before the
// request went out, and the attempt that died at 2517ms was a 1080p
// fragment on a 912kbps line that had already produced a frame.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const ORCH = require("../src/orchestrator.js");
const main = fs.readFileSync(path.join(__dirname, "..", "src", "main.js"), "utf8")
  .replace(/\r\n/g, "\n");

test("the manifest-to-segment gap is split into its two halves", () => {
  assert.match(main, /window\.Hls\.Events\.FRAG_LOADING/);
  assert.match(main, /opts\.timing\?\.mark\("segmentRequested"\)/);
  assert.match(main, /opts\.timing\?\.mark\("levelLoaded"\)/);
  assert.match(main, /manifestToLevel=\$\{gap\("manifestParsed", "levelLoaded"\)\}ms/);
  assert.match(main, /levelToRequest=\$\{gap\("levelLoaded", "segmentRequested"\)\}ms/);
});

test("the report carries the two new stages between manifest and segment", () => {
  const t = ORCH.createPlaybackTiming(() => 0);
  const seq = ["click", "discoveryStart", "firstProvider", "firstStream",
    "candidateSelected", "playerInit", "manifestParsed", "levelLoaded",
    "segmentRequested", "firstSegment", "firstFrame"];
  let ms = 0;
  for (const stage of seq) {
    ms += 10;
    assert.equal(t.mark(stage, ms), true, `${stage} is not a known stage`);
  }
  const r = t.report();
  assert.equal(r.gaps["manifestParsed->levelLoaded"], 10);
  assert.equal(r.gaps["levelLoaded->segmentRequested"], 10);
});

test("a pinned quality starts on its level instead of switching to it", () => {
  const i = main.indexOf("hls-pinned want=");
  assert.ok(i > 0);
  const fn = main.slice(i - 1200, i + 300);
  assert.match(fn, /const started = Number\(opts\.timing\?\.firstFragBytes\) > 0/);
  assert.match(fn, /if \(plan\.start === best\) hls\.currentLevel = best;/);
  assert.doesNotMatch(fn, /else hls\.startLevel = best;/); // pin is a ceiling
  // Device log 2026-12-21 reversed v1.8.88: seed=500kbps default yet
  // level=1080 on a 276kbps line choked the first fragment. The pin
  // is a ceiling even with no measurement; start where seed pays.
  assert.match(main, /hls\.startLevel = plan\.start;/);
  assert.doesNotMatch(main, /knownBw > 0 \? plan\.start : best/);
  assert.match(fn, /mode=\$\{started \? "switch" : "start"\}/);
});

test("the measured budget outranks the repeated-provider window", () => {
  const i = main.indexOf("const stallMs = (phase) => {");
  const fn = main.slice(i, i + 2400);
  assert.match(fn, /if \(Number\(opts\.firstFragBudgetMs\) > 0\)\n      return Math\.max\(base, Number\(opts\.firstFragBudgetMs\)\);/);
  // and it is not limited to the startup phase any more
  assert.doesNotMatch(fn, /phase === "startup" && Number\(opts\.firstFragBudgetMs\)/);
});

test("the seed line cannot disagree with the engine", () => {
  const i = main.indexOf("const cfgSeed = Number(hls?.config?.abrEwmaDefaultEstimate) || 0;");
  assert.ok(i > 0, "the line does not read back what hls.js was built with");
  assert.match(main, /configured=\$\{Math\.round\(cfgSeed \/ 1000\)\}kbps/);
});
