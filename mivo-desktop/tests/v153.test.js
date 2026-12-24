// v1.5.3: YouTube trailer embed, character age sanitising,
// favorite episodes, toast coalescing, audited source priority.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const orch = require("../src/orchestrator.js");
const main = fs.readFileSync(path.join(__dirname, "..", "src/main.js"), "utf8");

test("trailer embed URL only for validated YouTube ids", () => {
  assert.equal(orch.youtubeTrailerEmbedUrl("dQw4w9WgXcQ"),
    "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&rel=0&playsinline=1");
  assert.equal(orch.youtubeTrailerEmbedUrl(""), null);
  assert.equal(orch.youtubeTrailerEmbedUrl(null), null);
  assert.equal(orch.youtubeTrailerEmbedUrl("x"), null);
  assert.equal(orch.youtubeTrailerEmbedUrl("abc/def?autoplay=0"), null);
  assert.equal(orch.youtubeTrailerEmbedUrl('"><script>'), null);
  // The modal uses the embed; episode/movie extraction is untouched.
  // v1.8.150: behaviour, not the exact call text - the modal passes
  // options now, and what matters is that the id comes from the item
  // and the URL is a nocookie embed of that id.
  assert.match(main, /youtubeTrailerEmbedUrl\(\s*item\.trailer_youtube_id/);
  const embed = orch.youtubeTrailerEmbedUrl("dQw4w9WgXcQ",
    { api: true, origin: "https://tauri.localhost" });
  assert.ok(embed.startsWith("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?"), embed);
  assert.ok(embed.includes("enablejsapi=1"),
    "the handshake needs the JS API switched on");
  assert.match(main, /frame\.src = "about:blank"/);
});

test("deceased actor age is age at death, never 130", () => {
  const now = Date.UTC(2026, 11, 16);
  assert.equal(orch.ageFromDates("1895-06-01", "1970-06-02", now), 75);
  assert.equal(orch.ageFromDates("1895-06-01", null, now), null);
  assert.equal(orch.ageFromDates("1990-01-10", null, now), 36);
  assert.equal(orch.ageFromDates("1990-12-20", null, now), 35);
  assert.equal(orch.ageFromDates("garbage", null, now), null);
  const facts = orch.sanitizeCharacterFacts(
    { birthday: "1895-06-01", actorAge: 131, age: "130" }, now);
  assert.equal(facts.actorAge, null);
  assert.equal(facts.age, null);
  const dead = orch.sanitizeCharacterFacts(
    { birthday: "1895-06-01", deathday: "1970-06-02", actorAge: 131 }, now);
  assert.equal(dead.actorAge, 75);
  assert.equal(dead.deathday, "1970-06-02");
});

test("character age ranges and fictional ages survive", () => {
  assert.equal(orch.sanitizeCharacterAge("17-18"), "17-18");
  assert.equal(orch.sanitizeCharacterAge("unknown"), null);
  assert.equal(orch.sanitizeCharacterAge("1000", { fictional: true }), "1000");
  assert.equal(orch.sanitizeCharacterAge("1000"), null);
  const facts = orch.sanitizeCharacterFacts(
    { age: "1000", voice: true, actorAge: 40 });
  assert.equal(facts.age, "1000");
  assert.equal(facts.actorAge, 40);
});

test("anime descriptions prefer MyAnimeList in code paths", () => {
  assert.match(main, /mergeMalCharacterBios\(aniRows, malRows\)/);
  assert.match(main, /r\.bioSource = "mal"/);
  assert.match(main, /charBioPlan\(\{/); // v1.7.0: MAL is anime-only
  assert.match(main, /"v5\|"/); // stale v3 ages/bios invalidated
  assert.match(main, /wdt:P570/); // Wikidata death date
  assert.match(main, /c\.person\?\.deathday/); // TVMaze death date
});

test("favorite episodes normalize, dedupe and toggle", () => {
  const item = { id: "tt123", title: "Show", media_type: "series",
    poster_url: "p", adult: false };
  const ep = { season: 1, episode: 2, name: "Two", still: "s.jpg" };
  const added = orch.toggleFavoriteEpisode([], item, ep, 100);
  assert.equal(added.added, true);
  assert.equal(added.list.length, 1);
  assert.equal(added.list[0].episode.still, "s.jpg");
  assert.equal(added.list[0].key, orch.favoriteEpisodeKey("tt123", 1, 2));
  const dup = orch.normalizeFavoriteEpisodes([...added.list, ...added.list]);
  assert.equal(dup.length, 1);
  const removed = orch.toggleFavoriteEpisode(added.list, item, ep, 200);
  assert.equal(removed.added, false);
  assert.equal(removed.list.length, 0);
  assert.equal(orch.normalizeFavoriteEpisode({ item, episode: {} }), null);
  assert.match(main, /data-a="ep-fav"/);
  assert.match(main, /libTab === "favepisodes"/);
  assert.match(main, /favoriteEpisodes: favEpisodes\(\)/);
});

test("server/source toasts coalesce by family", () => {
  const last = { msg: "Switching to another server…",
    family: orch.toastFamily("Switching to another server…"), at: 1000 };
  assert.equal(orch.shouldShowToast("جارٍ التحويل لسيرفر تاني…", last, 2000), false);
  assert.equal(orch.shouldShowToast("Switching to another server…", last, 20000), true);
  assert.equal(orch.toastFamily("Finding the best quality…"), "source-search");
  assert.equal(orch.toastFamily("كل السيرفرات فشلت للعنوان ده."), "source-failed");
  assert.equal(orch.shouldShowToast("Added to favorites", last, 2000), true);
});

test("audited source priority orders the fast lane", () => {
  const wecima = { priority: 1 }, top = { priority: 70 };
  assert.ok(orch.sourcePriorityScore(wecima) > orch.sourcePriorityScore(top));
  const anim3rb = { animePriority: 1, priority: 90 };
  const hianime = { animePriority: 2, priority: 90 };
  assert.ok(orch.sourcePriorityScore(anim3rb, true)
    > orch.sourcePriorityScore(hianime, true));
  assert.equal(orch.sourcePriorityScore(wecima, true), 0);
  // Scheduling: five-provider fast lane, one immediate plugin
  // worker, embeds first-three, DOWN/guessed plugins demoted.
  assert.match(main, /fastLane = 5/);
  assert.match(main, /workerIdx >= 1/);
  assert.match(main, /laneGate\(i, animeEp \? 1 : 4, animeEp \? 6000 : 1800\)/);
  assert.match(main, /pl\.status != null && \+pl\.status === 0/);
  assert.match(main, /x\.guessed \? 6 : 0/);
  assert.match(main, /pl\.status != null && Number\.isFinite\(\+pl\.status\)/);
});
