// The lane belongs to the title, not to the button that was pressed.
//
// His 1.8.144 log is the failing case this exists for: the home hero's
// Play carried ep=- for a series, so the app hunted film servers for it,
// every one failed, and the anime providers that did answer were found
// 100ms before the app gave up and were never tried.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const O = require("../src/orchestrator.js");
const main = fs.readFileSync(path.join(__dirname, "..", "src", "main.js"), "utf8");

const eps = [{ season: 1, episode: 1 }, { season: 1, episode: 2 },
  { season: 2, episode: 1 }];

test("a series with no episode chosen gets an episode, not the film lane", () => {
  const ep = O.laneEpisode({ media_type: "series", episodes: eps }, null);
  assert.ok(ep, "a series must never fall through to the film lane");
  assert.equal(ep.season, 1);
  assert.equal(ep.episode, 1);
  assert.equal(ep.label, "S1 E1");
});

test("a film stays a film", () => {
  assert.equal(O.laneEpisode({ media_type: "movie", episodes: [] }, null), null);
  assert.equal(O.laneEpisode({ media_type: "movie" }, null), null);
});

test("an episode already chosen is never replaced", () => {
  const chosen = { season: 2, episode: 3 };
  assert.equal(O.laneEpisode({ media_type: "series", episodes: eps }, chosen), chosen);
});

test("resume wins over the first episode when he was already watching", () => {
  const ep = O.laneEpisode({ media_type: "series", episodes: eps }, null,
    { want: { season: 2, episode: 1 } });
  assert.equal(ep.season, 2);
  assert.equal(ep.episode, 1);
});

test("a remembered episode the title no longer lists falls back to the first", () => {
  const ep = O.laneEpisode({ media_type: "series", episodes: eps }, null,
    { want: { season: 9, episode: 9 } });
  assert.equal(ep.season, 1);
  assert.equal(ep.episode, 1);
});

test("a series with no episodes known yet does not invent one", () => {
  assert.equal(O.laneEpisode({ media_type: "series" }, null), null);
});

test("the play path decides the lane before it hunts, from the title", () => {
  const fn = main.slice(main.indexOf("async function autoPlayInner"));
  const lane = fn.indexOf("episodeForPlay(item, null)");
  const hunt = fn.indexOf("collectCandidates(item, episode");
  assert.ok(lane > 0, "autoPlayInner must resolve the lane itself");
  assert.ok(hunt > lane, "the lane must be decided before the hunt starts");
  assert.ok(main.includes("ORCH.laneEpisode"), "main.js uses the shared rule");
});
