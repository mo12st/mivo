// v1.7.8: normal portrait posters everywhere (user rejected the
// v1.7.4 wide landscape backdrop cards).
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (p) => fs.readFileSync(path.join(__dirname, p), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("../src/main.js");
const css = read("../src/styles.css");

test("no landscape card option or .lc styling remains", () => {
  assert.ok(!main.includes("landscape:"));
  assert.ok(!main.includes("o.landscape"));
  assert.ok(!css.includes(".lc"));
  assert.ok(!main.includes('class="bdg"'));
});

test("cards render the normal poster artwork at 2:3", () => {
  // v1.8.60: the art sits in the card's one media slot so the hover
  // trailer can occupy the same box instead of stacking over it.
  assert.ok(main.includes('<div class="poster"><div class="media">${art(i)}</div>'));
  assert.ok(css.includes(".poster{position:relative;aspect-ratio:2/3"));
  assert.ok(css.includes(".mc .poster{aspect-ratio:2/3}"));
  // Ranked Top 10 keeps its number beside a portrait poster.
  assert.ok(css.includes(".mc.ranked .poster{width:150px}"));
});

test("home/library/profile rails use normal posters, wider caps", () => {
  // F direction: Continue Watching is one of the three places a wide
  // card is allowed, because the progress run needs the width.
  assert.ok(main.includes('add(t("contWatch"), hist, { noExpand: true, wide: true })'));
  assert.ok(main.includes('Carousel(t("contWatch"), cont, { noExpand: true, wide: true })'));
  // v1.8.139: Egyptian rails pass the same name+year+art contract
  // and no-duplicate filter as every other Home rail (egM/egS).
  assert.ok(main.includes('Carousel(t("egyptianMovies"), egM, { all: "movies", cap: 10 })'));
  assert.ok(main.includes("const railCardOk ="));
  assert.ok(main.includes("shown.slice(0, 10)"));
  // Hero stays a backdrop (16:9 surface, not a card).
  assert.ok(main.includes("art(i, true, k === spIdx"));
});
