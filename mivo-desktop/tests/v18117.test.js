const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");
const main = read("src/main.js");
const css = read("src/styles.css");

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

test("silent update check never repaints the page (self-refresh)", () => {
  assert.ok(main.includes('if (!silent && view === "settings") render();'));
  assert.ok(!main.includes('status: "checking" };\n  render();'));
});

test("home refresh does not repaint per rail when snapshot painted", () => {
  assert.ok(main.includes("const hadRails = home.rails.length > 0;"));
  assert.ok(main.includes("!hadRails && home.rails.length <= 1"));
});

test("readiness strip paints only on change (flicker)", () => {
  assert.ok(main.includes("if (box.__sig !== html)"));
});

test("card hover does not warm HLS or hunt instantly (hangs)", () => {
  assert.ok(!main.includes("ensureHls().catch(() => {});\n      intentPrefetch"));
  assert.ok(main.includes('ev.type === "focusin" ? 250 : 600'));
});

test("TMDB id lookup retries flaky Wikidata (movie servers)", () => {
  const block = main.slice(main.indexOf("async function tmdbIdFor"),
    main.indexOf("const proxyStreamUrl"));
  assert.ok(block.includes("attempt < 3"));
  assert.ok(block.includes("700 * (attempt + 1)"));
});

test("card A Editorial applied", () => {
  assert.ok(css.includes("Card A Editorial"));
  assert.ok(css.includes(".mc .cap b{"));
});

const O = require("../src/orchestrator.js");
test("Frieren short/romaji identity passes", () => {
  assert.ok(O.huntTitleQueries("Frieren: Beyond Journey's End",
    { season: 1, episode: 19 })[0] === "frieren");
  assert.ok(O.resultMatchScore(["Frieren: Beyond Journey's End"],
    ["Sousou no Frieren"], { season: 1, episode: 19, anime: true }) >= 4);
});
test("Dark Knight sequel rejected, exact passes", () => {
  assert.strictEqual(O.resultMatchScore(["The Dark Knight"],
    ["The Dark Knight Rises"], { movie: true }), -Infinity);
  assert.ok(O.resultMatchScore(["The Dark Knight"],
    ["The Dark Knight"], { movie: true }) >= 4);
});
