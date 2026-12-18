// v1.8.47: start fast, climb once, and never look like a search.
//
// Three things his log and his words asked for:
//  1. the first fragment must be small, because that is the whole cost
//     of the first frame (5.07MB at 1080p/10s is 16.7s at 3 Mbps, 906KB
//     at 480p is 2.8s), so the starting rendition is chosen from the
//     bandwidth the last play measured instead of a fixed 800 kbps seed;
//  2. a remembered source must skip the search, not merely rank first
//     inside a hunt that still runs;
//  3. the player must not report that it is searching - poster in place,
//     no spinner, no "finding the best quality", no counter.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const O = require("../src/orchestrator.js");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");
const css = read("src/styles.css");
const i18n = require("../src/i18n.js");

const LEVELS = [{ bitrate: 246000 }, { bitrate: 836000 },
  { bitrate: 2149000 }, { bitrate: 6221000 }];
// What hls.js does with the seed: highest level whose bitrate fits
// inside estimate * abrBandWidthFactor (0.8).
const levelFor = (seed) => LEVELS.reduce((a, l, i) =>
  (l.bitrate <= seed * 0.8 ? i : a), 0);

// ---------- the starting rendition ----------
test("an unmeasured line starts on the small end", () => {
  const seed = O.startBudgetEstimate(0);
  assert.equal(seed, 500000);
  assert.equal(levelFor(seed), 0);
});

test("a 3 Mbps line starts on 480p, not on 1080p", () => {
  // 5.07MB of 1080p is 16.7s there; 906KB of 480p is 2.8s.
  assert.equal(levelFor(O.startBudgetEstimate(3e6)), 1);
});

test("a fast line is not made worse by starting low", () => {
  // 20 Mbps: the seed clears the 1080p rendition, so nothing is
  // downgraded for a fragment that would have arrived in a second.
  assert.equal(levelFor(O.startBudgetEstimate(20e6)), 3);
  assert.equal(levelFor(O.startBudgetEstimate(10e6)), 2);
});

test("the seed never runs away or drops below the smallest rendition", () => {
  assert.ok(O.startBudgetEstimate(1e9) <= 8000000);
  assert.ok(O.startBudgetEstimate(1000) >= 250000);
});

test("the climb jumps to what the line supports, once", () => {
  assert.equal(O.climbLevel(LEVELS, 3e6), 2);   // 720p
  assert.equal(O.climbLevel(LEVELS, 20e6), 3);  // 1080p
  assert.equal(O.climbLevel(LEVELS, 0), -1);    // nothing measured yet
  assert.equal(O.climbLevel([], 3e6), -1);
  assert.equal(O.climbLevel([{ bitrate: 9000000 }], 3e6), -1); // nothing fits
});

test("the player seeds hls from the measured bandwidth and jumps once", () => {
  assert.match(main, /abrEwmaDefaultEstimate: startSeed,/);
  // v1.8.68 superseded this: the remembered value is a measurement now
  // and it seeds at a quarter of itself (ORCH.startSeedBps), because
  // seeding the measured 11Mbps picked the 9-13Mbps rendition whose
  // fragments take 15s to arrive. startBudgetEstimate survives only as
  // the no-measurement default.
  // v1.8.83 (D8) supersedes the bare call: a weak-only pool passes a
  // wider divisor and its own floor
  assert.match(main, /ORCH\.startSeedBps\(knownBw,/);
  assert.match(main, /ORCH\.startBudgetEstimate\(0\)/);
  assert.match(main, /hls\.nextLevel = target;/);
  // Back to auto after the jump, so ABR owns the level again.
  assert.match(main, /if \(climbed\) \{ climbed = false; try \{ hls\.nextLevel = -1;/);
  // A pinned quality is the user's choice and is never overridden.
  // v1.8.79 supersedes the reading: the climb is gated on the shared
  // isAutoQuality(), so an empty stored value still counts as Auto.
  assert.match(main, /if \(isAutoQuality\(\) && !climbed\)/);
});

test("the measured bandwidth is remembered for the next play", () => {
  assert.match(main, /const BW_KEY = "mivo\.bw\.v1";/);
  // v1.8.68: what gets remembered is the fragment's own throughput, not
  // hls.js's EWMA (which starts at our seed and moves slowly), and it
  // ages out in hours rather than a month.
  // v1.8.72 supersedes the shape: the write is tagged as a measurement and
  // the six-hour window moved into bwSampleList/BW_WINDOW_MS, because the
  // record is now a short history instead of one number.
  assert.match(main, /rememberBandwidth\(measured, "measured"\);/);
  assert.match(main, /const BW_WINDOW_MS = 6 \* 3600 \* 1000;/);
});

// ---------- the three log fields ----------
test("the log carries the bandwidth and the first fragment", () => {
  assert.match(main, /opts\.timing\.firstFragBytes = d\?\.payload\?\.byteLength/);
  assert.match(main, /opts\.timing\.firstFragDur = Number\(d\?\.frag\?\.duration\)/);
  assert.match(main, /opts\.timing\.bwEstimate = Math\.round\(hls\?\.bandwidthEstimate/);
  assert.match(main, /bw=\$\{Math\.round\(lastTtff\.bwEstimate \/ 1000\)\}kbps/);
  assert.match(main, /frag=\$\{Math\.round\(lastTtff\.firstFragBytes \/ 1024\)\}KB/);
});

// ---------- the remembered source skips the search ----------
test("a remembered source is replayed before any hunt starts", () => {
  assert.match(main, /const rememberedCandidate = \(item, episode\) => \{/);
  assert.match(main, /const REMEMBERED_MAX_AGE = 12 \* 3600 \* 1000;/);
  const at = main.indexOf("const rememberedCand = rememberedCandidate(item, episode);");
  const shell = main.indexOf("// v1.8.75: one calm shape.");
  assert.ok(at > 0 && shell > at, "the replay must come before the cold-hunt shell");
  // It plays immediately and lets the hunt fill in behind it.
  assert.match(main, /timing\.source = "remembered";/);
  assert.match(main, /playCandidate\(0, \{ \.\.\.opts, mode, internal: !!opts\.internal \}\);\n    if \(invoke\)\n      collectCandidates\(item, episode,\n        \{ background: true, playToken: token \}\)/);
});

test("the entry keeps enough to replay it, and old entries still load", () => {
  const e = O.rememberedSourceEntry({ url: "https://x/y", host: "x",
    provider: "P", at: 1, rawUrl: "https://cdn/z.m3u8", kind: "direct", quality: 1080 });
  assert.equal(e.rawUrl, "https://cdn/z.m3u8");
  assert.equal(e.kind, "direct");
  assert.equal(e.quality, 1080);
  const old = O.rememberedSourceEntry({ url: "https://x/y", host: "x", at: 1 });
  assert.equal(old.rawUrl, "");
  assert.equal(old.kind, "");
});

test("the winner's kind and quality are stored with it", () => {
  assert.match(main, /function rememberSource\(item, episode, url, provider, rawUrl, cand\)/);
  assert.match(main, /kind: cand\?\.kind \|\| prev\?\.kind \|\| "direct",/);
  assert.match(main, /candidateRaw\(win\)\.url : "", win\);/);
});

// ---------- it must not look like a search ----------
test("the cold shell has no spinner, no searching text, no counter", () => {
  // v1.8.75: the frame is built by one helper, used by the hunt shell,
  // the video shell and the failure - so there is only one shell to test.
  const shell = main.slice(
    main.indexOf("function playerShellHtml(item, episode)"),
    main.indexOf("function warmShell(item, episode, mode)"));
  assert.ok(!/class="spin"/.test(shell), "spinner is back in the shell");
  assert.ok(!/class="ldb"/.test(shell), "the indeterminate bar is back");
  assert.ok(!/t\("findingBest"\)/.test(shell), "the search line is back");
  assert.ok(!/findingProgress/.test(shell), "the counter is back");
  assert.match(shell, /class="pl-start"/);
  assert.match(shell, /class="pl-scrim"/);
  assert.match(shell, /class="pl-hair"/);
  // And the wait says one thing, once, with no numbers in it.
  const wait = main.slice(
    main.indexOf("// v1.8.75: one calm shape."),
    main.indexOf("timing?.mark(\"discoveryStart\");\n  const hunt = invoke"));
  assert.match(wait, /playerStillStarting/);
  assert.doesNotMatch(wait, /findingProgress|\$\{n\}|\$\{sec\}/);
});

test("the wait reads as the player starting, not as a search", () => {
  assert.match(css, /\.pl-start\{/);
  assert.match(css, /\.pl-hair>i\{/);
  assert.match(css, /\.pl-note\{/);
  assert.ok(i18n.STR.en.playerStillStarting);
  assert.ok(i18n.STR.ar.playerStillStarting);
  // Only a wait past three seconds says anything at all.
  assert.match(main, /\(Number\(ms\) \|\| 0\) > 3000 && note\.hidden/);
});
