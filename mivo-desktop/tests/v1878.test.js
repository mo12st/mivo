// The app must measure the line it is actually on (v1.8.78).
//
// His 1.8.77 log, the whole session:
//   bw-read bps=0 n=0 ageMs=-1          (hundreds of times)
//   bw-seed bps=500kbps from=default measured=0kbps
//   hls-start ... fragKB=7890 fragDur=12.387s loadMs=16684 impliedKbps=3874
//   source-attempt ... result=fail reason=stall-timeout ms=12282 firstFrame=0
//   ttff total=26710ms
// Nothing was ever stored, so every attempt seeded from the 500kbps
// default, the fragment timeout and the startup window were derived from
// that default, and an attempt that needed 16.7s for its first fragment was
// thrown away at 12.3s.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const ORCH = require("../src/orchestrator.js");
const main = fs.readFileSync(path.join(__dirname, "..", "src", "main.js"), "utf8")
  .replace(/\r\n/g, "\n");

test("his first fragment fits a measured startup budget", () => {
  // 7890KB over 12.387s is a 5.2Mbps rendition; the line measured 3874kbps
  const bitrate = Math.round(7890 * 1024 * 8 / 12.387);
  const budget = ORCH.startupBudgetMs({
    bitrate, fragSeconds: 12.387, bandwidthBps: 3874000 });
  assert.ok(budget > 16684, `budget ${budget}ms would still kill that fragment`);
  assert.ok(budget >= 30000, "two fragment-times plus slack is the point");
});

test("a fast line is not made to wait", () => {
  const slow = ORCH.startupBudgetMs({
    bitrate: 9000000, fragSeconds: 12, bandwidthBps: 3000000 });
  const fast = ORCH.startupBudgetMs({
    bitrate: 9000000, fragSeconds: 12, bandwidthBps: 30000000 });
  assert.ok(fast < slow, "a faster measurement must shorten the budget");
  assert.equal(fast, 15000, "and never go below the floor");
});

test("the budget is capped and needs both numbers", () => {
  assert.equal(ORCH.startupBudgetMs({}), 15000);
  assert.equal(ORCH.startupBudgetMs({ bitrate: 9000000, fragSeconds: 20,
    bandwidthBps: 100000 }), 60000);
  assert.equal(ORCH.startupBudgetMs({ bitrate: 9000000, fragSeconds: 20,
    bandwidthBps: 100000, capMs: 90000 }), 90000);
});

test("samples are kept in memory, not only in localStorage", () => {
  // the session-long n=0 came from a store fed only by completed
  // fragments and only readable from storage
  assert.match(main, /let bwMemorySamples = \[\];/);
  assert.match(main, /const mem = bwMemorySamples\.filter/);
  assert.match(main, /if \(mem\.length\) return mem;/);
  assert.match(main, /src=\$\{raw\.length \? \(bwMemorySamples\.length \? "memory" : "storage"\) : "none"\}/);
});

test("a store that cannot persist says so", () => {
  const i = main.indexOf("const rememberBandwidth = (bps, src = \"measured\", opts = {})");
  assert.ok(i > 0);
  const fn = main.slice(i, i + 1200);
  assert.match(fn, /let persisted = 1;/);
  assert.match(fn, /catch \{ persisted = 0; \}/);
  assert.match(fn, /persisted=\$\{persisted\}/);
});

test("the first transfer measured is the level playlist", () => {
  assert.match(main, /window\.Hls\.Events\.LEVEL_LOADED/);
  const i = main.indexOf("bw-measure src=level");
  assert.ok(i > 0, "no playlist measurement");
  const fn = main.slice(i - 500, i + 500);
  assert.match(fn, /rememberBandwidth\(kbps \* 1000, "playlist", \{ weak: true \}\)/);
});

test("a playlist sample can never outrank a fragment sample", () => {
  assert.match(main, /const BW_WEAK_CAP_BPS = 2000000;/);
  const i = main.indexOf("const bwSeedPool");
  const fn = main.slice(i, i + 500);
  assert.match(fn, /const strong = list\.filter\(\(s\) => !s\.weak\);/);
  assert.match(fn, /if \(strong\.length\) return strong;/);
  assert.match(fn, /Math\.min\(Number\(s\.bps\) \|\| 0, BW_WEAK_CAP_BPS\)/);
});

test("the fragment timeout comes from our measurement, not hls.js's guess", () => {
  const i = main.indexOf("const retuneHlsTimeouts = () => {");
  const fn = main.slice(i, i + 1200);
  assert.match(fn, /bandwidthBps: rememberedBandwidth\(\)/);
  // hls.js's estimate may only be a fallback when we have nothing
  const use = fn.indexOf("bandwidthBps: rememberedBandwidth()");
  const fallback = fn.indexOf("Number(hls.bandwidthEstimate)");
  assert.ok(fallback < 0 || fallback > use, "the estimate is consulted first");
  // and it is re-derived when a fragment changes the measurement.
  // v1.8.79: assert the CALL, not the version tag on the comment beside
  // it - pinning source text is what made this test fail when the tag
  // moved, while the behaviour it guards was present and correct.
  const frag = main.indexOf("retuneHlsTimeouts();");
  assert.ok(frag > 0, "the timeout is not re-derived after a fragment");
});

test("the measured budget reaches the startup stall window", () => {
  const i = main.indexOf("const stallMs = (phase) => {");
  assert.ok(i > 0, "stallMs is not a block");
  const fn = main.slice(i, i + 2400);
  // v1.8.80 supersedes the startup-only gate: the measured budget now
  // applies to both phases, because a repeated provider's 2500ms window
  // killed an attempt that had already produced a frame.
  assert.match(fn, /if \(Number\(opts\.firstFragBudgetMs\) > 0\)/);
  assert.match(fn, /return Math\.max\(base, Number\(opts\.firstFragBudgetMs\)\);/);
  assert.match(main, /opts\.firstFragBudgetMs = budget;/);
});

test("the read is logged where it is evidence, not on every comparison", () => {
  assert.match(main, /const rememberedBandwidth = \(opts = \{\}\) => \{/);
  assert.match(main, /if \(opts\.log\)/);
  assert.match(main, /const knownBw = rememberedBandwidth\(\{ log: true \}\);/);
});
