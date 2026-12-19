// v1.7.1: every named JoJo part separates (not only Stone Ocean),
// one back button, buzz-style race extraction for servers.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const O = require("../src/orchestrator.js");
const main = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8");
const rust = fs.readFileSync(
  path.join(__dirname, "../src-tauri/src/lib.rs"), "utf8");

const jojo = { id: "tt2359704", title: "JoJo's Bizarre Adventure",
  media_type: "series", poster_url: "parent.jpg",
  backdrop_url: "parent-bg.jpg", trailer_youtube_id: "parentTr",
  overview: "parent story" };
// TVMaze live shape: every season named with its own poster, no
// summaries; only Stone Ocean had a proven own trailer.
const index = { tt2359704: [
  { season: 1, count: 26, poster: "p1.jpg", name: "Phantom Blood & Battle Tendency" },
  { season: 2, count: 48, poster: "p2.jpg", name: "Stardust Crusaders" },
  { season: 3, count: 39, poster: "p3.jpg", name: "Diamond Is Unbreakable" },
  { season: 4, count: 39, poster: "p4.jpg", name: "Golden Wind" },
  { season: 5, count: 38, poster: "p5.jpg", name: "Stone Ocean", trailer: "soTr" },
] };

test("all named parts separate, not only Stone Ocean", () => {
  const out = O.expandSeasonEntries([jojo], index);
  assert.deepEqual(out.map((i) => i._seasonEntry?.season || 0),
    [0, 2, 3, 4, 5]);
  const golden = out.find((i) => i._seasonEntry?.season === 4);
  assert.equal(golden.title, "Golden Wind");
  assert.equal(golden.poster_url, "p4.jpg");
  // No borrowing: unproven trailer/overview stay empty, not parent's.
  assert.equal(golden.trailer_youtube_id, null);
  assert.equal(golden.overview, null);
  // Season chips navigate each part to its own page.
  const meta = Object.fromEntries(index.tt2359704.map((s) => [s.season, s]));
  const plan = O.seasonSelectorPlan(jojo, [1, 2, 3, 4, 5], meta, "details");
  assert.deepEqual(plan.map((p) => p.derived),
    [false, true, true, true, true]);
  assert.equal(plan[3].name, "Golden Wind");
  // Generic season labels still never split.
  assert.equal(O.isDerivedSeason(jojo,
    { season: 2, name: "Season 2", poster: "x.jpg" }), false);
  assert.equal(O.isDerivedSeason(jojo,
    { season: 2, name: "Golden Wind", poster: "parent.jpg" }), false);
});

test("one back button: top bar only, no in-page duplicates", () => {
  assert.ok(main.includes('<button class="ib" data-a="back"'));
  assert.ok(!main.includes('<div class="dtop"><button class="btn s sm" data-a="back">'));
  assert.ok(!main.includes('<button class="btn s sm" data-a="pclose">'));
  // v1.8.101: the season page's second Back is gone too — the
  // global top-bar Back is the only one, everywhere.
  assert.ok(!main.includes('data-a="season-back"'));
});

test("buzz race extraction wired for server pages", () => {
  assert.ok(rust.includes("fn buzz_refs"));
  assert.ok(rust.includes("extract_buzz_race(&body, url, internal)"));
  assert.ok(rust.includes("a=race&refs="));
  // Anime part trailers are often PVs, not "trailer" wording.
  assert.ok(rust.includes("promotional video"));
});
