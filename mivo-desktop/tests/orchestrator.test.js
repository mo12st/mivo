// Unified streaming architecture tests: provider failures, duplicate
// media, source selection, playback recovery. Run: node --test tests/
const { test } = require("node:test");
const assert = require("node:assert/strict");
const O = require("../src/orchestrator.js");

const src = (url, extra = {}) =>
  O.normalizeSource({ url, kind: "direct", ...extra }, extra.adapterId || "a");

test("canonical ids: imdb, anilist, title fallback, episode", () => {
  assert.equal(O.canonicalMediaId({ id: "tt0903747" }), "imdb:tt0903747");
  assert.equal(O.canonicalMediaId({ id: "anilist:21" }), "anilist:21");
  assert.equal(O.canonicalMediaId({ title: "Dune: Part Two", year: "2024", media_type: "movie" }),
    "title:movie:dune part two:2024");
  assert.equal(O.canonicalEpisodeId({ id: "tt0903747" }, { season: 1, episode: 2 }),
    "imdb:tt0903747:S01E02");
});

test("duplicate media collapses, richer metadata wins, gaps filled", () => {
  const out = O.dedupeMedia([
    { id: "tt1", title: "X" },
    { id: "tt1", title: "X", poster: "p.jpg", overview: "o", rating: "8" },
    { id: "tt2", title: "Y" },
    { title: "Same", year: "2020", media_type: "movie" },
    { title: "Same!", year: "2020", media_type: "movie", poster: "s.jpg" },
  ]);
  assert.equal(out.length, 3);
  assert.equal(out[0].poster, "p.jpg");
  assert.equal(out[2].poster, "s.jpg");
});

test("normalizeSource rejects non-http and tags container/seekable", () => {
  assert.equal(O.normalizeSource({ url: "magnet:?x" }, "a"), null);
  assert.equal(O.normalizeSource(null, "a"), null);
  const h = src("https://cdn.example/v.m3u8");
  assert.equal(h.container, "hls"); assert.equal(h.seekable, true);
  const e = O.normalizeSource({ url: "https://p.example/e", kind: "embed" }, "b");
  assert.equal(e.seekable, false);
});

test("duplicate sources dedupe by URL, provenance kept", () => {
  const out = O.dedupeSources([
    src("https://cdn.example/v.mp4", { adapterId: "a" }),
    src("https://cdn.example/v.mp4", { adapterId: "b" }),
    src("https://cdn.example/w.mp4", { adapterId: "b" }),
  ]);
  assert.equal(out.length, 2);
  assert.deepEqual(out[0].alsoFrom, ["b"]);
});

test("provider failure + timeout never sink discovery", async () => {
  const reg = O.createRegistry()
    .register({ id: "good", discover: async () => [{ url: "https://cdn.example/v.mp4" }] })
    .register({ id: "broken", discover: async () => { throw new Error("boom"); } })
    .register({ id: "slow", discover: () => new Promise((r) => setTimeout(r, 300)) });
  const { sources, errors } = await reg.discoverAll({}, { timeoutMs: 50, concurrency: 3 });
  assert.equal(sources.length, 1);
  assert.equal(sources[0].adapterId, "good");
  assert.deepEqual(errors.map((e) => e.code).sort(), ["error", "timeout"]);
});

test("discovery concurrency is bounded", async () => {
  let live = 0, peak = 0;
  const reg = O.createRegistry();
  for (let i = 0; i < 10; i++)
    reg.register({ id: "p" + i, discover: async () => {
      live++; peak = Math.max(peak, live);
      await new Promise((r) => setTimeout(r, 10)); live--;
      return [{ url: `https://cdn.example/${i}.mp4` }];
    } });
  const { sources } = await reg.discoverAll({}, { concurrency: 3 });
  assert.equal(sources.length, 10);
  assert.ok(peak <= 3, `peak ${peak}`);
});

test("source selection: quality, cap, dub, embed policy, downgrade flag", () => {
  const pool = [
    src("https://cdn.example/240.mp4", { qualityNum: 240 }),
    src("https://cdn.example/1080.mp4", { qualityNum: 1080 }),
    src("https://cdn.example/720.mp4", { qualityNum: 720 }),
  ];
  assert.equal(O.selectSource(pool).source.quality, 1080);
  assert.equal(O.selectSource(pool, { qualityCap: 720 }).source.quality, 720);
  const dubbed = src("https://cdn.example/dub.mp4", { qualityNum: 480, audioLang: "ar" });
  assert.equal(O.selectSource([...pool, dubbed], { preferredAudio: "ar" }).source, dubbed);
  assert.equal(O.selectSource(pool, { minQuality: 2160 }).downgraded, true);
  const embedOnly = [O.normalizeSource({ url: "https://p.example/e", kind: "embed" }, "b")];
  assert.equal(O.selectSource(embedOnly, { allowEmbedFallback: false }), null);
  assert.ok(O.selectSource(embedOnly));
});

test("playback recovery: bounded retries, position preserved, no repeats", () => {
  const pool = Array.from({ length: 30 }, (_, i) =>
    src(`https://cdn.example/${i}.mp4`, { qualityNum: 720 }));
  const s = new O.PlaybackSession("imdb:tt1", { maxAttempts: 5 });
  const seen = new Set();
  for (let i = 0; i < 5; i++) {
    const pick = s.next(pool);
    assert.ok(pick, `attempt ${i}`);
    assert.ok(!seen.has(pick.source.url), "never retries same source");
    seen.add(pick.source.url);
    s.fail(123.4);
  }
  assert.equal(s.next(pool), null); // bounded, not infinite
  assert.equal(s.positionSec, 123.4);
  const d = s.diagnostics();
  assert.equal(d.attempts, 5);
  assert.equal(d.history.at(-1).reason, "max-attempts");
});

test("session exhausts cleanly when every source failed", () => {
  const pool = [src("https://cdn.example/only.mp4", { qualityNum: 720 })];
  const s = new O.PlaybackSession("imdb:tt2");
  assert.ok(s.next(pool));
  s.fail(10);
  assert.equal(s.next(pool), null);
  assert.equal(s.diagnostics().history.at(-1).reason, "no-sources");
});

test("series navigation: mode normalization is presentation only", () => {
  assert.equal(O.seriesNavMode("separate"), "separate");
  assert.equal(O.seriesNavMode("unified"), "unified");
  assert.equal(O.seriesNavMode("bogus"), "unified");
  assert.equal(O.seriesNavMode(undefined), "unified");
});

test("series navigation: seasons derive from episodes, specials first", () => {
  const eps = [{ season: 2, episode: 1 }, { season: 0, episode: 1 },
    { season: 1, episode: 2 }, { season: 1, episode: 1 }];
  assert.deepEqual(O.seasonsOf(eps), [0, 1, 2]);
  assert.deepEqual(O.seasonsOf([]), []);
  assert.deepEqual(O.seasonsOf(null), []);
});

test("series navigation: season summary keeps parent progress", () => {
  const eps = [{ season: 1, episode: 1 }, { season: 1, episode: 2 },
    { season: 2, episode: 1 }];
  const watched = new Set(["S1 E1"]);
  const s1 = O.seasonSummary(eps, 1, watched);
  assert.equal(s1.total, 2); assert.equal(s1.watched, 1);
  assert.equal(s1.complete, false); assert.equal(s1.next.episode, 2);
  const s2 = O.seasonSummary(eps, 2, new Set(["S2 E1"]));
  assert.equal(s2.complete, true); assert.equal(s2.next, null);
});

test("separate entries: seasons split in catalog, parent id kept", () => {
  const eps = [
    { season: 1, episode: 1, released: "2018-07-14", thumbnail_url: "a.jpg" },
    { season: 1, episode: 2, released: "2018-07-21" },
    { season: 2, episode: 1, released: "2025-07-07", thumbnail_url: "b.jpg" },
  ];
  assert.deepEqual(O.seasonIndexEntry(eps), [
    { season: 1, count: 2, year: "2018", thumb: "a.jpg",
      poster: null, summary: null, name: null },
    { season: 2, count: 1, year: "2025", thumb: "b.jpg",
      poster: null, summary: null, name: null },
  ]);
  const show = { id: "tt1", title: "Grand Blue", media_type: "series", year: "2018" };
  const movie = { id: "tt2", title: "Film", media_type: "movie" };
  const index = { tt1: O.seasonIndexEntry(eps) };
  // Unified: one entry per series, untouched.
  assert.deepEqual(O.expandSeasonEntries([show, movie], index, "unified"),
    [show, movie]);
  // Separate: one catalog entry per season, same canonical parent
  // id (lists/progress stay attached), season year on the entry.
  const out = O.expandSeasonEntries([show, movie], index, "separate");
  assert.equal(out.length, 3);
  assert.deepEqual(out.slice(0, 2).map((i) => [i.id, i._seasonEntry.season, i.year]),
    [["tt1", 1, "2018"], ["tt1", 2, "2025"]]);
  assert.equal(out[0]._seasonEntry.parentTitle, "Grand Blue");
  assert.equal(out[2], movie);
  // Unknown or single-season series are never guessed apart.
  const unknown = { id: "tt3", title: "New Show", media_type: "series" };
  assert.deepEqual(O.expandSeasonEntries([unknown], index, "separate"), [unknown]);
  const single = { ...show, id: "tt4" };
  assert.deepEqual(O.expandSeasonEntries([single],
    { tt4: [{ season: 1, count: 12, year: "2020", thumb: null }] }, "separate"),
    [single]);
  // Episodes carried on the item itself also expand, filtered.
  const withEps = { ...show, episodes: eps };
  const split = O.expandSeasonEntries([withEps], {}, "separate");
  assert.deepEqual(split.map((i) => i.episodes.length), [2, 1]);
});

test("season entries: derived sequel label, own poster, no duplicates", () => {
  const eps = [
    { season: 1, episode: 1, released: "2018-07-14", thumbnail_url: "a.jpg" },
    { season: 2, episode: 1, released: "2025-07-07", thumbnail_url: "b.jpg" },
    { season: 3, episode: 1, released: "2026-07-06", thumbnail_url: "c.jpg" },
  ];
  const show = { id: "tt1", title: "Grand Blue", media_type: "series",
    year: "2018", poster_url: "parent.jpg", overview: "parent" };
  const index = { tt1: O.seasonIndexEntry(eps).map((s) => s.season === 2
    ? { ...s, poster: "s2.jpg", summary: "season two" } : s) };
  const out = O.expandSeasonEntries([show, show, { ...show }], index, "separate");
  // Parent repeated three times still yields exactly one entry
  // per season — no duplicate cards, no bare parent beside them.
  assert.deepEqual(out.map((i) => i._seasonEntry.season), [1, 2, 3]);
  assert.equal(out[0]._seasonEntry.relationKind, "original");
  assert.equal(out[1]._seasonEntry.relationKind, "sequel");
  assert.equal(out[1]._seasonEntry.sequelOfSeason, 1);
  assert.equal(out[2]._seasonEntry.sequelOfSeason, 2);
  // Season 2 carries its own poster/summary; others fall back.
  assert.equal(out[1].poster_url, "s2.jpg");
  assert.equal(out[1].overview, "season two");
  assert.equal(out[0].poster_url, "parent.jpg");
  // A pre-expanded entry plus its parent collapses the same way.
  const mixed = O.expandSeasonEntries([out[1], show], index, "separate");
  assert.deepEqual(mixed.map((i) => i._seasonEntry.season), [2, 1, 3]);
  assert.equal(O.dedupeCatalogEntries([show, out[0], out[0]]).length, 1);
});

test("related works: spin-offs/sequels are never seasons", () => {
  assert.equal(O.relationKind("SPIN_OFF"), "spinOff");
  assert.equal(O.relationKind("SEQUEL"), "sequel");
  assert.equal(O.relationKind("PARENT"), "parent");
  assert.equal(O.relationKind("SIDE_STORY"), "sideStory");
  assert.equal(O.relationKind("WHATEVER"), "other");
  for (const r of ["SEQUEL", "SPIN_OFF", "PARENT", "SIDE_STORY", "OTHER"])
    assert.equal(O.isSeasonRelation(r), false);
});

test("anime library: statuses normalize, junk rejected", () => {
  for (const s of ["watching","completed","planning","hold","dropped"])
    assert.equal(O.animeLibStatus(s), s);
  assert.equal(O.animeLibStatus("bogus"), null);
  assert.equal(O.ANIME_LIB_STATUSES.length, 5);
});

test("anime filters: genre/tag, format, status, season, studio, length", () => {
  const a = { genres: ["Animation","Action"], tags: ["Shounen"], format: "TV",
    status: "RELEASING", season: "FALL", studio: "MAPPA", episodesTotal: 24 };
  assert.equal(O.animeMatches(a, { genre: "Shounen" }), true);
  assert.equal(O.animeMatches(a, { genre: "Romance" }), false);
  assert.equal(O.animeMatches(a, { format: "TV", status: "RELEASING",
    season: "FALL", studio: "MAPPA", eps: "mid" }), true);
  assert.equal(O.animeMatches(a, { eps: "short" }), false);
  assert.equal(O.animeMatches({ episodesTotal: null }, { eps: "long" }), false);
  assert.equal(O.animeMatches(a, {}), true);
});

test("anime sort: popularity, rating, date, az", () => {
  const items = [{ title: "B", rating: "9.0", year: "2020", popularity: 10 },
    { title: "A", rating: "7.0", year: "2024", popularity: 99 }];
  assert.equal(O.sortAnime(items, "popularity")[0].title, "A");
  assert.equal(O.sortAnime(items, "rating")[0].title, "B");
  assert.equal(O.sortAnime(items, "date")[0].title, "A");
  assert.equal(O.sortAnime(items, "az")[0].title, "A");
});

test("related works: grouped, deduped across providers, chronological", () => {
  const groups = O.groupRelatedWorks([
    { id: "tt2", title: "Sequel", year: "2020", _relationKind: "sequel" },
    { id: "tt1", title: "Prequel", year: "2010", _relationKind: "prequel" },
    { id: "tt3", title: "Spin", year: "2015", _relationKind: "spinOff" },
    { id: "tt3", title: "Spin", year: null, rating: "8.0", _relationKind: "other" },
    { id: "tt4", title: "Remake", year: "2024", _relationKind: "derivative" },
    { id: "", title: "Junk", _relationKind: "sequel" },
  ]);
  assert.deepEqual(groups.map((g) => g.group), ["mainline", "spinoff", "derived"]);
  assert.deepEqual(groups[0].items.map((i) => i.title), ["Prequel", "Sequel"]);
  assert.equal(groups[1].items.length, 1); // duplicate card removed
  assert.equal(groups[1].items[0]._relationKind, "spinOff"); // specific kind kept
  assert.equal(groups[1].items[0].rating, "8.0"); // richer metadata merged
  assert.equal(O.relationGroup("basedOn"), "derived");
  assert.equal(O.relationGroup("whatever"), "versions");
});
