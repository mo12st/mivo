// v1.8.132: his Made in Abyss: Mezameru Shinpi log (21:27Z).
// Miruro served a 1480s TV episode and a 6294s sibling film for
// the 71-minute film, one wrong-work verdict poisoned all 18
// Miruro candidates, and AniWatch/Anikage answered JSON.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ORCH = require("../src/orchestrator.js");
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8")
  .replace(/\r\n/g, "\n");

const WANT = ["Made in Abyss: Mezameru Shinpi",
  "Made in Abyss: Awakening Mystery"];
const FILM = { anime: true, year: 2026 };

test("anime film: plain series entry and sibling film rejected", () => {
  assert.equal(ORCH.resultMatchScore(WANT, ["Made in Abyss"], FILM),
    -Infinity);
  assert.equal(ORCH.resultMatchScore(WANT,
    ["Made in Abyss: Dawn of the Deep Soul"], FILM), -Infinity);
  assert.equal(ORCH.resultMatchScore(WANT,
    ["Made in Abyss: Journey's Dawn"], FILM), -Infinity);
  assert.ok(ORCH.resultMatchScore(WANT,
    ["Made in Abyss: Mezameru Shinpi"], FILM) >= 4);
  assert.ok(ORCH.resultMatchScore(WANT,
    ["Made in Abyss: Awakening Mystery"], FILM) >= 4);
});

test("anime film hunt queries: full title and alt before core", () => {
  const q = ORCH.huntTitleQueries("Made in Abyss: Mezameru Shinpi",
    { anime: true, year: 2026,
      altTitles: ["Made in Abyss: Awakening Mystery"] });
  assert.equal(q[0], "made in abyss mezameru shinpi");
  assert.equal(q[1], "made in abyss awakening mystery");
  assert.ok(q.indexOf("made in abyss") > 1);
});

test("wrong-work rejection is stream-scoped, not provider-wide", () => {
  const main = read("src/main.js");
  assert.ok(main.includes("STREAM_SCOPED_REJECTIONS"));
  assert.ok(main.includes('set.add(`id:${identity}`)'));
  assert.ok(main.includes("markProviderRejected(ctx.item, ctx.episode, gateCand, verdict.category)"));
  assert.ok(main.includes("markProviderRejected(playCtx.item, playCtx.episode, dead, category)"));
});

test("api/json endpoints route to extractor, never the player", () => {
  const lib = read("src-tauri/src/lib.rs");
  assert.ok(lib.includes("fn looks_like_api_endpoint"));
  assert.ok(lib.includes('kind == "direct" && looks_like_api_endpoint(&url)'));
});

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

test("movie embed families expanded, foreign IMDb-keyed", () => {
  const main = read("src/main.js");
  for (const host of ["embed.vidsrc.pk/movies/", "vidsrc.xyz/embed/movie/",
      "vidsrc.cc/v2/embed/movie/", "player.smashy.stream/movie/"])
    assert.ok(main.includes(host), host);
  const lib = read("src-tauri/src/lib.rs");
  assert.ok(lib.includes("fn tmdb_id_in_page"));
  assert.ok(lib.includes("vidrift_embed(&t, season, episode)"));
});

const mainAll = read("src/main.js");
test("anime hub loaders fetch without browse boxes", () => {
  assert.match(mainAll, /!box && !animeHubOn\(\)/);
  assert.match(mainAll, /data-a="anime-retry"/);
  assert.match(mainAll, /"anime-retry":/);
  assert.doesNotMatch(mainAll, /if \(!invoke \|\| animeRowsLoading\)/);
});
test("empty anime rows are never cached for 6h", () => {
  assert.match(mainAll, /if \(rows\.airing\.length \|\| rows\.fresh\.length\)/);
});
test("home refresh survives missing cache and never races itself", () => {
  assert.match(mainAll, /if \(!home\?\.rails\) home = \{ rails: \[\] \}/);
  assert.match(mainAll, /refreshHomeInflight/);
});
test("details payload cannot erase the episode list", () => {
  assert.match(mainAll, /mergeEpisodeLists\(prev\.episodes/);
  assert.match(mainAll, /episodeArtTried\.delete\(key\)/);
});

test("derived poster never borrows parent collage", () => {
  const art = ORCH.seasonPageArt({ poster_url: "parent.jpg" }, {}, "ep.jpg");
  assert.equal(art.poster, "ep.jpg");
  assert.equal(ORCH.seasonPageArt({ poster_url: "p.jpg" }, {}, null).poster, null);
});
test("poster upgrade applies to cards, episodes empty is honest", () => {
  const m = read("src/main.js");
  // Items 11/12: upgrade is priority-only now; cards keep the
  // light cover instead of every card downloading extraLarge.
  assert.match(m, /const upgrade = upgradeUrl \|\| \(priority && ORCH\?\.artUpgradeUrl/);
  assert.match(m, /if \(!eps\.length\) return `<p class="src-note">/);
  assert.match(m, /st\.watched === 0 \? ""/);
  // v1.8.146: the panel line counts AUDIO renditions and used to be named
  // hlsTracks, which read as "no tracks at all" for a stream with muxed
  // audio. It names what it counts now, and carries the subtitle count.
  assert.match(m, /audio-panel audioTracks=/);
  assert.match(m, /hlsSubTracks=/);
});

test("anime fast lane is proven sources only, manifest fails fast", () => {
  const m = read("src/main.js");
  assert.match(m, /seriesPin \? 3 : 5/);
  assert.match(m, /manifestLoadingMaxRetry: 0/);
});
