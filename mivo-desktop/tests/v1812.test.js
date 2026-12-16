// v1.8.12 episode art: AniList synthetic rows ("Episode N", no
// still) and Cinemeta duplicate series images left the episode
// list as red placeholders (his screenshot). Real per-episode
// rows from AniList streamingEpisodes / Jikan / TVMaze are merged
// behind Details without replacing real data or inventing any.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");
const ORCH = require("../src/orchestrator.js");

test("streaming episode titles parse to numbered rows only", () => {
  assert.deepStrictEqual(
    ORCH.streamingEpisodeRow({ title: "Episode 3 - Arrival in Okinawa", thumbnail: "a.jpg" }),
    { season: 1, episode: 3, name: "Arrival in Okinawa", thumbnail_url: "a.jpg" });
  assert.strictEqual(
    ORCH.streamingEpisodeRow({ title: "S1 E10: The Dive", thumbnail: "b.jpg" }).episode, 10);
  assert.strictEqual(ORCH.streamingEpisodeRow({ title: "Trailer", thumbnail: "c.jpg" }), null);
  assert.strictEqual(
    ORCH.streamingEpisodeRow({ title: "Episode 2 - Episode 2", thumbnail: "d.jpg" }).name, null);
});

test("merge fills generic rows, never replaces real title/still", () => {
  const item = { poster_url: "poster.jpg", backdrop_url: "back.jpg" };
  const eps = [
    { season: 1, episode: 1, name: "Episode 1", thumbnail_url: null, overview: null },
    { season: 1, episode: 2, name: "Real Title", thumbnail_url: "own.jpg", overview: "kept" },
    { season: 1, episode: 3, name: "Episode 3", thumbnail_url: "back.jpg", overview: null },
  ];
  const rows = [
    { season: 1, episode: 1, name: "First", thumbnail_url: "e1.jpg", overview: "one", rating: 8.1 },
    { season: 1, episode: 2, name: "Other", thumbnail_url: "other.jpg", overview: "two" },
    { season: 1, episode: 3, name: "Third", thumbnail_url: "e3.jpg" },
    { season: 2, episode: 1, name: "Wrong Season", thumbnail_url: "wrong.jpg" },
  ];
  const out = ORCH.mergeEpisodeMetadata(eps, rows, item);
  assert.strictEqual(out.changed, 2);
  assert.strictEqual(out.episodes[0].name, "First");
  assert.strictEqual(out.episodes[0].thumbnail_url, "e1.jpg");
  assert.strictEqual(out.episodes[1].name, "Real Title");
  assert.strictEqual(out.episodes[1].thumbnail_url, "own.jpg");
  assert.strictEqual(out.episodes[2].thumbnail_url, "e3.jpg");
});

test("duplicate series still counts as missing episode art", () => {
  const eps = [1, 2, 3].map((n) => ({ season: 1, episode: n,
    name: "Episode " + n, thumbnail_url: "same.jpg" }));
  const needs = ORCH.episodeArtNeeds(eps, {});
  assert.strictEqual(needs.missingArt, 3);
  assert.strictEqual(needs.genericNames, 3);
  assert.ok(needs.needed);
  const done = ORCH.episodeArtNeeds(
    [{ season: 1, episode: 1, name: "Real", thumbnail_url: "own.jpg" }], {});
  assert.strictEqual(done.needed, false);
});

test("details, season and watch pages trigger episode enrichment", () => {
  assert.ok(main.includes("streamingEpisodes { title thumbnail }"));
  assert.ok(main.includes("/episodes?page=${page}"));
  assert.ok(main.includes("/episodes`);"));
  assert.ok(main.includes("loadEpisodeArt(currentItem); startReadiness(currentItem, detailsPlayTarget)"));
  assert.ok(main.includes("loadEpisodeArt(currentItem); startReadiness(currentItem, seasonPlayTarget)"));
  assert.ok(main.includes("loadEpisodeArt(item);"));
  // v1.8.26 item 9: multi-season TVMaze maps by year/count,
  // no match still returns nothing (never guessed).
  assert.ok(main.includes("pickTvmazeSeason(list, item)"));
  assert.ok(main.includes("if (!mapSeason) return [];"));
});

test("version is 1.8.26 everywhere", () => {
  assert.strictEqual(JSON.parse(read("package.json")).version, "1.8.26");
  assert.ok(read("src-tauri/Cargo.toml").includes('version = "1.8.26"'));
  assert.strictEqual(
    JSON.parse(read("src-tauri/tauri.conf.json")).version, "1.8.26");
});
