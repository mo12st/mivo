// Overgeared Could-not-play (1.8.139, clean Windows CI):
// extractFail=22 extractOk=0. Cause 1: one-word title has no
// coreTitle, so card-metadata words (ONA / Episodes / TV / slug
// hash) in the result killed the correct work with -Infinity.
// Metadata is not a subtitle; real derived-work words still reject.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const ORCH = require("../src/orchestrator.js");
const S1E1 = { anime: true, season: 1, episode: 1 };

test("Overgeared: card metadata does not kill the right work", () => {
  for (const got of ["Overgeared", "Overgeared ONA",
    "Overgeared ONA Episodes 12", "Overgeared TV Episodes",
    "overgeared-a487c Episode 1", "Overgeared Episode 1"]) {
    assert.ok(ORCH.resultMatchScore(["Overgeared"], [got], S1E1) >= 4,
      got);
  }
});

test("Fool Night: same metadata pattern passes", () => {
  assert.ok(ORCH.resultMatchScore(["Fool Night"],
    ["Fool Night TV Episodes"], S1E1) >= 4);
});

test("derived/subtitle variants still rejected", () => {
  assert.equal(ORCH.resultMatchScore(["Overgeared"],
    ["Overgeared Legend of Crimson Episode 1"], S1E1), -Infinity);
  assert.equal(ORCH.resultMatchScore(["Solo Leveling"],
    ["Solo Leveling ReAwakening Episode 1"], S1E1), -Infinity);
  assert.equal(ORCH.resultMatchScore(["Konosuba"],
    ["Konosuba Legend of Crimson Episode 1"], S1E1), -Infinity);
  // Steel Ball Run hunt must not accept the plain parent / part 4.
  assert.equal(ORCH.resultMatchScore(
    ["JoJo's Bizarre Adventure: Steel Ball Run"],
    ["JoJo's Bizarre Adventure Diamond is Unbreakable Episode 1"],
    S1E1), -Infinity);
});
