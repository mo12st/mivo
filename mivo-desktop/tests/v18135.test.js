// v1.8.137: lite gaps — hover scale specificity defeated lite,
// hover trailer/backdrop/art downloads ungated, banner 1920px
// upgrade ungated, lite class only after boot (hero shrink flash).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js"), css = read("src/styles.css");
test("version is 1.8.145", () => {
  assert.equal(JSON.parse(read("package.json")).version, "1.8.145");
});
test("lite hover scale actually loses", () => {
  assert.ok(css.includes("body.lite .mc.hv:not(.ranked):hover"));
  assert.ok(!css.includes("body.lite .hcap{display:none!important}")); // superseded v1.8.139
  assert.ok(!css.includes("body.lite .poster,body.lite .dposter{clip-path:none}")); // superseded v1.8.139
});
test("lite gates hover downloads and banner upgrade", () => {
  assert.ok(main.includes("if (liteMode()) return; // no YouTube embed decode"));
  assert.ok(main.includes("if (liteMode()) return; // full-viewport crossfade"));
  assert.ok(main.includes("if (liteMode()) return; // hover downloads"));
  // Item 11: banner ceiling is medium; lite still gates it.
  assert.ok(main.includes("if (liteMode()) return; // no backdrop repaint in lite"));
});
test("lite class from first paint", () => {
  // superseded v1.8.137: lite must not change first-paint shape
  assert.ok(!css.includes("html.lite .spot-hero"));
});
