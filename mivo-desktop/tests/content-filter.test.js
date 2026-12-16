"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const ORCH = require("../src/orchestrator.js");

test("adult filter catches explicit catalog metadata", () => {
  assert.equal(ORCH.isAdultContent({ title: "Example", genres: ["Adult"] }), true);
  assert.equal(ORCH.isAdultContent({ title: "Example", adult: true }), true);
  assert.equal(ORCH.isAdultContent({ title: "Example", isAdult: true }), true);
  assert.equal(ORCH.isAdultContent({
    title: "Example", genres: ["Animation"], tags: ["Hentai"],
  }), true);
  assert.equal(ORCH.isAdultContent({
    title: "Example", age_rating: "Rx - Hentai",
  }), true);
  assert.equal(ORCH.isAdultContent({
    title: "Example", certification: "NC-17",
  }), true);
  assert.equal(ORCH.isAdultContent({
    title: "Example", behaviorHints: { adult: true },
  }), true);
});

test("adult filter does not hide ordinary mature works", () => {
  assert.equal(ORCH.isAdultContent({
    title: "A Serious Drama", genres: ["Drama"], age_rating: "R",
  }), false);
  assert.equal(ORCH.isAdultContent({
    title: "Erotic Thriller", genres: ["Thriller", "Romance"],
    age_rating: "R",
  }), false);
  assert.equal(ORCH.isAdultContent({
    title: "Boogie Nights", genres: ["Drama"],
    overview: "A drama set inside the porn industry.",
  }), false);
  assert.equal(ORCH.isAdultContent({
    title: "xXx", genres: ["Action", "Thriller"], age_rating: "PG-13",
  }), false);
  assert.equal(ORCH.isAdultContent({
    title: "Seinen Story", genres: ["Animation", "Seinen"],
    age_rating: "R+ - Mild Nudity",
  }), false);
});

test("filter toggle preserves raw items when disabled", () => {
  const items = [
    { id: "tt1", title: "Normal", genres: ["Drama"] },
    { id: "tt2", title: "Adult Film", genres: ["Adult"] },
  ];
  assert.deepEqual(ORCH.filterAdultContent(items, true).map((i) => i.id), ["tt1"]);
  assert.deepEqual(ORCH.filterAdultContent(items, false).map((i) => i.id), ["tt1", "tt2"]);
  assert.equal(items.length, 2);
});

test("adult classification survives duplicate-media merging", () => {
  const merged = ORCH.dedupeMedia([
    { id: "tt1234567", title: "Same Work", genres: ["Drama"] },
    { id: "tt1234567", title: "Same Work", genres: ["Adult"] },
  ]);
  assert.equal(merged.length, 1);
  assert.equal(ORCH.isAdultContent(merged[0]), true);
  assert.deepEqual(new Set(merged[0].genres), new Set(["Drama", "Adult"]));
});

test("adult plugins and candidates are identified without blocking normal sources", () => {
  assert.equal(ORCH.isAdultPlugin({
    name: "Example", internalName: "ExampleProvider", tvTypes: ["NSFW"],
  }), true);
  assert.equal(ORCH.isAdultPlugin({
    name: "Hentai Haven", internalName: "HentaiHaven", tvTypes: ["Anime"],
  }), true);
  assert.equal(ORCH.isAdultPlugin({
    name: "Normal Movies", internalName: "NormalMovies",
    description: "Movies and series, including mature dramas.",
    tvTypes: ["Movie", "TvSeries"],
  }), false);
  assert.equal(ORCH.isAdultCandidate({
    title: "Normal Movie", url: "https://cdn.example.com/movie/index.m3u8",
    source: "NormalMovies",
  }), false);
  assert.equal(ORCH.isAdultCandidate({
    title: "Normal Movie", url: "https://cdn.example.com/adult/index.m3u8",
  }), true);
});
