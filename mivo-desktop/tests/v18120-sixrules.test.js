// v1.8.120 six-rules retest: frame-proven watermarks classify dirty.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const R = require("../src/ranking.js");
const O = require("../src/orchestrator.js");

test("rule1: LATANIME watermark (his Ranma frame) is dirty", () => {
  assert.equal(R.cleanlinessOf({ label: "Ranma LATANIME.ORG" }), "dirty");
  assert.equal(R.cleanlinessOf({ source: "latanime" }), "dirty");
});
test("rule1: animeultima watermark (AnimeGG frames) is dirty", () => {
  assert.equal(R.cleanlinessOf({ label: "ep1 animeultima" }), "dirty");
});
test("rule1: brand tokens recognise both marks in file slugs", () => {
  assert.ok(O.brandTokensIn("Ranma.2024.S03E01.LATANIME.mp4").includes("latanime"));
  assert.ok(O.brandTokensIn("frieren-ep1-animeultima.mkv").includes("animeultima"));
  assert.deepEqual(O.brandTokensIn("Frieren.S01E01.1080p.mkv"), []);
});
test("rule1: ordinary foreign candidate stays unknown, not dirty", () => {
  assert.equal(R.cleanlinessOf({ source: "Miruro", label: "1080p" }), "unknown");
});
