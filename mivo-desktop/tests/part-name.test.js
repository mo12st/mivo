// His season page: Blue Box season 2, and the header read "DERIVED WORK /
// Déjà Vu / Sequel to Season 1 · Derived from Blue Box". "Déjà Vu" is
// that season's first EPISODE title, not a part name - the page took any
// non-generic first-episode title as the part's name, and learnPartName
// then persisted it, so an ordinary sequel season was presented as a
// derived work.
//
// The real case it exists for is Cinemeta filing a part's name as the
// first episode ("STEEL BALL RUN"), which is shouted. So a first-episode
// title may name the page only when it reads like a part name, and a
// stored bad value is dropped on read instead of being repeated.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const ORCH = require(path.join(root, "src", "orchestrator.js"));
const main = fs.readFileSync(path.join(root, "src", "main.js"), "utf8")
  .replace(/\r\n/g, "\n");

test("an ordinary episode title does not read as a part name", () => {
  // The string can still be read out of the episode (a page may show it
  // as the episode title), but it is not evidence of a work's name.
  assert.equal(ORCH.partNameFromEpisode("Déjà Vu", "Blue Box"), "Déjà Vu");
  assert.equal(ORCH.looksLikePartName("Déjà Vu"), false);
  assert.equal(ORCH.looksLikePartName("A Sudden Storm of Love"), false);
  assert.equal(ORCH.looksLikePartName("Episode 1"), false);
});

test("the real part-name cases still read as part names", () => {
  assert.equal(ORCH.looksLikePartName("STEEL BALL RUN"), true);
  // Trust is judged on the raw title the source wrote; the title-cased
  // form the page shows is a display transform, not the evidence.
  assert.equal(ORCH.looksLikePartName("Steel Ball Run"), false);
  assert.equal(ORCH.looksLikePartName("Part 6: Stone Ocean"), true);
  assert.equal(ORCH.looksLikePartName("Saga of the Sun"), true);
  assert.equal(ORCH.partNameFromEpisode("STEEL BALL RUN",
    "JoJo's Bizarre Adventure"), "Steel Ball Run");
});

test("a stored name is dropped when it is only that season's first episode title", () => {
  assert.equal(ORCH.seasonNameUsable("Déjà Vu", "Déjà Vu"), false);
  // A catalogue season name that is not the episode's title stands.
  assert.equal(ORCH.seasonNameUsable("Phantom Blood", "Déjà Vu"), true);
  assert.equal(ORCH.seasonNameUsable("Season 2", "Déjà Vu"), true);
  // A shouted first-episode title is the part's own name, kept.
  assert.equal(ORCH.seasonNameUsable("STEEL BALL RUN", "STEEL BALL RUN"), true);
});

test("the page uses a first-episode name only when it reads as a part name", () => {
  const at = main.indexOf("const epPartName = ORCH?.partNameFromEpisode");
  assert.ok(at > 0, "the season page lost its part-name fallback");
  const around = main.slice(at, at + 1200);
  assert.match(around, /ORCH\.looksLikePartName\(firstEpName\)/);
  assert.match(around, /const partName = \(storedNameUsable \? meta\.name : null\) \|\| trustedEpPart/);
  assert.match(around, /learnPartName\(item, season, partName, st\.eps\)/);
});

test("learning marks provenance and refuses a name that is only the episode title", () => {
  const at = main.indexOf("async function learnPartName(");
  assert.ok(at > 0);
  const body = main.slice(at, at + 1600);
  assert.match(body, /row\.learnedFrom = "episode"/);
  assert.match(body, /seasonNameUsable\(hit\.name, name\)/);
});

test("the page stops using a bad stored name and drops it", () => {
  assert.match(main, /const storedNameUsable = meta\?\.name/);
  assert.match(main, /forgetSeasonName\(item, season\)/);
  const forget = main.indexOf("function forgetSeasonName(");
  assert.ok(forget > 0, "the stored bad name has no way to be dropped");
  const fb = main.slice(forget, forget + 700);
  assert.match(fb, /row\.name = null/);
  assert.match(fb, /localStorage\.setItem\("mivo-season-index"/);
});
