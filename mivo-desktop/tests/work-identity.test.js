const { test } = require("node:test");
const assert = require("node:assert/strict");
const W = require("../src/work-identity.js");

test("same work from two providers matches on external id and aliases", () => {
  const a = W.canonicalizeWork({ title: "Your Name", type: "movie", year: 2016, externalIds: { tmdb: 372058 } });
  const b = W.canonicalizeWork({ title: "Kimi no Na wa", alternativeTitles: ["Your Name"], type: "film", releaseDate: "2016-08-26", tmdbId: 372058 });
  assert.equal(W.compareIdentity(a, b).decision, "match");
});

test("remake with same title but different year is rejected", () => {
  const result = W.compareIdentity(
    { title: "Dune", type: "movie", year: 2021 },
    { title: "Dune", type: "movie", year: 1984 },
  );
  assert.equal(result.decision, "reject");
  assert.deepEqual(result.conflicts, ["year"]);
});

test("wrong season or episode is a hard reject, never a fallback", () => {
  assert.equal(W.compareIdentity(
    { title: "Show", type: "series", year: 2024, season: 3, episode: 4 },
    { title: "Show", type: "series", year: 2024, season: 1, episode: 4 },
  ).decision, "reject");
  assert.equal(W.compareIdentity(
    { title: "Show", type: "series", year: 2024, season: 3, episode: 4 },
    { title: "Show", type: "series", year: 2024, season: 3, episode: 5 },
  ).decision, "reject");
});

test("missing season evidence is uncertain, not silent acceptance", () => {
  const result = W.compareIdentity(
    { title: "Show", type: "series", year: 2024, season: 2, episode: 7 },
    { title: "Show", type: "series", year: 2024 },
  );
  assert.equal(result.decision, "uncertain");
  assert.deepEqual(result.missing.sort(), ["episode", "season"]);
});

test("derived part has a different canonical id from its parent", () => {
  const parent = W.canonicalizeWork({ title: "Saga", type: "movie", year: 2020, externalIds: { tmdb: 10 } });
  const derived = W.canonicalizeWork({ title: "Saga Part 2", type: "movie", year: 2022, parentId: parent.canonicalId, externalIds: { tmdb: 10 } });
  assert.notEqual(parent.canonicalId, derived.canonicalId);
  assert.equal(derived.identity.part, 2);
  assert.equal(W.compareIdentity(parent, derived).decision, "reject");
});

test("unknown fields stay unknown with zero confidence", () => {
  const work = W.canonicalizeWork({ title: "Mystery" });
  assert.equal(work.identity.year, "unknown");
  assert.equal(work.identity.type, "unknown");
  assert.equal(work.evidence.year.value, "unknown");
  assert.equal(work.evidence.year.confidence, 0);
});

test("merge keeps provenance and refuses conflicting works", () => {
  const merged = W.mergeIdentity(
    { title: "Frieren", type: "anime", year: 2023, externalIds: { anilist: 154587 } },
    { title: "Sousou no Frieren", alternativeTitles: ["Frieren"], type: "anime", year: 2023, season: 1, episode: 1 },
  );
  assert.equal(merged.decision, "match");
  assert.equal(merged.merged.identity.episode, 1);
  assert.ok(merged.merged.aliases.includes("Sousou no Frieren"));

  const refused = W.mergeIdentity(
    { title: "Frieren", type: "anime", year: 2023 },
    { title: "Frieren", type: "anime", year: 1999 },
  );
  assert.equal(refused.merged, null);
  assert.equal(refused.decision, "reject");
});
