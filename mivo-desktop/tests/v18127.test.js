// v1.8.127 identity traps + clean-evidence plumbing + keyless art.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ORCH = require("../src/orchestrator.js");
const RANK = require("../src/ranking.js");
const ART = require("../src/artwork.js");
const RULES = require("../src/playback-rules.js");
const main = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8")
  .replace(/\r\n/g, "\n");
const score = (w, g, o) => ORCH.resultMatchScore(w, [g], o);

test("core bypass no longer waves a sibling film through", () => {
  assert.equal(score(["KonoSuba: God's Blessing on This Wonderful World!"],
    "Konosuba Legend of Crimson Episode 1",
    { episode: 1, season: 1, anime: true }), -Infinity);
  // Frieren short name still passes with the real alt titles
  assert.ok(score(["Sousou no Frieren", "Frieren: Beyond Journey's End"],
    "Frieren Episode 1", { episode: 1, season: 1, anime: true }) >= 4);
  assert.equal(score(["Sousou no Frieren", "Frieren: Beyond Journey's End"],
    "Frieren Magic School Episode 1",
    { episode: 1, season: 1, anime: true }), -Infinity);
});

test("plain page is demoted for season>1, qualified page wins", () => {
  const plain = score(["Breaking Bad"], "Breaking Bad Episode 4",
    { episode: 4, season: 3 });
  const qualified = score(["Breaking Bad"],
    "Breaking Bad Season 3 Episode 4", { episode: 4, season: 3 });
  assert.ok(qualified > plain + 5, `${qualified} vs ${plain}`);
  const apPlain = score(["The Apothecary Diaries"],
    "The Apothecary Diaries Episode 4",
    { episode: 4, season: 3, anime: true });
  const apQual = score(["The Apothecary Diaries"],
    "The Apothecary Diaries Season 3 Episode 4",
    { episode: 4, season: 3, anime: true });
  assert.ok(apQual > apPlain + 5);
});

test("remake year a generation away is rejected both ways", () => {
  assert.equal(score(["Ranma 1/2"], "Ranma 1/2 1989 Episode 1",
    { episode: 1, season: 1, anime: true, year: 2024 }), -Infinity);
  assert.equal(score(["Dune"], "Dune 1984",
    { movie: true, year: 2021 }), -Infinity);
  assert.ok(score(["Dune"], "Dune 2021", { movie: true, year: 2021 }) >= 4);
});

test("anime S1 compilation subtitle rejected, plain episode passes", () => {
  assert.equal(score(["Solo Leveling"],
    "Solo Leveling ReAwakening Episode 1",
    { episode: 1, season: 1, anime: true }), -Infinity);
  assert.ok(score(["Solo Leveling"], "Solo Leveling Episode 1",
    { episode: 1, season: 1, anime: true }) >= 4);
});

test("plain part entry with Episode N no longer escapes", () => {
  assert.equal(score(["JoJo's Bizarre Adventure"],
    "JoJo's Bizarre Adventure Episode 1",
    { episode: 1, season: 5, anime: true,
      episodeName: "Golden Wind" }), -Infinity);
});

test("dub and sources-sheet hunts carry movie/anime identity opts", () => {
  assert.ok((main.match(/movie: !episode,/g) || []).length >= 3);
});

test("real Miruro/Vidrift candidate shape reads clean via referer", () => {
  const shape = { url: "https://mivo-stream.localhost/s",
    rawUrl: "https://cdn.example.net/x.m3u8", source: "Miruro",
    referer: "https://miruro.to/watch/1" };
  assert.equal(RANK.cleanlinessOf(shape), "clean");
  assert.equal(RANK.cleanlinessOf({ ...shape, source: "SFlix",
    referer: "https://embed.vidrift.net/embed/movie/155" }), "clean");
  // name alone never self-certifies
  assert.equal(RANK.cleanlinessOf({ url: "https://cdn.example.net/x.m3u8",
    source: "Miruro" }), "unknown");
  // dirty words still win over the family evidence
  assert.equal(RANK.cleanlinessOf({ ...shape,
    label: "hardsub watermark" }), "dirty");
  assert.equal(RANK.cleanlinessOf({ label: "1080p no subs",
    source: "X" }), "unknown");
});

test("recovery probe is bounded past the ceiling", () => {
  assert.equal(RULES.probeBudgetMs(5000), 800);
  assert.equal(RULES.probeBudgetMs(20000), 0);
});

test("audio language names and locales normalize", () => {
  assert.equal(ORCH.audioLangCode("en-US"), "en");
  assert.equal(ORCH.audioLangCode("English"), "en");
  assert.equal(ORCH.audioLangCode("Japanese"), "ja");
  assert.equal(ORCH.audioLangCode("und"), "");
});

test("derived card never borrows parent art; keyless metahub wired", () => {
  assert.deepEqual(ART.artCandidates(
    { id: "tt0903747", title: "X", _derivedPage: true }, false), []);
  assert.match(main, /images\.metahub\.space\/poster\/medium\/\$\{id\}\/img/);
  assert.match(main, /_seasonEntry \|\| i\?\._derivedPage\) \? null/);
});
