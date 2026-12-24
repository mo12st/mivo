// The season page refresh rule (v1.8.64). `openSeasonEntry` used to
// fetch details only when the held episode list was empty, so a short
// list learned once was never corrected: his Stone Ocean page held six
// rows of a 38-episode season (E33-E38, the tail) and the header and
// the rows agreed with each other, because both read the same short
// list. Details are now fetched on open and merged, and the merge can
// only grow a list, never shrink it.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const O = require("../src/orchestrator.js");

const MAIN = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8");
const ep = (season, episode, extra = {}) =>
  ({ id: `x:${season}:${episode}`, season, episode,
    name: `Episode ${episode}`, overview: null, thumbnail_url: null,
    released: null, rating: null, ...extra });

test("a details fetch that holds more rows grows the held list", () => {
  const held = [ep(5, 33, { name: "Gravity of the New Moon", released: "2023-03-04" }),
    ep(5, 34, { name: "C-MOON (1)", released: "2023-03-11" })];
  const incoming = Array.from({ length: 38 }, (_, i) => ep(5, i + 1,
    { name: i + 32 === 33 ? "Gravity of the New Moon" : null,
      released: `2023-01-${String((i % 28) + 1).padStart(2, "0")}` }));
  const merged = O.mergeEpisodeLists(held, incoming);
  assert.equal(merged.length, 38);
  assert.equal(merged[0].episode, 1);
  assert.equal(merged[37].episode, 38);
  // the held copy's own row survives with its fields intact
  const e33 = merged.find((e) => e.episode === 33);
  assert.equal(e33.name, "Gravity of the New Moon");
  assert.equal(e33.released, "2023-03-04");
});

test("a shorter incoming list never shrinks the held one", () => {
  const held = Array.from({ length: 38 }, (_, i) => ep(5, i + 1));
  const incoming = [ep(5, 33), ep(5, 34)];
  assert.equal(O.mergeEpisodeLists(held, incoming).length, 38);
});

test("the held copy wins a field both carry, the incoming copy fills gaps", () => {
  const held = [ep(6, 1, { name: "STEEL BALL RUN", thumbnail_url: null })];
  const incoming = [ep(6, 1, { name: "Episode 1", thumbnail_url: "still.jpg",
    released: "2026-03-19", rating: 8 })];
  const [row] = O.mergeEpisodeLists(held, incoming);
  assert.equal(row.name, "STEEL BALL RUN", "a learned name is not replaced");
  assert.equal(row.thumbnail_url, "still.jpg", "a missing still is filled");
  assert.equal(row.released, "2026-03-19");
  assert.equal(row.rating, 8);
});

test("rows are unique per season and episode, and ordered", () => {
  const merged = O.mergeEpisodeLists(
    [ep(5, 34), ep(5, 33), ep(0, 2), ep(6, 1)],
    [ep(5, 33, { name: "dup" }), ep(5, 35)]);
  assert.deepEqual(merged.map((e) => `${e.season}:${e.episode}`),
    ["0:2", "5:33", "5:34", "5:35", "6:1"]);
  assert.equal(merged.find((e) => e.season === 5 && e.episode === 33).name,
    "Episode 33");
});

test("a malformed row is dropped rather than crashing the page", () => {
  const merged = O.mergeEpisodeLists(
    [null, { season: 5 }, { season: 5, episode: 0 }, ep(5, 1)],
    [undefined, ep(5, 2)]);
  assert.deepEqual(merged.map((e) => e.episode), [1, 2]);
  assert.deepEqual(O.mergeEpisodeLists(null, null), []);
});

test("the season page always fetches details and merges them", () => {
  const start = MAIN.indexOf("async function openSeasonEntry(");
  const body = MAIN.slice(start, MAIN.indexOf("async function playSeasonEntry("));
  assert.ok(!/if \(!item\.episodes\?\.length\)/.test(body),
    "the empty-list gate that let a short list stick must be gone");
  assert.match(body, /const det = await catalogDetails\(\{ id, mediaType: "series" \}\);/);
  assert.match(body, /ORCH\.mergeEpisodeLists\(item\.episodes, det\.episodes\)/);
  assert.match(body, /item = \{ \.\.\.item, \.\.\.det, episodes: merged \};/);
  assert.match(body, /const cat = allItems\.find\(\(i\) => i\.id === item\.id\);/);
  assert.match(body, /if \(cat\) cat\.episodes = merged;/);
  // a failed fetch keeps what we hold instead of blanking the page
  assert.match(body, /catch \{ \/\* keep what we hold/);
  // the season index is still recorded from the merged list
  assert.ok(body.indexOf("recordSeasonIndex(item)") > body.indexOf("episodes: merged"));
});

test("the merge is exported on the orchestrator API", () => {
  assert.equal(typeof O.mergeEpisodeLists, "function");
});
