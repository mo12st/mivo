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
  assert.equal(r.moved, 16);
  // Every placement says what it inferred and from what.
  assert.match(r.log, /adjacency=\d+->3|shortest-season=\d+->3/);
  // The panel's own count, which is what he read on screen.
  assert.equal(r.episodes.filter((e) => e.season === 3).length, 16);
});

test("adjacency decides before the shortest season does", () => {
  const episodes = [ep(1, 1), ep(1, 2), ep(2, 1), ep(2, 2), ep(0, 3)];
  const r = O.assignUnnumberedSeasons(episodes);
  const placed = r.episodes.find((e) => e.episode === 3 && e.season >= 1);
  assert.ok(placed, "the loose episode is placed");
  assert.equal(placed.season, 1, "it sits next to 1x02");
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
