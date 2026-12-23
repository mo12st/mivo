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
test("lite keeps the rail card's own hover scale", () => {
  // engine/ui: lite used to cancel the rail card's enlargement with
  // transform:none, which is why the card he asked to grow never grew
  // on his own machine. The scale is composited, not decoded, so lite
  // keeps it; the flat lift on grid cards stays off.
  assert.ok(css.includes("body.lite .mc.hv:not(.ranked):hover,body.lite .mc.hv:not(.ranked):focus-visible{transform:scale(var(--hv))}"));
  assert.ok(!css.includes("body.lite .mc.hv:not(.ranked):hover,body.lite .mc.hv:not(.ranked):focus-visible{transform:none}"));
  assert.ok(!css.includes("body.lite .hcap{display:none!important}")); // superseded v1.8.139
  assert.ok(!css.includes("body.lite .poster,body.lite .dposter{clip-path:none}")); // superseded v1.8.139
});
test("lite gates hover downloads and banner upgrade", () => {
  assert.ok(main.includes("if (liteMode()) return; // full-viewport crossfade"));
  assert.ok(main.includes("if (liteMode()) return; // hover downloads"));
  // Item 11: banner ceiling is medium; lite still gates it.
  assert.ok(main.includes("if (liteMode()) return; // no backdrop repaint in lite"));
});
test("lite class from first paint", () => {
  // superseded v1.8.137: lite must not change first-paint shape
  assert.ok(!css.includes("html.lite .spot-hero"));
});
