// Episode art: the chain order, the per-season stop, and TVMaze matching.
//
// The measurement behind these cases (2026-12-24, 90 catalogue titles plus 21
// airing anime): metahub episode stills are missing in whole seasons — Blue Box
// season 2 is 0 of 12 while season 1 is 25 of 25 — and TVMaze fills only 8 of
// the 29 sampled gaps, with season numbering that cannot be trusted for long
// runners (Detective Conan is 1..35 in the catalogue and 1996..2025 on TVMaze).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const A = require("../src/episode-art.js");

const STILL = "https://episodes.metahub.space/tt32639706/1/1/w780.jpg";
const TVMAZE = "https://static.tvmaze.com/uploads/images/medium_landscape/646/1616748.jpg";
const BACKDROP = "https://images.metahub.space/background/medium/tt32639706/img";
const POSTER = "https://images.metahub.space/poster/small/tt32639706/img";

// ---------- the chain ----------

test("a card with every source starts at the catalogue still", () => {
  const chain = A.episodeArtChain({
    still: STILL, tvmaze: TVMAZE, backdrop: BACKDROP, poster: POSTER,
  });
  assert.deepEqual(chain.map((c) => c.kind), ["still", "tvmaze", "backdrop", "poster", "empty"]);
  assert.equal(chain[0].url, STILL);
});

test("a season with no metahub still starts at the TVMaze image", () => {
  const chain = A.episodeArtChain({ still: null, tvmaze: TVMAZE, backdrop: BACKDROP, poster: POSTER });
  assert.deepEqual(chain.map((c) => c.kind), ["tvmaze", "backdrop", "poster", "empty"]);
});

test("with no episode art at all the chain ends in the explicit empty state", () => {
  const chain = A.episodeArtChain({ still: null, tvmaze: null, backdrop: BACKDROP, poster: POSTER });
  assert.equal(chain[chain.length - 1].kind, "empty");
  assert.equal(chain[chain.length - 1].url, null);
  // it still offers the title's own art before giving up
  assert.deepEqual(chain.map((c) => c.kind), ["backdrop", "poster", "empty"]);
});

test("nothing to show is an empty chain, never an invented placeholder", () => {
  const chain = A.episodeArtChain({});
  assert.deepEqual(chain, [{ kind: "empty", url: null }]);
});

test("a chain never repeats a url, so backdrop and poster cannot double up", () => {
  const chain = A.episodeArtChain({ still: BACKDROP, tvmaze: null, backdrop: BACKDROP, poster: POSTER });
  const urls = chain.filter((c) => c.url).map((c) => c.url);
  assert.equal(new Set(urls).size, urls.length);
});

test("sources come from the catalogue episode and title, not from guesses", () => {
  const sources = A.sourcesForEpisode({
    episode: { thumbnail: STILL },
    title: { background: BACKDROP, poster: POSTER },
    tvmazeImage: TVMAZE,
  });
  assert.deepEqual(sources, { still: STILL, tvmaze: TVMAZE, backdrop: BACKDROP, poster: POSTER, posterAlt: null });
});

// ---------- the per-season stop ----------

test("a blank season costs one request, not twelve", () => {
  const gate = A.createSeasonGate({ maxProbes: 1 });
  const decisions = [];
  for (let ep = 1; ep <= 12; ep += 1) {
    const d = gate.decide(2);
    decisions.push(d);
    if (d === "probe") gate.observe(2, 404);
  }
  assert.equal(decisions[0], "probe");
  assert.deepEqual(decisions.slice(1), Array(11).fill("skip"));
  assert.equal(gate.isClosed(2), true);
});

test("a season that answers keeps asking, and another season is unaffected", () => {
  const gate = A.createSeasonGate({ maxProbes: 3 });
  assert.equal(gate.decide(1), "probe");
  assert.equal(gate.observe(1, 200), "open");
  assert.equal(gate.decide(1), "probe");
  assert.equal(gate.decide(2), "probe");
  assert.equal(gate.observe(2, 404), "closed");
  assert.equal(gate.isClosed(1), false);
  assert.equal(gate.isClosed(2), true);
});

test("an episode with no still url does not open a season", () => {
  const gate = A.createSeasonGate();
  assert.equal(gate.decide(4), "probe");
  // no url means nothing was fetched, so the season is not closed by it
  assert.equal(gate.isClosed(4), false);
});

// ---------- TVMaze matching ----------

const MAZE_NORMAL = [
  { season: 1, number: 1, airdate: "2024-10-03", image: { medium: TVMAZE, original: TVMAZE } },
  { season: 1, number: 2, airdate: "2024-10-10", image: { medium: TVMAZE, original: TVMAZE } },
  { season: 2, number: 1, airdate: "2026-10-04", image: { medium: TVMAZE, original: TVMAZE } },
];

test("compatible numbering matches on season and episode", () => {
  const hit = A.tvmazeEpisodeFor(MAZE_NORMAL, { season: 1, episode: 2 });
  assert.equal(hit.number, 2);
  assert.equal(A.tvmazeImageFor(hit), TVMAZE);
});

test("year-numbered seasons fall back to the air date", () => {
  const conan = [
    { season: 1996, number: 1, airdate: "1996-01-08", image: { medium: TVMAZE } },
    { season: 2025, number: 1100, airdate: "2025-11-15", image: { medium: TVMAZE } },
  ];
  const hit = A.tvmazeEpisodeFor(conan, { season: 35, episode: 1, airdate: "2025-11-15T00:00:00.000Z" });
  assert.equal(hit.number, 1100);
});

test("a day of drift still matches, two days does not", () => {
  // year-numbered seasons, so the air date is the only thing that can match
  const eps = [{ season: 1996, number: 4, airdate: "2026-10-25", image: { medium: TVMAZE } }];
  assert.ok(A.tvmazeEpisodeFor(eps, { season: 30, episode: 4, airdate: "2026-10-26" }));
  assert.equal(A.tvmazeEpisodeFor(eps, { season: 30, episode: 4, airdate: "2026-10-28" }), null);
});

test("no TVMaze episode means no TVMaze image, and the chain still ends honestly", () => {
  const hit = A.tvmazeEpisodeFor([], { season: 2, episode: 1, airdate: "2026-10-04" });
  assert.equal(hit, null);
  const chain = A.episodeArtChain({ still: null, tvmaze: A.tvmazeImageFor(hit), backdrop: BACKDROP, poster: POSTER });
  assert.deepEqual(chain.map((c) => c.kind), ["backdrop", "poster", "empty"]);
});

test("an episode image with only a medium size still serves", () => {
  assert.equal(A.tvmazeImageFor({ image: { medium: TVMAZE } }), TVMAZE);
  assert.equal(A.tvmazeImageFor({ image: {} }), null);
});
