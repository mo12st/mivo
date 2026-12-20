// v1.8.127: attack rule 3 (<=3s cold) + rule 1/6 partials.
// Verified-clean stream commits immediately; unknown keeps reserve
// wait; dirty keeps waiting for clean. Vidrift/Miruro families are
// evidence-clean; viewer verdict and dirty words override.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const R = require("../src/ranking.js");
const O = require("../src/orchestrator.js");
const main = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8")
  .replace(/\r\n/g, "\n");

test("rule3: verified-clean in hand commits immediately, even at 300ms", () => {
  const p = O.startDeadlinePlan({ elapsedMs: 300, stage: "discoveryStart",
    haveStream: true, haveCleanStream: true,
    haveVerifiedCleanStream: true, remainingCandidates: 9 });
  assert.equal(p.action, "commit-now");
  assert.equal(p.why, "verified-clean-fast-commit");
});
test("rule3: unknown-only hand still waits out the reserve", () => {
  const p = O.startDeadlinePlan({ elapsedMs: 300, stage: "discoveryStart",
    haveStream: true, haveCleanStream: true,
    haveVerifiedCleanStream: false, remainingCandidates: 9 });
  assert.equal(p.action, "continue");
  const at = O.startDeadlinePlan({ elapsedMs: 1500, stage: "discoveryStart",
    haveStream: true, haveCleanStream: true,
    haveVerifiedCleanStream: false, remainingCandidates: 9 });
  assert.equal(at.action, "commit-now");
});
test("rule1/3: dirty-only never fast-commits", () => {
  const p = O.startDeadlinePlan({ elapsedMs: 300, stage: "discoveryStart",
    haveStream: true, haveCleanStream: false,
    haveVerifiedCleanStream: false, remainingCandidates: 9 });
  assert.notEqual(p.action, "commit-now");
});
test("rule1: Vidrift and Miruro families are evidence-clean", () => {
  assert.equal(R.cleanlinessOf({ source: "Vidrift", url: "https://vidrift.net/x.m3u8" }), "clean");
  assert.equal(R.cleanlinessOf({ url: "https://embed.vidrift.net/x.m3u8" }), "clean");
  assert.equal(R.cleanlinessOf({ source: "Miruro", url: "https://miruro.tv/x.m3u8" }), "clean");
});
test("rule1: dirty words and viewer verdict override family clean", () => {
  assert.equal(R.cleanlinessOf({ source: "Miruro", label: "hardsub" }), "dirty");
  assert.equal(R.cleanlinessOf({ source: "Vidrift", cleanliness: "dirty" }), "dirty");
  assert.equal(R.cleanlinessOf({ source: "SFlix", label: "1080p" }), "unknown");
});
test("rule3: main passes verified-clean and focus dwell is short", () => {
  assert.ok(main.includes("haveVerifiedCleanStream: live.some"));
  assert.ok(main.includes('ev.type === "focusin" ? 250 : 600'));
});
test("rule6: HLS dub track selection by language", () => {
  const tracks = [{ lang: "ja", name: "Japanese" },
    { lang: "en", name: "English" }, { lang: "fr", name: "French" }];
  assert.equal(O.audioTrackIndexForLang(tracks, "en"), 1);
  assert.equal(O.audioTrackIndexForLang(tracks, "fr"), 2);
});
