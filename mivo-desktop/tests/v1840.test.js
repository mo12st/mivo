// v1.8.40: Concept C "Gem Vault Editorial" applied as a
// reorganization, not a theme swap (his words: invent a
// different organization, not the same one). The app is now a
// vault catalogue: split exhibition hero over a numbered index
// bar, Vault Index strip browsing by room with real counts,
// numbered editorial rails with an index column, Details as a
// dossier with a sticky section index, Library/Discover tabs
// and filters in a sticky index column, Watch ledger column.
// Standing rules preserved: gem once top-start, profile
// top-end, no sidebar, portrait posters, no source names or
// invented data on ordinary surfaces, no blur/glass.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");
const css = read("src/styles.css");
const layer = css.slice(css.indexOf("v1.8.40 — Concept C"));

test("hero is a split exhibition plate, not full-bleed text over art", () => {
  assert.ok(main.includes('class="spot spot-hero vault-hero" id="spot"'));
  assert.ok(main.includes('class="spot spot-hero hub-hero vault-hero"'));
  assert.ok(layer.includes(
    ".vault-hero .slide{display:grid;grid-template-columns:minmax(330px,37%) minmax(0,1fr)"));
  assert.ok(layer.includes(".vault-hero .spot-img{grid-column:2"));
  assert.ok(layer.includes(".vault-hero .sc{position:relative;grid-column:1"));
  assert.ok(layer.includes(".vault-hero .shade{display:none}"));
  // featured works become a numbered catalogue index bar
  assert.ok(layer.includes(
    ".vault-hero .spot-thumbs{inset-inline:0;bottom:0;display:grid;grid-auto-flow:column"));
});

test("Vault Index strip browses by room with real loaded counts", () => {
  assert.ok(main.includes('class="vault-index"'));
  assert.ok(main.includes('vaultIndex:"The Vault Index"'));
  assert.ok(main.includes('vaultIndex:"فهرس الخزنة"'));
  for (const room of ["movies", "tv", "anime", "animation", "library"])
    assert.ok(main.includes(`["${room}",`), `${room} room missing`);
  assert.ok(main.includes('data-a="nav" data-to="${k}"'));
  assert.ok(main.includes("visibleAll.filter((i) => i.media_type === \"movie\").length"));
  assert.ok(main.includes("return html + vaultIndex + railNotice + body"));
});

test("rails are numbered editorial sections with an index column", () => {
  assert.ok(main.includes('class="rail vault-rail${o.ranked'));
  assert.ok(main.includes('class="rh vault-rh"><span class="vault-no"'));
  assert.ok(main.includes('<span class="vault-count">${items.length}</span>'));
  assert.ok(layer.includes("counter-reset:vault-rail"));
  assert.ok(layer.includes(
    ".vin-home .vault-rail,.vin-library .vault-rail,.hub .vault-rail{display:grid;grid-template-columns:198px minmax(0,1fr)"));
  assert.ok(layer.includes(
    ".vault-no::before{content:counter(vault-rail,decimal-leading-zero)}"));
  // anime hub rails share the same organization
  assert.ok(main.includes('class="rail hub-rail vault-rail"'));
});

test("Details is a dossier with a sticky section index", () => {
  assert.ok(main.includes('class="vin dwrap vault-details"'));
  assert.ok(layer.includes(".vault-details .dback{height:clamp(380px,52vh,560px);border:1px solid var(--line)"));
  assert.ok(layer.includes(".vault-details .dbody{display:grid;grid-template-columns:196px minmax(0,1fr)"));
  assert.ok(layer.includes(".vault-details .dbody>.dtabs{grid-column:1;grid-row:1/span 30;position:sticky;top:96px;flex-direction:column"));
  assert.ok(layer.includes(".vault-details .er{background:none;border-bottom:1px solid var(--line)"));
  // gem facet cut on the poster plate
  assert.ok(layer.includes(".vault-details .dposter{border-radius:3px;clip-path:polygon(0 0,calc(100% - 20px) 0,100% 20px,100% 100%,0 100%)}"));
});

test("Library and Discover move tabs/filters into an index column", () => {
  assert.ok(main.includes('class="vin vin-library vault-library"'));
  assert.ok(main.includes('class="tabs vault-tabs" role="tablist"'));
  assert.ok(layer.includes(".vault-library{display:grid;grid-template-columns:224px minmax(0,1fr)"));
  assert.ok(layer.includes(".vault-library>.vault-tabs{grid-column:1;grid-row:2/span 30;position:sticky;top:96px;flex-direction:column"));
  assert.ok(main.includes('class="vault-discover-grid"><aside class="vault-filters">'));
  assert.ok(main.includes('</aside><div class="vault-results">'));
  assert.ok(layer.includes(".vault-discover-grid{display:grid;grid-template-columns:248px minmax(0,1fr)"));
  assert.ok(layer.includes(".vault-filters{position:sticky;top:96px"));
});

test("Watch gets a ledger episode column; chrome is an index bar", () => {
  assert.ok(main.includes('class="vin watch-wrap vault-watch"'));
  assert.ok(layer.includes(".vault-watch .watch-side{border-inline-start:1px solid var(--line)"));
  assert.ok(layer.includes("#side{top:13px;height:46px;padding:4px;border-radius:4px"));
  assert.ok(layer.includes("#side .ni.on{background:var(--text);color:var(--bg);box-shadow:inset 0 -3px 0 var(--red)}"));
  // gem once in the top bar, profile stays top-end, no sidebar
  assert.equal((main.match(/<div class="brand" aria-label="Mivo">/g) || []).length, 1);
  assert.ok(main.includes('class="prof-top'));
  assert.ok(!layer.includes("backdrop-filter"));
});

test("organization collapses cleanly at small and short windows", () => {
  assert.ok(layer.includes("@media(max-width:980px)"));
  assert.ok(layer.includes(".vault-hero .slide{grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(210px,44%) minmax(0,1fr)}"));
  assert.ok(layer.includes("@media(max-height:680px)"));
  assert.ok(layer.includes(".spot-hero.vault-hero{height:430px}"));
  assert.ok(layer.includes(".vault-details .dback{height:280px}"));
});

test("version is 1.8.40 everywhere", () => {
  assert.equal(JSON.parse(read("package.json")).version, "1.8.40");
  assert.ok(read("src-tauri/Cargo.toml").includes('version = "1.8.40"'));
  assert.equal(JSON.parse(read("src-tauri/tauri.conf.json")).version, "1.8.40");
  assert.ok(read("src-tauri/Cargo.lock")
    .includes('name = "mivo-desktop"\nversion = "1.8.40"'));
  assert.ok(read("package.json").includes("tests/v1840.test.js"));
});
