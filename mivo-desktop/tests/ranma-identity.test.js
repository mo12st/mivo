// His Ranma ½ frame: the 1989 series, S1E3, and the player ran the 2024
// remake. The identity model is title words + season + episode, and its
// year gate read one string at a time, so a card titled "Ranma 1/2"
// whose url says ranma-2024-2559 scored a perfect 13 for a 1989 request
// - and its stream was in the pool, because the hunt opens the top two
// pages per provider and merges their streams.
//
// These tests run the real resultMatchScore with the real card shapes
// measured from the providers on 2026-12-24.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const ORCH = require(path.join(root, "src", "orchestrator.js"));
const main = fs.readFileSync(path.join(root, "src", "main.js"), "utf8")
  .replace(/\r\n/g, "\n");

const RANMA_1989 = { title: "Ranma ½", year: 1989, media_type: "tv" };
const EP = { year: 1989, anime: true, movie: false, season: 1, episode: 3 };

const score = (cardTitle, cardUrl, opts = EP) =>
  ORCH.resultMatchScore([RANMA_1989.title],
    [cardTitle, ORCH.resultSlugTitle(cardUrl)].filter(Boolean), opts);

test("the remake card no longer passes as the 1989 series", () => {
  // HiAnime, measured today: the remake's card carries no year in its
  // title, only in its url. This is the exact shape that played.
  assert.equal(score("Ranma 1/2", "https://hianime.fm/ranma-2024-2559"), -Infinity);
  assert.equal(score("Ranma ½ (2024) Season 3",
    "https://hianime.fm/ranma-1-2-2024-season-3-10495"), -Infinity);
  assert.equal(score("161 161 161 TV",
    "https://anikoto.cz/watch/ranma-1-2-2024-2nd-season-p2iuu/ep-1"), -Infinity);
});

test("the 1989 card still passes", () => {
  assert.ok(score("Ranma ½", "https://hianime.fm/ranma-3119") >= 4);
  assert.ok(score("Ranma ½", "https://www.animegg.org/series/ranma-12") >= 4);
});

test("a year within a generation is not a different work", () => {
  // A season legitimately names a later year; only a generation away is
  // a remake. 1989 vs 2001 stays, 1989 vs 2024 does not.
  assert.ok(score("Ranma ½ (2001)", "https://x.test/ranma-2001-1") >= 4);
  assert.ok(score("Ranma ½ (1995)", "https://x.test/ranma-1995-1") >= 4);
});

test("a card naming no year at all stays eligible, and that is the known gap", () => {
  // No evidence is not a claim: the provider simply did not say. This is
  // the remaining hole and it is deliberate - rejecting every year-less
  // card would refuse most of the catalogue.
  assert.ok(score("Ranma 1/2", "https://x.test/ranma-12") >= 4);
});

test("a rejection names the card and the year that rejected it", () => {
  const at = main.indexOf("reason=year-mismatch");
  assert.ok(at > 0, "the year rejection is silent again");
  const line = main.slice(Math.max(0, at - 320), at + 160);
  assert.match(line, /got=\$\{gotYears/);
  assert.match(line, /wanted=\$\{item\.year\}/);
});

test("the gate is judged on the whole card, not on one string", () => {
  // The bug's mechanism, kept as a guard: title alone passes, url alone
  // rejects, and the card must take the rejection.
  const titleOnly = ORCH.resultMatchScore([RANMA_1989.title], ["Ranma 1/2"], EP);
  const slugOnly = ORCH.resultMatchScore([RANMA_1989.title], ["ranma 2024 2559"], EP);
  assert.ok(titleOnly >= 4);
  assert.equal(slugOnly, -Infinity);
  assert.equal(score("Ranma 1/2", "https://hianime.fm/ranma-2024-2559"), -Infinity);
});
