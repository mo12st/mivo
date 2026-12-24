// Trailers in quantity, and the character that can be absent.
//
// The provider already returns every trailer a work has (measured
// 2026-12-23: 12/12 films and 12/12 series have one; 10 of 12 films and
// 5 of 12 series have more than one) and the app kept only the first.
// The cast rule is the other half: series and anime give a character and
// an actor, films give a character name on three titles in five, so a
// cast row's character is nullable and a missing one is never replaced
// by a placeholder or inferred from the actor's filmography.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const CATN = require("../src/catalog-normalize.js");

const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8")
  .replace(/\r\n/g, "\n");

test("every trailer the provider sends is kept, in order, and the first still fills the single field", () => {
  const item = CATN.cinemetaItem({
    id: "tt1160419", name: "Dune", type: "movie",
    trailers: [
      { source: "aaaaaaaaaaa", type: "Trailer" },
      { source: "bbbbbbbbbbb", type: "Trailer" },
      { source: "ccccccccccc", type: "Teaser" },
    ],
  });
  assert.equal(item.trailer_youtube_id, "aaaaaaaaaaa");
  assert.deepEqual(item.trailers.map((t) => t.id),
    ["aaaaaaaaaaa", "bbbbbbbbbbb", "ccccccccccc"]);
  assert.equal(item.trailers[2].type, "Teaser");
});

test("trailerStreams fill in what trailers did not, and nothing repeats", () => {
  const item = CATN.cinemetaItem({
    id: "tt2560140", name: "Attack on Titan", type: "series",
    trailers: [{ source: "aaaaaaaaaaa", type: "Trailer" }],
    trailerStreams: [{ ytId: "aaaaaaaaaaa", title: "Trailer" },
      { ytId: "ddddddddddd", title: "Season 4 Trailer" }],
  });
  assert.deepEqual(item.trailers.map((t) => t.id), ["aaaaaaaaaaa", "ddddddddddd"]);
  assert.equal(item.trailers[1].type, "Season 4 Trailer");
});

test("a source that is not a YouTube id is dropped rather than shown as a dead card", () => {
  const item = CATN.cinemetaItem({
    id: "tt1160419", name: "Dune", type: "movie",
    trailers: [{ source: "https://example.com/v.mp4", type: "Trailer" },
      { source: "short", type: "Trailer" },
      { source: "eeeeeeeeeee", type: "Trailer" }],
  });
  assert.deepEqual(item.trailers.map((t) => t.id), ["eeeeeeeeeee"]);
});

test("a work with no trailer carries an empty list, not a missing field", () => {
  const item = CATN.cinemetaItem({ id: "tt1", name: "X", type: "movie" });
  assert.deepEqual(item.trailers, []);
  assert.equal(item.trailer_youtube_id, null);
});

test("a cast row's character is null when the source has none, never a placeholder", () => {
  const main = read("src/main.js");
  // The merge with the known cast: a person the sources did not put in a
  // role is carried as actor-only.
  assert.ok(main.includes(".map((actor) => ({ actor, character: null }))"));
  // No invented role names anywhere in the cast payload.
  for (const bad of ["character: \"Unknown\"", "character: \"?\"",
    "character: \"N/A\"", "character: \"Unknown role\""]) {
    assert.ok(!main.includes(bad), bad);
  }
});

test("the anime cast carries both voice tracks, sub and dub", () => {
  const main = read("src/main.js");
  assert.ok(main.includes("sub: voiceActors(language:JAPANESE)"));
  assert.ok(main.includes("dub: voiceActors(language:ENGLISH)"));
  assert.ok(main.includes("dubActor: e.dub?.[0]?.name?.full || null"));
  // The old single-track read must not come back.
  assert.ok(!main.includes("actor: e.voiceActors?.[0]"));
});

test("MAL stays dark: no fallback puts another score under MAL's name", () => {
  const main = read("src/main.js");
  // The MAL path must still be its own lookup, and the AniList score must
  // never be assigned into the MAL score field.
  assert.ok(!/malScore\s*=\s*[^;]*anilistScore/i.test(main));
  assert.ok(main.includes("malById"));
});
