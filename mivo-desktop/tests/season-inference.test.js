// The shape he photographed: Re: Zero S3E16 open, the episode list
// under it reading "Season 3 · 1 episode" beside a Season 4 tab.
// Numbered seasons plus a flat source that carries no season at all,
// sixteen episodes parked in the unknown bucket.
const test = require("node:test");
const assert = require("node:assert");
const O = require("../src/orchestrator.js");

const ep = (season, episode) => ({ season, episode, name: `ep ${episode}` });

test("unnumbered episodes are placed in the season that can hold them", () => {
  const episodes = [
    ...Array.from({ length: 12 }, (_, i) => ep(1, i + 1)),
    ...Array.from({ length: 12 }, (_, i) => ep(2, i + 1)),
    ep(3, 16),
    ...Array.from({ length: 16 }, (_, i) => ep(0, i + 1)),
  ];
  const r = O.assignUnnumberedSeasons(episodes);
  const bySeason = new Map();
  for (const e of r.episodes)
    bySeason.set(e.season, (bySeason.get(e.season) || 0) + 1);
  assert.equal(bySeason.get(0) || 0, 0, "nothing left in the unknown bucket");
  assert.equal(bySeason.get(3), 16, "season 3 holds its own sixteen");
  assert.equal(bySeason.get(1), 12);
  assert.equal(bySeason.get(2), 12);
  assert.equal(r.remaining, 0);
  assert.ok(r.moved >= 15, `moved ${r.moved}`);
  // Every placement says what it inferred and from what.
  assert.match(r.log, /adjacency=\d+->3|shortest-season=\d+->3/);
  // The panel's own count, which is what he read on screen.
  assert.equal(r.episodes.filter((e) => e.season === 3).length, 16);
});

test("adjacency decides when exactly one season can hold the episode", () => {
  const episodes = [ep(1, 1), ep(1, 2), ep(2, 5), ep(2, 6), ep(0, 4)];
  const r = O.assignUnnumberedSeasons(episodes);
  const placed = r.episodes.find((e) => e.episode === 4 && e.season >= 1);
  assert.ok(placed, "the loose episode is placed");
  assert.equal(placed.season, 2, "only season 2 has a neighbour for it");
});

test("a lone ambiguous episode is left as a special rather than guessed", () => {
  const episodes = [ep(1, 1), ep(1, 2), ep(2, 1), ep(2, 2), ep(0, 3)];
  const r = O.assignUnnumberedSeasons(episodes);
  assert.ok(r.episodes.find((e) => e.episode === 3 && e.season === 0),
    "both seasons fit, so nothing is invented");
});

test("a current season wins the undecidable ones", () => {
  const episodes = [ep(1, 1), ep(2, 1), ep(2, 2), ep(0, 9), ep(0, 10)];
  const r = O.assignUnnumberedSeasons(episodes, { currentSeason: 2 });
  assert.equal(r.episodes.filter((e) => e.season === 2).length, 4);
});

test("a bulk of unassigned episodes is reported as a merge failure", () => {
  const bulk = O.unassignedBulkLine({ episodes: [
    ep(1, 1), ep(0, 2), ep(0, 3), ep(0, 4), ep(0, 5)] });
  assert.match(String(bulk), /ep-season-bulk unassigned=4 of=5/);
  assert.equal(O.unassignedBulkLine({ episodes: [ep(1, 1), ep(1, 2)] }), null);
});

// Jujutsu Kaisen's real payload shape from Cinemeta: 67 videos, and the
// season arriving as a string. Every tab must still show its season.
test("string seasons still land under their numeric season", () => {
  const raw = [];
  const push = (s, n) => { for (let i = 1; i <= n; i++) raw.push({ season: String(s), episode: String(i) }); };
  push(1, 24); push(2, 23); push(3, 12); push(4, 1); push(0, 7);
  const r = O.assignUnnumberedSeasons(raw);
  const by = new Map();
  for (const e of r.episodes) by.set(e.season, (by.get(e.season) || 0) + 1);
  assert.equal(by.get(1), 24, "season 1 keeps its twenty-four");
  assert.equal(by.get(2), 23);
  assert.equal(by.get(3), 12);
  assert.equal(by.get(4), 1);
  assert.equal(by.get(0), 7, "a handful of specials stays specials");
  assert.ok(r.episodes.every((e) => typeof e.season === "number"),
    "every season is a number on the way out");
});
