// v1.8.38: his Attack on Titan report on v1.8.36 --
// "ordering is all broken" and S1E1 opening an unknown
// episode. Cause: "The Final Season" carries no season digit
// and "Part 2" was not identity at all, so Final Season
// Episode 1 scored exactly like the real S1E1, and a Part 2
// entry's local E1 hunted Part 1's episode. Plus his log's
// QuotaExceededError on 'mivo-history' (full details payload
// stored per play, unguarded write).
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");
const ORCH = require("../src/orchestrator.js");
const AOT = "Attack on Titan";
// Parent structure (Cinemeta/TVMaze numbering): S1 25, S2 12,
// S3 22 (12 in 2018 + 10 in 2019), S4/Final 28 (16 in 2020 +
// 12 in 2022). AniList splits S3/Final into cour entries.
const aotEpisodes = () => {
  const eps = [];
  const add = (season, count, yearOf) => {
    for (let i = 1; i <= count; i++)
      eps.push({ season, episode: i, name: `S${season}E${i}`,
        released: `${yearOf(i)}-04-01`, thumbnail_url: null,
        overview: null, rating: null });
  };
  add(1, 25, () => 2013);
  add(2, 12, () => 2017);
  add(3, 22, (i) => (i <= 12 ? 2018 : 2019));
  add(4, 28, (i) => (i <= 16 ? 2020 : 2022));
  return eps;
};

test("the version is one number in package.json, tauri.conf.json and Cargo.toml", () => {
  // Pinning the literal here meant every version bump turned the prebuild
  // gate red and blocked the release (1.8.145 and 1.8.146 both died on
  // this). The invariant is that the three files agree, not that they say
  // any particular number.
  const fs = require("node:fs"), path = require("node:path");
  const at = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");
  const pkg = JSON.parse(at("package.json")).version;
  const conf = JSON.parse(at("src-tauri/tauri.conf.json")).version;
  const cargo = /\[package\][\s\S]*?\nversion = "([^"]+)"/.exec(at("src-tauri/Cargo.toml"))[1];
  assert.match(pkg, /^\d+\.\d+\.\d+$/);
  assert.equal(conf, pkg);
  assert.equal(cargo, pkg);
});

test("season/part identity parses Final and Part", () => {
  assert.deepEqual(ORCH.seasonPartOf(`${AOT}: The Final Season`),
    { season: null, part: null, final: true });
  assert.deepEqual(ORCH.seasonPartOf(`${AOT} Season 3 Part 2`),
    { season: 3, part: 2, final: false });
  assert.deepEqual(
    ORCH.seasonPartOf(`${AOT}: The Final Season Part 2`),
    { season: null, part: 2, final: true });
  assert.strictEqual(ORCH.seasonPartOf(AOT), null);
});

test("S1E1 resolves to S1E1 candidates only", () => {
  const opts = { season: 1, episode: 1, seasonCount: 4, year: 2013 };
  assert.ok(ORCH.resultMatchScore([AOT],
    [`${AOT} Episode 1`], opts) >= 4);
  assert.ok(ORCH.resultMatchScore([AOT],
    [`${AOT} Season 1 Episode 1`], opts) >= 4);
  // The unknown episode he got: Final Season / Part 2 pages.
  assert.strictEqual(ORCH.resultMatchScore([AOT],
    [`${AOT}: The Final Season Episode 1`], opts), -Infinity);
  assert.strictEqual(ORCH.resultMatchScore([AOT],
    [`${AOT}: The Final Season Part 2 Episode 1`], opts), -Infinity);
  assert.strictEqual(ORCH.resultMatchScore([AOT],
    [`${AOT} Season 3 Part 2 Episode 1`],
    { season: 3, episode: 1, seasonCount: 4 }), -Infinity);
  // Slug evidence vetoes a plain title, and vice versa a plain
  // slug does not veto a Final Season title for its own hunt.
  assert.strictEqual(ORCH.resultMatchScore([AOT],
    [`${AOT} Episode 1`, "attack on titan the final season episode 1"],
    opts), -Infinity);
  assert.ok(ORCH.resultMatchScore([`${AOT}: The Final Season`],
    [`${AOT}: The Final Season Episode 1`, "attack on titan episode 1"],
    { season: 4, episode: 1, seasonCount: 4 }) >= 4);
});

test("the last season may be served by its Final Season page", () => {
  assert.ok(ORCH.resultMatchScore([AOT],
    [`${AOT}: The Final Season Episode 11`],
    { season: 4, episode: 11, seasonCount: 4 }) >= 4);
  // But not an earlier season, and not without a proven count.
  assert.strictEqual(ORCH.resultMatchScore([AOT],
    [`${AOT}: The Final Season Episode 11`],
    { season: 3, episode: 11, seasonCount: 4 }), -Infinity);
  assert.strictEqual(ORCH.resultMatchScore([AOT],
    [`${AOT}: The Final Season Episode 1`],
    { season: 1, episode: 1 }), -Infinity);
});

test("part entries map onto the parent structure from real data", () => {
  const eps = aotEpisodes();
  assert.deepEqual(ORCH.seasonPartMapping(eps,
    { title: `${AOT} Season 3 Part 2`, year: "2019",
      episodes: Array(10) }),
    { season: 3, offset: 12, part: 2, final: false, seasonCount: 4 });
  assert.deepEqual(ORCH.seasonPartMapping(eps,
    { title: `${AOT}: The Final Season Part 2`, year: "2022",
      episodes: Array(12) }),
    { season: 4, offset: 16, part: 2, final: true, seasonCount: 4 });
  assert.deepEqual(ORCH.seasonPartMapping(eps,
    { title: `${AOT}: The Final Season`, year: "2020",
      episodes: Array(16) }),
    { season: 4, offset: 0, part: 1, final: true, seasonCount: 4 });
  // No proof, no mapping: wrong year/count stays honest-null.
  assert.strictEqual(ORCH.seasonPartMapping(eps,
    { title: `${AOT} Season 3 Part 2`, year: "2018",
      episodes: Array(10) }), null);
  assert.strictEqual(ORCH.seasonPartMapping(eps,
    { title: AOT, year: "2013", episodes: Array(25) }), null);
});

test("Part 2 E1 is S3E13, never S3E1", () => {
  const want = `${AOT} Season 3 Part 2`;
  const opts = { season: 3, episode: 1, altEpisodes: [13],
    offset: 12, seasonCount: 4 };
  assert.ok(ORCH.resultMatchScore([want],
    [`${want} Episode 1`], opts) >= 4);
  assert.ok(ORCH.resultMatchScore([want],
    [`${AOT} Season 3 Episode 13`], opts) >= 4);
  assert.strictEqual(ORCH.resultMatchScore([want],
    [`${AOT} Season 3 Episode 1`], opts), -Infinity);
  assert.strictEqual(ORCH.resultMatchScore([want],
    [`${AOT} Episode 1`], opts), -Infinity);
  const wantF = `${AOT}: The Final Season Part 2`;
  const optsF = { season: 4, episode: 1, altEpisodes: [17],
    offset: 16, seasonCount: 4 };
  assert.ok(ORCH.resultMatchScore([wantF],
    [`${wantF} Episode 1`], optsF) >= 4);
  assert.ok(ORCH.resultMatchScore([wantF],
    [`${AOT} Season 4 Episode 17`], optsF) >= 4);
  assert.strictEqual(ORCH.resultMatchScore([wantF],
    [`${AOT}: The Final Season Episode 1`], optsF), -Infinity);
});

test("episode rows for a part come from its own offset slice", () => {
  const rows = ORCH.cinemetaEpisodeRows(aotEpisodes(),
    { title: `${AOT} Season 3 Part 2`, year: "2019",
      episodes: Array(10) });
  assert.equal(rows.length, 10);
  assert.deepEqual(rows.map((r) => r.episode),
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.ok(rows.every((r) => r.released.startsWith("2019")));
  assert.equal(rows[0].name, "S3E13");
});

test("season order S1 to S4 with correct counts, deduped", () => {
  const scrambled = [...aotEpisodes()].reverse();
  scrambled.push({ season: 1, episode: 1, name: "Episode 1",
    released: null, thumbnail_url: null, overview: null, rating: null });
  scrambled.push({ season: 4, episode: 11, name: "Episode 11",
    released: null, thumbnail_url: null, overview: null, rating: null });
  const eps = ORCH.normalizeEpisodes(scrambled);
  assert.deepEqual(ORCH.seasonsOf(eps), [1, 2, 3, 4]);
  assert.deepEqual([1, 2, 3, 4].map((s) =>
    eps.filter((e) => e.season === s).length), [25, 12, 22, 28]);
  assert.deepEqual(eps.slice(0, 3).map((e) => `${e.season}x${e.episode}`),
    ["1x1", "1x2", "1x3"]);
  assert.equal(eps.at(-1).season, 4);
  assert.equal(eps.at(-1).episode, 28);
  // The richer duplicate wins over the generic repeat.
  assert.equal(eps.find((e) => e.season === 1 && e.episode === 1).name,
    "S1E1");
});

test("franchise entries order by season/part, not rating", () => {
  const entries = [
    { title: `${AOT}: The Final Season Part 2`, year: "2022" },
    { title: `${AOT} Season 3 Part 2`, year: "2019" },
    { title: AOT, year: "2013" },
    { title: `${AOT}: The Final Season`, year: "2020" },
    { title: `${AOT} Season 2`, year: "2017" },
    { title: `${AOT} Season 3`, year: "2018" },
  ];
  const sorted = [...entries].sort(ORCH.compareFranchiseOrder);
  assert.deepEqual(sorted.map((e) => e.title), [
    AOT, `${AOT} Season 2`, `${AOT} Season 3`,
    `${AOT} Season 3 Part 2`, `${AOT}: The Final Season`,
    `${AOT}: The Final Season Part 2`]);
  // Unrelated works keep their own order (0 = no opinion).
  assert.strictEqual(ORCH.compareFranchiseOrder(
    { title: "Dune", year: "2021" }, { title: AOT, year: "2013" }), 0);
  // Related works group chronologically with part order.
  const rel = ORCH.groupRelatedWorks(entries
    .filter((e) => e.title !== AOT).map((e) =>
      ({ ...e, id: e.title, _relationKind: "sequel" })));
  assert.deepEqual(rel[0].items.map((e) => e.title), [
    `${AOT} Season 2`, `${AOT} Season 3`, `${AOT} Season 3 Part 2`,
    `${AOT}: The Final Season`, `${AOT}: The Final Season Part 2`]);
});

test("history storage is slim and quota-safe", () => {
  const full = { id: "tt2560140", title: AOT, year: "2013",
    media_type: "series", poster_url: "p", backdrop_url: "b",
    genres: ["Animation"], episode_label: "S1 E1",
    overview: "x".repeat(2000),
    episodes: aotEpisodes(), cast: ["a", "b"] };
  const slim = ORCH.slimStoredItem(full);
  assert.strictEqual(slim.episodes, undefined);
  assert.strictEqual(slim.cast, undefined);
  assert.equal(slim.episode_label, "S1 E1");
  assert.ok(slim.overview.length <= 400);
  assert.ok(JSON.stringify(slim).length
    < JSON.stringify(full).length / 10);
  // Wiring: slim on write, guarded trim retry, no raw throw.
  assert.ok(main.includes("item: slimItem(item)"));
  assert.ok(main.includes("capped.slice(0, Math.ceil(capped.length / 2))"));
  assert.doesNotMatch(main,
    /localStorage\.setItem\("mivo-history", JSON\.stringify\(list\.slice/);
});

test("wiring: hunt target, cache purge, dual numbering to Rust", () => {
  assert.ok(main.includes("const huntTargetOf = (item, episode)"));
  assert.ok(main.includes("...huntTargetOf(item, episode)")); // v1.8.132 opts carry movie/anime too
  assert.ok(main.includes(
    "altEpisode: huntTargetOf(item, episode).altEpisodes[0] ?? null"));
  assert.ok(main.includes("item._partMap = partMap"));
  assert.match(main, /mivo\.candidateCache\.v7/);
  assert.doesNotMatch(main, /mivo\.candidateCache\.v6/);
  assert.match(main, /mivo\.workingSource\.v2/);
  const lib = read("src-tauri/src/lib.rs");
  assert.ok(lib.includes("fn names_final_season"));
  assert.ok(lib.includes("fn explicit_part_number"));
  assert.ok(lib.includes("alt_episode: Option<i64>"));
});
