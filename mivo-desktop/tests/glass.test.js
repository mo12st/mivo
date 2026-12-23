// The one glass exception (owner's call, 2026-12-23): "glass surfaces may
// use backdrop-filter, and nothing else may use shadow, blur or filter.
// One surface per page, one layer, no repetition."
//
// The app-wide reset still switches every filter off for the Core 2 Duo
// target. This pins the single carve-out: one selector, one surface, and
// nothing else in the shipped source may ask for a backdrop filter.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { glassBlock } = require("./glass-exception");

const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8").replace(/\r\n/g, "\n");
const css = read("src/styles.css");
const block = glassBlock(css);

test("the glass exception exists and is one block at the end of the sheet", () => {
  assert.ok(block.length > 0, "no glass exception block");
  assert.ok(css.trimEnd().endsWith(block.trimEnd()), "the exception is the last thing in styles.css");
});

test("one surface, one layer: the filter is on .d-overview only", () => {
  // The sheet carries older backdrop-filter declarations that the reset
  // neutralises (they are not !important, so the global reset beats them
  // whatever their specificity). What must stay singular is the set that
  // actually reaches the compositor: a blur that is !important. The
  // -webkit- twin is the same surface, not a second one.
  const live = [...css.matchAll(/(?<!-webkit-)backdrop-filter\s*:([^;}]*)/g)]
    .filter((m) => /!important/.test(m[1]) && !/^\s*none/.test(m[1]));
  assert.equal(live.length, 1, "exactly one backdrop-filter wins over the reset");
  assert.match(live[0][1], /blur\(var\(--glass-blur\)\)/);
  const rules = block.match(/[^{}]+\{[^{}]*backdrop-filter[^{}]*\}/g) || [];
  assert.equal(rules.length, 1, "one rule carries it");
  assert.match(rules[0].trim(), /^\.d-overview\s*\{/, "the details description panel");
  assert.match(rules[0], /backdrop-filter:blur\(var\(--glass-blur\)\)/);
  assert.match(rules[0], /-webkit-backdrop-filter:blur\(var\(--glass-blur\)\)/);
  // The reset is !important, so the exception has to be too.
  assert.match(rules[0], /backdrop-filter:[^;]*!important/);
});

test("the exception buys blur and nothing else", () => {
  assert.equal((block.match(/box-shadow\s*:/g) || []).length, 0, "no shadow in the exception");
  assert.equal((block.match(/[^-]filter:blur/g) || []).length, 0, "no plain filter blur");
  assert.match(block, /--glass-blur:\d+px/, "the radius is one named number");
});

test("no other shipped source asks for a backdrop filter", () => {
  const files = ["src/index.html", "src/main.js"];
  for (const f of files) {
    const src = read(f);
    assert.ok(!/backdrop-filter\s*:\s*blur/.test(src), f);
  }
});
