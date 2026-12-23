// The cast section is a horizontal row of cards on every page that shows
// it. On the season page the container was a plain <div id="cast-list">
// with no class, so each .cm (a fixed-width block) stacked in a narrow
// column at the edge of a full-width section: his Stone Ocean page, cast
// in a 76px strip with the rest of the page empty.
//
// The rule this pins: the container that holds cast cards is the thing
// that lays them out, so it must carry .cast (display:flex), and every
// place that renders one must use it.
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");
const css = read("src/styles.css");

test(".cast is the flex row that lays the cards out", () => {
  const rule = css.split("\n").find((l) => /^\.cast\{/.test(l)) || "";
  assert.match(rule, /display:flex/);
  assert.match(rule, /overflow-x:auto/);
});

test("every cast container carries the class that lays it out", () => {
  const tags = main.match(/<div[^>]*id="cast-list"[^>]*>/g) || [];
  assert.ok(tags.length >= 2, "details page and season page both render one");
  // The class may carry a second layout class after it (the About panel's
  // cast line is `.cast cast-line`), but .cast has to be on the container:
  // that is the thing this guard exists to protect.
  for (const tag of tags)
    assert.match(tag, /class="cast(?:\s|")/, `cast container without .cast: ${tag}`);
});

test("the season page's cast section is a .cast row", () => {
  assert.match(main,
    /<div class="sec" id="sec-cast"><h3>\$\{t\("castCrew"\)\}<\/h3>\s*<div class="cast" id="cast-list">/);
});

test("the cast card template opens and closes the same number of divs", () => {
  // The same guard the home card template has: an unbalanced div turns
  // a row into a column one level up, which is how both of tonight's
  // layout defects looked.
  const start = main.indexOf('<div class="cm" data-a="char-open"');
  const end = main.indexOf('}).join(""); };', start);
  assert.ok(start > 0 && end > start, "cast card template not found");
  const tpl = main.slice(start, end);
  const opens = (tpl.match(/<div/g) || []).length;
  const closes = (tpl.match(/<\/div>/g) || []).length;
  assert.equal(opens, closes, `cast card template: ${opens} <div vs ${closes} </div>`);
  assert.equal(opens, 2, "one .cm wrapper and one .cav");
});
