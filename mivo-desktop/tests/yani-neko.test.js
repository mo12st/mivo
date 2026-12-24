// "Yani Neko": searching the name returned the mini-anime and never the
// television series, and every one of the series' twelve episode cards
// carried a mini title. Two causes, both covered here.
//
// 1. The series is filed in Cinemeta as "Chainsmoker Cat" (tt39551330)
//    and in AniList as "Yani Neko" (207141). One work, two names: the
//    names merge onto the row that is already there, no second entry.
// 2. Its Cinemeta entry keeps 24 mini episodes in season 0 and the 12
//    real episodes in season 1. Season inference chained the minis into
//    season 1 and the merge wrote a mini title onto every real row.
const test = require("node:test");
const assert = require("node:assert");
const O = require("../src/orchestrator.js");

const miniNames = Array.from({ length: 24 }, (_, i) => `"Yani Neko" Mini Anime #${i + 1}`);
const realNames = [
  "I'm Yani Neko, Nya", "Meet My Juniors, Nya", "I'm More Straight Than Funny, Nya",
  "Freaks All Around Me, Nya", "Nya Nya Nya Nya Nya", "A Cat's Life, Nya",
  "Smoke Break, Nya", "Two Faces, Nya", "The Long Way Home, Nya",
  "Nothing But Trouble, Nya", "One More Puff, Nya", "Still Yani Neko, Nya",
];

const yaniVideos = () => [
  ...miniNames.map((name, i) => ({ season: 0, episode: i + 1, name })),
  ...realNames.map((name, i) => ({ season: 1, episode: i + 1, name })),
];

test("a second list filed beside a numbered season stays specials", () => {
  const r = O.assignUnnumberedSeasons(yaniVideos());
  const s0 = r.episodes.filter((e) => +e.season === 0);
  const s1 = r.episodes.filter((e) => +e.season === 1);
  assert.equal(r.episodes.length, 36, "no row is dropped");
  assert.equal(s0.length, 24, "the minis stay where the source filed them");
  assert.equal(s1.length, 12, "the series keeps its own twelve");
  assert.equal(r.moved, 0, "nothing was chained into the numbered season");
  assert.deepEqual(s1.map((e) => e.name).sort(), [...realNames].sort());
  assert.ok(s0.every((e) => /Mini Anime #\d+$/.test(e.name)));
});

test("the series page shows twelve rows whose names are the series'", () => {
  const item = { id: "tt39551330", title: "Chainsmoker Cat",
    episodes: O.normalizeEpisodes(yaniVideos()) };
  const assigned = O.assignUnnumberedSeasons(item.episodes);
  const rows = O.cinemetaEpisodeRows(assigned.episodes,
    { ...item, episodes: assigned.episodes });
  assert.equal(rows.length, 12, "twelve episode rows");
  assert.deepEqual(rows.map((r) => r.name).sort(), [...realNames].sort());
  assert.ok(!rows.some((r) => /Mini Anime/.test(r.name || "")),
    "no mini title on a series row");
});

test("the row builder never emits a season-0 row", () => {
  const rows = O.cinemetaEpisodeRows([
    { season: 0, episode: 1, name: '"Yani Neko" Mini Anime #1' },
    { season: 1, episode: 1, name: "I'm Yani Neko, Nya" },
  ], { id: "tt39551330" });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].name, "I'm Yani Neko, Nya");
});

test("the series under its other name is one work, not two", () => {
  const series = { id: "tt39551330", title: "Chainsmoker Cat", alt_titles: [] };
  const anilist = { id: "anilist:207141", title: "Yani Neko",
    romajiTitle: "Yani Neko", nativeTitle: "ヤニねこ" };
  assert.equal(O.sameSearchWork(series, anilist), false,
    "different names are not the same work on names alone");
  const merged = O.withAltTitles(series,
    [anilist.title, anilist.romajiTitle, anilist.nativeTitle]);
  assert.ok(merged.alt_titles.includes("Yani Neko"));
  assert.ok(merged.alt_titles.includes("ヤニねこ"));
  assert.equal(merged.title, "Chainsmoker Cat", "the catalogue title stays");
  assert.equal(O.sameSearchWork(merged, anilist), true,
    "and the merged row answers to the typed name");
});

test("the mini keeps its own entry and its own count", () => {
  const mini = { id: "tt46984178", title: "Yani Neko Mini-Anime",
    episodes: O.normalizeEpisodes(Array.from({ length: 22 },
      (_, i) => ({ season: 1, episode: i + 1, name: "" }))) };
  const series = { id: "tt39551330", title: "Chainsmoker Cat" };
  assert.equal(O.sameSearchWork(mini, series), false,
    "the mini is a separate work with its own page");
  assert.equal(mini.episodes.length, 22);
});

test("the page reads the name the card read", () => {
  // Cinemeta's search index calls tt46984178 "Yani Neko Mini-Anime"
  // and its meta record calls it "Chainsmoker Cat Mini Anime". The
  // page used to show the second and the card the first, so the work
  // had two names in two places and only one of them found it.
  const card = { id: "tt46984178", title: "Yani Neko Mini-Anime",
    alt_titles: ["Yani Neko Mini"] };
  const det = { id: "tt46984178", title: "Chainsmoker Cat Mini Anime",
    media_type: "series", episodes: [] };
  const merged = O.preferCatalogueLabel({ ...card, ...det }, card);
  assert.equal(merged.title, "Yani Neko Mini-Anime", "the card's label wins");
  assert.ok(merged.alt_titles.includes("Chainsmoker Cat Mini Anime"),
    "and the provider's meta name is kept as an alternate");
  assert.ok(merged.alt_titles.includes("Yani Neko Mini"));
  assert.ok(!merged.alt_titles.includes("Yani Neko Mini-Anime"),
    "the title is not repeated as an alternate");
});

test("a deep link with no card keeps the provider's name", () => {
  const det = { id: "tt46984178", title: "Chainsmoker Cat Mini Anime" };
  assert.equal(O.preferCatalogueLabel({ ...det }, null).title,
    "Chainsmoker Cat Mini Anime");
  assert.equal(O.preferCatalogueLabel({ ...det }, { title: "  " }).title,
    "Chainsmoker Cat Mini Anime");
  const same = O.preferCatalogueLabel({ ...det }, { title: "chainsmoker cat mini anime" });
  assert.equal(same.title, "Chainsmoker Cat Mini Anime", "same name, no rewrite");
  assert.equal(same.alt_titles, undefined);
});

// The AniList page for anilist:207141 showed the mini's titles on all
// twelve rows while the catalogue page showed the right ones. Every
// live source carried the series' own names, so the wrong ones came
// from rows already stored: the 7-day episode-art cache written before
// the season fix, and the merge rule that never replaced a name.
const anilistItem = () => ({ id: "anilist:207141", media_type: "series",
  episodesTotal: 12, episodes: Array.from({ length: 12 }, (_, i) => ({
    season: 1, episode: i + 1, name: "Episode " + (i + 1),
    overview: null, thumbnail_url: null, released: null, rating: null })) });
const miniRows = (n = 24) => Array.from({ length: n }, (_, i) => ({
  season: 1, episode: i + 1, name: `"Yani Neko" Mini Anime #${i + 1}`, _src: "cinemeta" }));

test("a list longer than the work is not this work's list", () => {
  const item = anilistItem();
  // The list is cut by season rather than rejected whole (2026-12-23): the
  // whole-list rejection kept the mini's titles out and threw the stills
  // away with them, so a row of episodes could show empty plates.
  const chained = O.rowsForWork(miniRows(24), item);
  assert.equal(chained.length, 12,
    "a 24-row list filed in the work's own season is cut to the work's twelve");
  assert.ok(chained.every((r) => +r.episode <= 12), "no row past the work's count survives");
  // The real filing: Cinemeta keeps the specials in season 0 and the
  // series' own twelve in season 1. The specials must stay out, and the
  // work's own rows must arrive with their art.
  const realFiling = [
    ...Array.from({ length: 24 }, (_, i) => ({ season: 0, episode: i + 1,
      name: `"Yani Neko" Mini Anime #${i + 1}`, thumbnail_url: null, _src: "cinemeta" })),
    ...Array.from({ length: 12 }, (_, i) => ({ season: 1, episode: i + 1,
      name: null, thumbnail_url: "https://img.example/w185/ep" + (i + 1) + ".jpg", _src: "cinemeta" })),
  ];
  const kept = O.rowsForWork(realFiling, item);
  assert.equal(kept.length, 12, "the specials are not this work's rows");
  assert.ok(kept.every((r) => +r.season === 1), "nothing from the specials' season survives");
  assert.ok(kept.every((r) => !/Mini Anime/.test(r.name || "")), "no mini title survives");
  assert.ok(kept.every((r) => /w185\/ep\d+\.jpg$/.test(r.thumbnail_url || "")), "the stills survive");
  const own = Array.from({ length: 12 }, (_, i) => ({ season: 1, episode: i + 1, name: `t${i + 1}` }));
  assert.equal(O.rowsForWork(own, item).length, 12, "the work's own 12 rows pass");
  assert.equal(O.rowsForWork(miniRows(24), { episodes: [] }).length, 24,
    "with no count to compare against, nothing is dropped");
});

test("a stored name two sources contradict is corrected, one source is not", () => {
  const stale = anilistItem();
  for (const e of stale.episodes) e.name = `"Yani Neko" Mini Anime #${e.episode}`;
  const one = Array.from({ length: 12 }, (_, i) => ({ season: 1, episode: i + 1,
    name: `Real ${i + 1}`, _src: "cinemeta" }));
  const two = [...one, ...Array.from({ length: 12 }, (_, i) => ({ season: 1,
    episode: i + 1, name: `Wording ${i + 1}`, _src: "tvmaze" }))];
  const a = O.mergeEpisodeMetadata(stale.episodes, one, stale);
  assert.equal(a.episodes[0].name, '"Yani Neko" Mini Anime #1',
    "one source alone never rewrites a stored name");
  const b = O.mergeEpisodeMetadata(stale.episodes, two, stale);
  assert.equal(b.episodes[0].name, "Wording 1", "two sources that disagree correct it");
  assert.ok(!b.episodes.some((e) => /Mini Anime/.test(e.name || "")));
});

test("the AniList page ends with the series' own twelve names", () => {
  const item = anilistItem();
  const rows = [...O.rowsForWork(miniRows(24), item),
    ...Array.from({ length: 12 }, (_, i) => ({ season: 1, episode: i + 1,
      name: realNames[i], _src: "tvmaze" }))];
  const merged = O.mergeEpisodeMetadata(item.episodes, rows, item);
  assert.equal(merged.episodes.length, 12);
  assert.deepEqual(merged.episodes.map((e) => e.name), realNames);
});

test("the audit names a disputed row without touching it", () => {
  // One source offering a different name is not enough to rewrite a
  // stored title, but it is enough to say so in the log.
  const stale = anilistItem();
  for (const e of stale.episodes) e.name = `"Yani Neko" Mini Anime #${e.episode}`;
  const one = [{ season: 1, episode: 1, name: "Real 1", _src: "cinemeta" }];
  const m = O.mergeEpisodeMetadata(stale.episodes, one, stale);
  assert.equal(m.renamed, 0, "nothing corrected on one source");
  assert.equal(m.disputed.length, 1);
  assert.equal(m.disputed[0].episode, 1);
  assert.equal(m.disputed[0].held, '"Yani Neko" Mini Anime #1');
  assert.equal(m.disputed[0].offered, "real 1");
  assert.equal(m.disputed[0].sources, 1);
  // Two sources: corrected, and counted as corrected rather than disputed.
  const two = [...one, { season: 1, episode: 1, name: "Wording 1", _src: "tvmaze" }];
  const m2 = O.mergeEpisodeMetadata(stale.episodes, two, stale);
  assert.equal(m2.renamed, 1);
  assert.equal(m2.disputed.length, 0);
  // A clean page says nothing at all.
  const clean = O.mergeEpisodeMetadata(anilistItem().episodes, [], {});
  assert.equal(clean.renamed, 0);
  assert.equal(clean.disputed.length, 0);
});
