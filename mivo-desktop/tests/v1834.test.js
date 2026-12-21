// v1.8.38: filter-bypass audit across all surfaces (follow-up to the
// v1.8.33 anime-hub rail fix). Custom lists that render titles without
// Grid/Carousel must apply the same Not Interested exclusion at render;
// search grid mode must not hide Not Interested titles while searching.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8").replace(/\r\n/g, "\n");
const main = read("src/main.js");

test("version is 1.8.64 everywhere", () => {
  assert.equal(JSON.parse(read("package.json")).version, "1.8.142");
  assert.ok(read("src-tauri/Cargo.toml").includes('version = "1.8.142"'));
  assert.equal(JSON.parse(read("src-tauri/tauri.conf.json")).version, "1.8.142");
});

test("anime hub Continue Watching respects Not Interested", () => {
  assert.ok(main.includes(
    "const cont = continueWatching(20).filter((i) => isAnime(i) && allowedContent(i) && !inNotInt(i.id));"));
});

test("custom title lists hide Not Interested at render", () => {
  // Watch-page More Like This (Details Carousel already hid at render;
  // the similar cache can predate the marking).
  assert.ok(main.includes(
    "const sim = watchCtx?.similar ? hideNotInt(filterContent(watchCtx.similar)) : watchCtx?.similar;"));
  // Related Works on Details/season pages.
  assert.ok(main.includes("const list = hideNotInt(filterContent(rawList));"));
  assert.ok(main.includes(
    "list = hideNotInt(filterContent(await relatedFor(item)))"));
  // Character-modal appearances (person-works Grid already hid them).
  assert.ok(main.includes(
    "const list = hideNotInt(filterContent([...works.values()]));"));
  // Person/studio works count matches what its Grid renders.
  assert.ok(main.includes(
    "const visibleItems = ctx?.items ? hideNotInt(filterContent(ctx.items)) : null;"));
});

test("search grid finds Not Interested titles like list mode", () => {
  assert.ok(main.includes(': D.mode === "grid" ? Grid(a, null, !!D.q.trim())'));
  // Browse (no query) still hides them, in filterData and entries.
  assert.ok(main.includes("const hide = searching ? null : notIntIds();"));
  assert.ok(main.includes(
    "const entries = catalogEntries(uniqItems(D.q.trim() ? a : hideNotInt(a)));"));
});
