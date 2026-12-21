// v1.8.38: his screenshot — an AniList anime playing with only
// "Original audio", subtitles Off, and red E4..E9 placeholders.
// Causes: subtitle discovery required a tt id AniList works never
// carry; HiAnime dub embeds lost their variant in extraction (and
// the 200ms race grace / 8-server cap dropped them); episode-art
// sources had no Cinemeta rows and no TVMaze search fallback.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");
const lib = read("src-tauri/src/lib.rs");
const ORCH = require("../src/orchestrator.js");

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

test("auto subtitle follows the user's choice exactly", () => {
  const hits = { ar: [{}], en: [{}] };
  assert.equal(ORCH.autoSubtitleLang("en", hits), "en");
  assert.equal(ORCH.autoSubtitleLang("ar", hits), "ar");
  assert.equal(ORCH.autoSubtitleLang("off", hits), null);
  // Chosen language missing: no silent substitution.
  assert.equal(ORCH.autoSubtitleLang("fr", hits), null);
  assert.equal(ORCH.autoSubtitleLang("ar", {}), null);
  // Six rules: auto-load takes the chosen language from any
  // real source (stream/HLS/online), never a substitute.
  assert.ok(main.includes("o.lang === settings.subLang"));
  // A carried track in another language does not override choice.
  assert.ok(main.includes("opts.subCarry.lang === settings.subLang"));
});

test("subtitle discovery resolves the IMDb id for AniList works", () => {
  assert.ok(main.includes("function resolveImdbId(item)"));
  assert.ok(main.includes("if (!subImdbId) subImdbId = await resolveImdbId(item);"));
  assert.ok(!main.includes("!/^tt\\d+$/.test(item.id)) {\n      entry.state"));
  assert.ok(main.includes("imdbId: subImdbId"));
});

test("dub variant survives extraction into the audio panel", () => {
  assert.equal(ORCH.dubKindFromEmbedUrl(
    "https://zokoanime.video/stream/mal/9253/5/dub"), "en");
  assert.equal(ORCH.dubKindFromEmbedUrl(
    "https://megaplay.buzz/stream/s-2/123/sub"), null);
  assert.equal(ORCH.dubKindFromEmbedUrl(
    "https://example.com/dub/5", "ar"), "ar");
  assert.ok(lib.includes("fn dub_kind_of_embed"));
  assert.ok(lib.includes("fn select_sub_dub_embeds"));
  assert.ok(lib.includes("rename = \"audioLang\""));
  assert.ok(main.includes("audioLang: l.audioLang || null"));
  // Pending dub target earns the longer extraction grace.
  assert.ok(lib.includes("if dub_pending { 700 }")); // grace_ms_for v1.8.132
});

test("HLS subtitle renditions are listed and auto-picked", () => {
  assert.ok(main.includes("hls?.subtitleTracks"));
  assert.ok(main.includes("data-subkey")); // every track its own row
  assert.ok(main.includes("hls.subtitleTrack = -1"));
});

test("episode art gains Cinemeta rows and TVMaze search fallback", () => {
  const item = { year: "2026",
    episodes: [1, 2, 3].map((episode) => ({ season: 1, episode })) };
  const rows = ORCH.cinemetaEpisodeRows([
    { season: 1, episode: 1, name: "Old", thumbnail_url: "a.jpg",
      released: "2020-01-01" },
    { season: 2, episode: 1, name: "New One", thumbnail_url: "b.jpg",
      released: "2026-01-01" },
    { season: 2, episode: 2, name: "Episode 2", thumbnail_url: "c.jpg",
      released: "2026-01-08" },
  ], item);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].season, 1);
  assert.equal(rows[0].thumbnail_url, "b.jpg");
  assert.equal(rows[1].name, null); // generic name stays honest
  // No year/count match across seasons: honest empty.
  assert.deepEqual(ORCH.cinemetaEpisodeRows([
    { season: 1, episode: 1, released: "2019-01-01" },
    { season: 2, episode: 1, released: "2020-01-01" },
    { season: 2, episode: 2, released: "2020-01-08" },
  ], { year: "2026", episodes: item.episodes }), []);
  assert.ok(main.includes("episodeRowsCinemeta(item)"));
  assert.ok(main.includes("https://api.tvmaze.com/search/shows?q="));
  assert.ok(main.includes('"v3|" + normHistId(item.id)'));
});
