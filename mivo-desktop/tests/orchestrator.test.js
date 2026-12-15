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
