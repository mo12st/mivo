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
  assert.equal(h.container, "hls"); assert.equal(h.seekable, null); // unknown until metadata
  // Embed pages are extractor inputs, never playable sources.
  assert.equal(O.normalizeSource({ url: "https://p.example/e", kind: "embed" }, "b"), null);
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

test("source selection: quality, cap, dub, no-embed rule, downgrade flag", () => {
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
  const embedOnly = [{ url: "https://p.example/e", kind: "embed", quality: 1080 }];
  assert.equal(O.selectSource(embedOnly), null);
  // Even an explicit allowEmbedFallback cannot revive an embed.
  assert.equal(O.selectSource(embedOnly, { allowEmbedFallback: true }), null);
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

test("derived parts: only a named part with own identity qualifies", () => {
  const jojo = { id: "tt1", title: "JoJo's Bizarre Adventure",
    media_type: "series", poster_url: "parent.jpg",
    backdrop_url: "parent-bg.jpg", trailer_youtube_id: "seriesTr" };
  // Named part + own poster + own trailer (Stone Ocean): derived.
  assert.equal(O.isDerivedSeason(jojo,
    { season: 5, name: "Stone Ocean", poster: "stone.jpg",
      trailer: "stoneTr" }), true);
  // v1.7.1: name+poster IS identity — Golden Wind/Stardust had no
  // proven own trailer and stayed unseparated (only Stone Ocean
  // split). Trailer is learned/shown, never the gate.
  assert.equal(O.isDerivedSeason(jojo,
    { season: 4, name: "Golden Wind", poster: "golden.jpg" }), true);
  assert.equal(O.isDerivedSeason(jojo,
    { season: 5, name: "Stone Ocean", poster: "stone.jpg",
      trailer: "seriesTr" }), true);
  // Ordinary season, fresh poster only (Rick and Morty S8): no.
  assert.equal(O.isDerivedSeason(jojo,
    { season: 8, name: null, poster: "s8.jpg" }), false);
  assert.equal(O.isDerivedSeason(jojo,
    { season: 8, name: "Season 8", poster: "s8.jpg" }), false);
  // Named part but parent's poster: no proof of own identity.
  assert.equal(O.isDerivedSeason(jojo,
    { season: 5, name: "Stone Ocean", poster: "parent.jpg" }), false);
  // Unnamed season with own poster+banner+trailer package: derived.
  assert.equal(O.isDerivedSeason(jojo,
    { season: 3, name: null, poster: "p3.jpg",
      backdrop: "bg3.jpg", trailer: "tr3" }), true);
  // Banner without trailer (or vice versa) is not the package.
  assert.equal(O.isDerivedSeason(jojo,
    { season: 3, name: null, poster: "p3.jpg", backdrop: "bg3.jpg" }), false);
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

test("derived parts: parent stays, named part added beside it", () => {
  const eps = [
    { season: 1, episode: 1, released: "2012-10-06", thumbnail_url: "a.jpg" },
    { season: 5, episode: 1, released: "2021-12-01", thumbnail_url: "b.jpg" },
    { season: 6, episode: 1, released: "2026-03-01", thumbnail_url: "c.jpg" },
  ];
  assert.deepEqual(O.seasonIndexEntry(eps), [
    { season: 1, count: 1, year: "2012", thumb: "a.jpg",
      poster: null, backdrop: null, trailer: null, summary: null, name: null },
    { season: 5, count: 1, year: "2021", thumb: "b.jpg",
      poster: null, backdrop: null, trailer: null, summary: null, name: null },
    { season: 6, count: 1, year: "2026", thumb: "c.jpg",
      poster: null, backdrop: null, trailer: null, summary: null, name: null },
  ]);
  const show = { id: "tt1", title: "JoJo's Bizarre Adventure",
    media_type: "series", year: "2012", poster_url: "parent.jpg" };
  const movie = { id: "tt2", title: "Film", media_type: "movie" };
  // Ordinary seasons (no own name/poster): one entry, untouched —
  // there is no layout option that splits every season.
  const plain = { tt1: O.seasonIndexEntry(eps) };
  assert.deepEqual(O.expandSeasonEntries([show, movie], plain), [show, movie]);
  // Stone Ocean learned with its own name+poster: parent entry
  // plus one derived entry under the part's own title, same
  // canonical id, sequel-of-previous-season label data.
  const index = { tt1: O.seasonIndexEntry(eps).map((x) => x.season === 5
    ? { ...x, name: "Stone Ocean", poster: "stone.jpg",
        trailer: "stoneTr", summary: "Jolyne's story" } : x) };
  const out = O.expandSeasonEntries([show, show, movie], index);
  assert.equal(out.length, 3);
  assert.equal(out[0], show);
  assert.equal(out[1].title, "Stone Ocean");
  assert.equal(out[1].poster_url, "stone.jpg");
  assert.equal(out[1].overview, "Jolyne's story");
  assert.equal(out[1].id, "tt1");
  assert.equal(out[1]._seasonEntry.season, 5);
  assert.equal(out[1]._seasonEntry.relationKind, "sequel");
  assert.equal(out[1]._seasonEntry.sequelOfSeason, 1);
  assert.equal(out[1]._seasonEntry.parentTitle, show.title);
  assert.equal(out[2], movie);
  // Unknown or single-season series are never guessed apart.
  const unknown = { id: "tt3", title: "New Show", media_type: "series" };
  assert.deepEqual(O.expandSeasonEntries([unknown], index), [unknown]);
  // Parent + derived entry + duplicate derived collapse cleanly;
  // the parent is never dropped beside its derived part.
  const mixed = O.expandSeasonEntries([out[1], show, out[1]], index);
  assert.deepEqual(mixed.map((i) => i._seasonEntry?.season || 0), [5, 0]);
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


test("smart title match: exact episode beats wrong episode/sequel/year", () => {
  const want = "Grand Blue Dreaming";
  const exact = O.titleMatchScore(want, "Grand Blue Dreaming الحلقة 3",
    { season: 1, episode: 3, year: 2018 });
  const wrongEp = O.titleMatchScore(want, "Grand Blue Dreaming الحلقة 4",
    { season: 1, episode: 3, year: 2018 });
  const partial = O.titleMatchScore(want, "Grand Blue",
    { season: 1, episode: 3, year: 2018 });
  assert.ok(exact > wrongEp && exact > partial);
  assert.ok(O.titleMatchScore("Dune", "Dune 2021", { year: 2021 })
    > O.titleMatchScore("Dune", "Dune 2 2024", { year: 2021 }));
  assert.ok(O.titleMatchScore("JoJo", "JoJo S6E2", { season: 6, episode: 2 })
    > O.titleMatchScore("JoJo", "JoJo S6E3", { season: 6, episode: 2 }));
});

test("server health: proven fast server beats flaky, streak cools down", () => {
  const now = 1_000_000_000_000;
  const good = { ok: 9, fail: 1, extractOk: 8, extractFail: 1,
    msTotal: 20000, msSamples: 10, quality: 1080, last: now };
  const flaky = { ok: 1, fail: 9, extractOk: 1, extractFail: 8,
    msTotal: 120000, msSamples: 10, quality: 480, last: now };
  assert.ok(O.serverHealthScore(good, now) > O.serverHealthScore(flaky, now));
  const streak = { ...good, streak: 3, lastFail: now };
  const recovered = { ...good, streak: 3, lastFail: now - 2 * 3600000 };
  assert.ok(O.serverHealthScore(streak, now) < O.serverHealthScore(good, now) - 100);
  assert.ok(O.serverHealthScore(recovered, now) > O.serverHealthScore(streak, now));
  assert.equal(O.bayesianRate(0, 0), 0.5);
});

test("MMR rerank diversifies and host interleave alternates failover", () => {
  const items = [
    { id: "a", g: "action", s: 1 }, { id: "b", g: "action", s: .99 },
    { id: "c", g: "drama", s: .9 }, { id: "d", g: "action", s: .8 },
  ];
  const out = O.mmrRerank(items, (i) => i.s,
    (x, y) => x.g === y.g ? 1 : 0, { lambda: .6, limit: 3 });
  assert.deepEqual(out.map((i) => i.id), ["a", "c", "b"]);
  const cands = [
    { url: "https://h1/1" }, { url: "https://h1/2" },
    { url: "https://h1/3" }, { url: "https://h2/1" },
  ];
  const mixed = O.interleaveByHost(cands, (c) => new URL(c.url).hostname);
  assert.deepEqual(mixed.map((c) => c.url),
    ["https://h1/1", "https://h2/1", "https://h1/2", "https://h1/3"]);
});

test("relation normalization: Wikidata follows/followedBy direction", () => {
  // P155: related work came before this one; P156: it comes after.
  assert.equal(O.relationKind("follows"), "prequel");
  assert.equal(O.relationKind("FOLLOWS"), "prequel");
  assert.equal(O.relationKind("followedBy"), "sequel");
  assert.equal(O.relationKind("FOLLOWED_BY"), "sequel");
  assert.equal(O.relationKind("partOf"), "partOf");
  assert.equal(O.relationKind("basedOn"), "basedOn");
  const groups = O.groupRelatedWorks([
    { id: "tt9", title: "Next", year: "2026", _relationKind: "followedBy" },
    { id: "tt8", title: "Prev", year: "2020", _relationKind: "follows" },
  ]);
  assert.equal(groups[0].group, "mainline");
  assert.deepEqual(groups[0].items.map((i) => i._relationKind),
    ["prequel", "sequel"]);
});

test("readiness: verified-only summary, config-fingerprinted cache key", () => {
  const sum = O.summarizeReadiness([
    { url: "https://a/1", qualityNum: 1080, audioLang: "original" },
    { url: "https://a/2", qualityNum: 720, audioLang: "ar" },
    { url: "https://a/3", qualityNum: 1080, audioLang: "ar" },
    { url: "", qualityNum: 2160, audioLang: "fr" },
    null,
  ]);
  assert.equal(sum.ready, true);
  assert.equal(sum.count, 3);
  assert.deepEqual(sum.qualities, [1080, 720]);
  assert.equal(sum.bestQuality, 1080);
  // Only audio actually returned is listed — no invented French dub.
  assert.deepEqual(sum.audio, [{ kind: "original", count: 1 },
    { kind: "ar", count: 2 }]);
  assert.equal(O.summarizeReadiness([]).ready, false);
  const fp1 = O.configFingerprint(["prov:a", "ext:x"]);
  const fp2 = O.configFingerprint(["prov:a", "ext:y"]);
  assert.notEqual(fp1, fp2);
  assert.equal(fp1, O.configFingerprint(["prov:a", "ext:x"]));
  const item = { id: "tt1234567", title: "Show", media_type: "series" };
  assert.equal(O.discoveryCacheKey(item, { season: 1, episode: 2 }, fp1),
    "imdb:tt1234567:S01E02|" + fp1);
  // Episodes never share a discovery cache entry.
  assert.notEqual(
    O.discoveryCacheKey(item, { season: 1, episode: 2 }, fp1),
    O.discoveryCacheKey(item, { season: 1, episode: 3 }, fp1));
});

test("nextEpisodeOf crosses seasons, null at the end", () => {
  const eps = [{ season: 2, episode: 1 }, { season: 1, episode: 2 },
    { season: 1, episode: 1 }];
  assert.deepEqual(O.nextEpisodeOf(eps, 1, 2), { season: 2, episode: 1 });
  assert.equal(O.nextEpisodeOf(eps, 2, 1), null);
  assert.equal(O.nextEpisodeOf(eps, 9, 9), null);
  assert.equal(O.nextEpisodeOf([], 1, 1), null);
});

test("anime vs animation: only Japanese animation is anime", () => {
  const anim = (extra) => ({ id: "tt1", genres: ["Animation", "Comedy"], ...extra });
  // Verified anime: Japan primary, AniList/MAL identity, Japanese audio.
  assert.equal(O.animationKind(anim({ country: "Japan" })), "anime");
  assert.equal(O.animationKind(anim({ country: "Japan, United States" })), "anime");
  assert.equal(O.animationKind({ id: "anilist:21", genres: ["Action"] }), "anime");
  assert.equal(O.animationKind(anim({ language: "Japanese" })), "anime");
  // Western cartoons and other countries' animation are Animation.
  assert.equal(O.animationKind(anim({ country: "United States" })), "animation");
  assert.equal(O.animationKind(anim({ country: "United States, France, Japan" })), "animation");
  assert.equal(O.animationKind(anim({ country: "China" })), "animation");
  assert.equal(O.animationKind(anim({ country: "South Korea" })), "animation");
  // No origin proof: Animation, never guessed into the Anime section.
  assert.equal(O.animationKind(anim({})), "animation");
  // Live action is neither.
  assert.equal(O.animationKind({ id: "tt2", genres: ["Drama"], country: "Japan" }), null);
  assert.equal(O.isAnimeWork(anim({ country: "Japan" })), true);
  assert.equal(O.isAnimationWork(anim({ country: "United States" })), true);
  assert.equal(O.isAnimatedWork(anim({ country: "United States" })), true);
});

test("nav stack: back returns to the previous page, no duplicates, bounded", () => {
  let s = [];
  s = O.navPush(s, { key: "discover|anime", scroll: 900 });
  s = O.navPush(s, { key: "details|tt1", scroll: 0 });
  // Re-entering the same page replaces the top (fresh scroll), it
  // does not stack a second copy Back would land on again.
  s = O.navPush(s, { key: "details|tt1", scroll: 1400 });
  assert.equal(s.length, 2);
  assert.equal(s.at(-1).scroll, 1400);
  assert.equal(s.pop().key, "details|tt1");
  assert.equal(s.pop().key, "discover|anime");
  assert.equal(s.length, 0);
  let big = [];
  for (let i = 0; i < 80; i++) big = O.navPush(big, { key: "p" + i });
  assert.equal(big.length, 60);
  assert.equal(big[0].key, "p20");
});
