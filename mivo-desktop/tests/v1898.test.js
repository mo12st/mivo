// v1.8.107: movies still fell to branded Arabic sources (his
// 2026-12-19 22:12 verdict: anime near-perfect, movies still
// Arabic). Foreign movie extraction proven live: the vidrift
// embed keyed by TMDB id carries direct HLS in HTML (movie +
// TV), manifest 200 only with the embed page as Referer.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");
const lib = read("src-tauri/src/lib.rs");
const R = require("../src/ranking.js");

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

test("foreign clean sources head the movie hunt, Miruro heads anime", () => {
  assert.deepEqual(R.CORE_TIER.film, ["SFlix", "HydraHD"]);
  assert.equal(R.CORE_TIER.anime[0], "Miruro");
  const P = (n) => ({ internalName: n, name: n });
  const plan = R.planCoreOrder(
    [P("TopCinema"), P("Akwam"), P("HydraHD"), P("SFlix")], {},
    { anime: false });
  assert.deepEqual(plan.order.map((p) => p.internalName),
    ["SFlix", "HydraHD", "TopCinema", "Akwam"]);
});

test("SFlix and HydraHD construct the proven vidrift embed from TMDB id", () => {
  assert.ok(lib.includes("embed.vidrift.net/embed/movie/{tmdb}"));
  assert.ok(lib.includes("embed.vidrift.net/embed/tv/{tmdb}/"));
  assert.ok(lib.includes("embed.vidrift.net/embed/movie/{t}"));
  assert.ok(lib.includes("embed.vidrift.net/embed/tv/{t}/"));
  // proven-direct families race first, flood capped
  assert.ok(lib.includes('t.contains("vidrift.")'));
  assert.ok(lib.includes("targets.truncate(6)")) // v1.8.139 extractor flood cap;
});

test("late links/extraction answers are used, not dropped", () => {
  assert.ok(main.includes("withLateAnswer(invoke(\"provider_links\""));
  assert.ok(main.includes("withLateAnswer(invoke(\"extract_stream\""));
  assert.ok(main.includes("const useLinks = (lateLinks)"));
});

test("anime clean path untouched", () => {
  assert.ok(lib.includes("fn miruro_streams"));
  assert.ok(lib.includes('track == "sub"'));
  assert.equal(R.cleanlinessOf({ source: "SFlix" }), "unknown");
  assert.equal(R.cleanlinessOf({ source: "TopCinema" }), "dirty");
});
