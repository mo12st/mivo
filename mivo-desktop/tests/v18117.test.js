const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");
const main = read("src/main.js");
const css = read("src/styles.css");

test("version is 1.8.118 everywhere", () => {
  assert.strictEqual(JSON.parse(read("package.json")).version, "1.8.118");
  assert.ok(read("src-tauri/Cargo.toml").includes('version = "1.8.118"'));
  assert.strictEqual(JSON.parse(read("src-tauri/tauri.conf.json")).version, "1.8.118");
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
  assert.ok(main.includes("parseEpLabel(cardItem.episode_label), 900)"));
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
