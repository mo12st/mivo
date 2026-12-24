// v1.8.107: his orders — «قولتك مفيش مصادر عربيه» (no Arabic
// sources at all, not last resort), «لازم ميفشلش» (foreign-only
// must still succeed: Harry Potter short-query hunt), and the
// series server pin for speed on reopen/next episode.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const O = require("../src/orchestrator.js");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");
const lib = read("src-tauri/src/lib.rs");

test("no Arabic source in either provider table", () => {
  assert.ok(!main.includes('language: "ar", verified'));
  // Provider specs only (v1.8.145): a subtitle hit that names Arabic is
  // not a streaming source, and the guard is about sources.
  assert.ok(!/ProviderSpec \{[^\n]*language: "ar"/.test(lib));
  for (const n of ["TopCinema", "Wecima", "Faselhd", "MyCimaProvider",
      "Akwam", "CimaClub", "Witanime", "Egibest"])
    assert.ok(!main.includes(`internalName: "${n}"`), n);
});

test("Arabic sources excluded however they arrive", () => {
  const x = O.excludedPlaybackSource;
  for (const c of [
    { source: "TopCinema", url: "https://cdn.example/a.m3u8" },
    { internalName: "WecimaProvider" },
    { source: "Server", url: "https://wecima.cc/watch/1" },
    { source: "Server", referer: "https://mycima.fly/movie/1" },
    { internalName: "SomePlugin", language: "ar", tvTypes: ["Movie"] },
    { source: "Akwam", sourceLang: "ar" },
  ]) assert.equal(x(c), true, JSON.stringify(c));
  for (const c of [
    { source: "SFlix", url: "https://cdn.example/a.m3u8" },
    { source: "Miruro", title: "Harry Potter", url: "https://x.top/a.m3u8" },
  ]) assert.equal(x(c), false, JSON.stringify(c));
  assert.ok(lib.includes('"topcinema"') && lib.includes('"wecima"'));
});

test("Harry Potter: short query is foreground", () => {
  // Live 2026-12-19: SFlix full-title search = no results,
  // "harry potter and" = philosophers-stone page (TMDB 671,
  // Vidrift HLS manifest 200 with embed Referer).
  const q = O.huntTitleQueries("Harry Potter and the Sorcerer's Stone",
    { year: 2001 });
  assert.ok(q.slice(0, 2).includes("harry potter and"), q.join(" | "));
});

test("series pin: identity only, pinned provider first, fallback hunt", () => {
  assert.ok(main.includes('store("mivo.seriesPin.v1"'));
  assert.ok(main.includes("series-pin saved provider="));
  assert.ok(main.includes("series-pin provider="));
  assert.ok(main.includes("seriesPin ? 3 : 5")); // v1.8.139 pin + backups
  const pinBlock = main.slice(main.indexOf("const seriesPinOf"),
    main.indexOf("function rememberSource"));
  assert.ok(!/rawUrl:.*pin|url: rawUrl/.test(pinBlock),
    "pin never stores a signed URL");
  assert.ok(pinBlock.includes("quality:") && pinBlock.includes("audioLang:")
    && pinBlock.includes("subLang:"));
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
