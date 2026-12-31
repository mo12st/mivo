const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const css = fs.readFileSync(__dirname + "/../src/details-pass2.css", "utf8");
const ps1 = fs.readFileSync(__dirname + "/../scripts/ci-screenshots.ps1", "utf8");
test("top bar fits 1024: avatar cannot be pushed off-screen", () => {
  assert.match(css, /#top \.prof-top[^{]*\{flex:none\}/);
  assert.match(css, /#top \.sbar\{width:170px!important/);
  assert.match(css, /overflow-x:hidden/);
});
test("welcome bilingual title stacks", () => {
  assert.match(css, /\.welcome h2 span\{display:block/);
});
test("harness captures client area, clicks real back/play, player != details", () => {
  assert.match(ps1, /GetClientRect/);
  assert.match(ps1, /ClickAt 170 64 "details-back"/);
  assert.match(ps1, /ClickAt 147 438 "watch-now"/);
  assert.match(ps1, /player shot identical to details/);
});
