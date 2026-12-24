// The seed must survive a play that could not measure (v1.8.72).
//
// His 1.8.70 log, 02:26-02:30: every play seeded at 400kbps, the clamp
// floor, at 02:28:08, 02:28:54 and 02:29:45 - while the fragments the
// same sessions loaded measured impliedKbps=2689, 9668 and 7092. The
// stored value was therefore either not written or written as the seed
// itself, and the only writer that could do that was the estimate
// fallback: hls.js's bandwidth estimate STARTS at the seed we pass in,
// so storing it wrote the floor back for the next play.
//
// The record is now a short history of measurements, the seed is their
// median, and nothing but a real fragment is ever written.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const ORCH = require("../src/orchestrator.js");
const main = fs.readFileSync(path.join(__dirname, "..", "src", "main.js"), "utf8")
  .replace(/\r\n/g, "\n");

const NOW = 1_800_000_000_000;

test("a measurement inside the window is kept", () => {
  const list = ORCH.bwSamplePush([], 2_689_000, NOW);
  assert.equal(list.length, 1);
  assert.equal(list[0].bps, 2_689_000);
});

test("a value outside the plausible range is refused", () => {
  assert.equal(ORCH.bwSamplePush([], 1_000, NOW).length, 0); // 1kbps
  assert.equal(ORCH.bwSamplePush([], 400_000_000_000, NOW).length, 0); // 400Gbps
});

test("samples older than the window drop out", () => {
  const old = [{ bps: 9_000_000, at: NOW - 7 * 3600 * 1000 }];
  const list = ORCH.bwSamplePush(old, 2_000_000, NOW);
  assert.equal(list.length, 1);
  assert.equal(list[0].bps, 2_000_000);
});

test("only the last five samples are kept", () => {
  let list = [];
  for (let i = 1; i <= 8; i++) list = ORCH.bwSamplePush(list, i * 1_000_000, NOW + i);
  assert.equal(list.length, 5);
  assert.equal(list.at(-1).bps, 8_000_000);
});

test("the median outvotes one bad sample", () => {
  // his three readings, in the order the log printed them
  const list = [
    { bps: 2_689_000, at: NOW },
    { bps: 9_668_000, at: NOW + 1 },
    { bps: 7_092_000, at: NOW + 2 },
  ];
  assert.equal(ORCH.bwSampleMedian(list), 7_092_000);
  assert.equal(ORCH.bwSampleMedian([]), 0);
  assert.equal(ORCH.bwSampleMedian([{ bps: 4_000_000, at: NOW }]), 4_000_000);
  assert.equal(ORCH.bwSampleMedian([
    { bps: 2_000_000, at: NOW }, { bps: 4_000_000, at: NOW + 1 }]), 3_000_000);
});

test("his three readings now seed above the floor, not at it", () => {
  const med = ORCH.bwSampleMedian([
    { bps: 2_689_000, at: NOW },
    { bps: 9_668_000, at: NOW + 1 },
    { bps: 7_092_000, at: NOW + 2 },
  ]);
  const seed = ORCH.startSeedBps(med);
  // v1.8.83 (audit D8) supersedes the quarter: the divisor is 1.5, so a
  // 7.092Mbps median seeds at 4Mbps (the clamp) rather than 1.77Mbps.
  assert.equal(seed, 4_000_000);
  assert.ok(seed > 700_000, "still above the clamp floor");
});

test("one floor-valued sample cannot pin the next play", () => {
  // the loop he hit: a 400kbps value in the record beside real readings
  const med = ORCH.bwSampleMedian([
    { bps: 400_000, at: NOW },
    { bps: 2_689_000, at: NOW + 1 },
    { bps: 9_668_000, at: NOW + 2 },
  ]);
  // the median of the three is 2.689Mbps; v1.8.83 (D8) divides by 1.5
  assert.equal(ORCH.startSeedBps(med), 1_792_667);
  assert.ok(ORCH.startSeedBps(med) > 700_000);
});

test("the estimate is never stored as a measurement", () => {
  assert.doesNotMatch(main, /rememberBandwidth\(opts\.timing\.bwEstimate\)/,
    "the seed can still be written back as if it were a measurement");
  assert.match(main, /rememberBandwidth\(measured, "measured"\)/);
});

test("the store keeps samples and names itself in the log", () => {
  assert.match(main, /const BW_KEY = "mivo\.bw\.v1";/);
  // v1.8.78 supersedes the shape: the push feeds the in-memory list,
  // which a failover can still read, and localStorage is written after it.
  assert.match(main, /bwMemorySamples = ORCH\?\.bwSamplePush/);
  assert.match(main, /logEvent\(`bw-store bps=\$\{v\} src=\$\{src\}/);
  assert.match(main, /logEvent\(`bw-read bps=\$\{med\} n=\$\{raw\.length\}`/);
  // a legacy {bps, at} record still reads back as one sample
  assert.match(main, /\{ bps: Number\(v\.bps\), at: Number\(v\.at\) \|\| 0 \}/);
});

test("the seed logs where it came from at the moment it is chosen", () => {
  const i = main.indexOf("bw-seed bps=");
  assert.ok(i > 0);
  const fn = main.slice(i, i + 400);
  // v1.8.148: the source is a value, and the seed prints it as seed_source.
  assert.match(fn, /from=\$\{seedSource\}/);
  // and it sits in the player setup, before the engine is built
  const attach = main.indexOf("const attachHls = () => {");
  const engine = main.indexOf("hls = new window.Hls({");
  assert.ok(attach < i && i < engine);
});

test("a re-offer is tracked per provider, not as one slot", () => {
  const i = main.indexOf("const prevOffer = playCtx.lastResortOffers.get(provKey)");
  assert.ok(i > 0, "no per-provider offer record");
  const fn = main.slice(i - 200, i + 3800);
  assert.match(fn, /playCtx\.lastResortOffers\.get\(provKey\)/);
  // v1.8.73 supersedes the record: it is {at, live}, so a duplicate offer
  // can be told apart from a repeat after a failure.
  assert.match(fn, /playCtx\.lastResortOffers\.set\(provKey, \{ at: Date\.now\(\), live: true,/);
  assert.match(main, /play-last-resort-loop/);
});

test("an error names the line it came from", () => {
  const i = main.indexOf("const errorDiagnostic = (kind, err) => {");
  assert.ok(i > 0);
  const fn = main.slice(i, i + 900);
  assert.match(fn, /main\\?\.js|orchestrator/);
  assert.match(fn, /logEvent\(`\$\{kind\}-at \$\{frame/);
});

test("the hub guard no longer lets a null box through", () => {
  // a hub present without its own box left box null, and the paint threw
  assert.doesNotMatch(main, /\(!box && !\$\("#anime-hub"\)\)/);
  for (const id of ["anime-rows", "anime-seasonal", "anime-discovery"]) {
    const i = main.indexOf(`const box = $("#${id}");`);
    assert.ok(i > 0, `${id} loader missing`);
    const guard = main.slice(i, i + 600);
    assert.match(guard, /if \(\(!box && !animeHubOn\(\)\) \|\|/, `${id} hub guard`);
  }
});
