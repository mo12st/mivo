// v1.8.15 poster quality: his screenshot (Chainsmoker Cat) —
// anime posters low quality with the title text cropped/missing
// and no title treatment. AniList extraLarge sat in poster_alt_url
// as a failure fallback only and never upgraded the painted
// 230px large cover; the 1900x400 banner strip stretched over a
// 72vh hero; cover-crop in the 2:3 details box ate poster text.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");
const css = read("src/styles.css");
const ORCH = require("../src/orchestrator.js");
const LARGE = "https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx1-abc.jpg";
const XL = "https://s4.anilist.co/file/anilistcdn/media/anime/cover/extraLarge/bx1-abc.jpg";
const BANNER = "https://s4.anilist.co/file/anilistcdn/media/anime/banner/1-abc.jpg";

test("details poster upgrades large cover to extraLarge", () => {
  assert.strictEqual(
    ORCH.artUpgradeUrl({ poster_alt_url: XL }, LARGE, false), XL);
  // Persisted items that only kept the large cover still derive it.
  assert.strictEqual(ORCH.artUpgradeUrl({}, LARGE, false), XL);
  assert.strictEqual(ORCH.artUpgradeUrl({},
    LARGE.replace("/large/", "/medium/"), false), XL);
  // Already sharp / unknown art: no pointless upgrade download.
  assert.strictEqual(ORCH.artUpgradeUrl({ poster_alt_url: XL }, XL, false), null);
  assert.strictEqual(ORCH.artUpgradeUrl({}, "https://x.test/p.jpg", false), null);
  assert.strictEqual(ORCH.artUpgradeUrl({}, null, false), null);
});

test("metahub and MAL twins keep working", () => {
  assert.strictEqual(ORCH.artUpgradeUrl({},
    "https://images.metahub.space/poster/small/tt123/img", false),
    "https://images.metahub.space/poster/medium/tt123/img");
  assert.strictEqual(ORCH.artUpgradeUrl({},
    "https://images.metahub.space/background/small/tt123/img", true),
    // Item 11: medium ceiling, not the 477KB large.
    "https://images.metahub.space/background/medium/tt123/img");
  assert.strictEqual(ORCH.artUpgradeUrl({},
    "https://cdn.myanimelist.net/images/anime/1234/5678.jpg", false),
    "https://cdn.myanimelist.net/images/anime/1234/5678l.jpg");
  assert.strictEqual(ORCH.artUpgradeUrl({},
    "https://cdn.myanimelist.net/images/anime/1234/5678l.jpg", false), null);
});

test("AniList banner strip is recognised and loses hero ranking", () => {
  assert.strictEqual(ORCH.isStripBanner(BANNER), true);
  assert.strictEqual(ORCH.isStripBanner(LARGE), false);
  assert.strictEqual(ORCH.isStripBanner(null), false);
  const base = { id: "anilist:1", title: "Chainsmoker Cat",
    overview: "x".repeat(80), rating: "7.1", year: "2026",
    genres: ["Animation", "Comedy"], poster_url: LARGE };
  const strip = ORCH.heroScore({ ...base, backdrop_url: BANNER });
  const real = ORCH.heroScore({ ...base,
    backdrop_url: "https://images.metahub.space/background/medium/tt1/img" });
  const posterOnly = ORCH.heroScore(base);
  assert.ok(real > strip && strip > posterOnly);
});

test("wiring: upgrade gate, strip hero, title treatment, whole poster", () => {
  assert.match(main, /ORCH\.artUpgradeUrl\(i, first, backdrop\)/);
  // Cards keep the light cover; only priority posters upgrade.
  assert.match(main, /const upgrade = upgradeUrl \|\| \(priority && ORCH\?\.artUpgradeUrl/);
  assert.match(main, /dback-strip/);
  assert.match(main, /class="title-fx"/);
  assert.match(css, /\.dposter \.art img\{object-fit:contain/);
  assert.match(css, /\.dback-strip\{height:clamp\(380px,52vh,560px\)\}/);
  assert.match(css, /h1\.title-fx\{/);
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
