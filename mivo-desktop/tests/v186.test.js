// v1.8.6 product-wide design system.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");
const css = read("src/styles.css");
const { withoutGlass } = require("./glass-exception");
const layer = withoutGlass(css).slice(withoutGlass(css).indexOf("*/", withoutGlass(css).indexOf("v1.8.6 product-wide design system")) + 2);

test("semantic tokens derive from the active theme", () => {
  for (const t of ["--surface:", "--surface-card:", "--surface-pop:",
    "--border:", "--border-strong:", "--accent:", "--success:",
    "--warning:", "--error:", "--info:", "--sp-4:", "--fs-section:",
    "--r-md:", "--shadow-pop:", "--t-med:", "--ctl-h:"])
    assert.ok(layer.includes(t), t);
  assert.match(layer, /--surface-card:var\(--card\)/);
  assert.match(layer, /--accent:var\(--red\)/);
});

test("shell follows theme; no hardcoded black frame in layer", () => {
  // The theme ground moved from body/.app to the root element when the base
  // layer shipped: the root background is the canvas and always fills the
  // viewport, where a body ground can end at a content-height edge (the
  // designer's capture harness saw the field stop at 752 of 900 for exactly
  // that reason). The invariant is unchanged - the shell's ground is the
  // theme variable, never a hardcoded black - so it is asserted on its new
  // owner, and body/.app are asserted transparent so nobody repaints a
  // ground over the field.
  assert.match(layer, /html\{\s*background-color:var\(--bg\)/);
  assert.match(layer, /body,\.app\{background:transparent\}/);
  assert.doesNotMatch(layer, /#0a0a0c|rgba\(17,17,21/);
  assert.doesNotMatch(layer, /backdrop-filter/);
  // v1.8.26 item 7 deliberate exception: soft-hero blur only.
  assert.deepEqual(layer.match(/[^\n]*blur\([^\n]*/g) || [],
    [".art.soft-hero img{filter:blur(18px) brightness(.72)!important;transform:scale(1.12)}",
     ".er .tx p.spo{filter:blur(3px)!important;width:fit-content;max-width:100%}"]);
});

test("his corrections preserved: pill, posters, no sidebar revival", () => {
  assert.doesNotMatch(layer, /#side\{[^}]*width:var\(--sw\)/);
  assert.match(css, /\.mc \.poster\{aspect-ratio:2\/3\}/);
  assert.doesNotMatch(layer, /landscape/);
  // F direction + owner plate: wide Continue, episode still, and the
  // genre/decade category tile are the named 16:9 surfaces. A landscape
  // poster is still a regression.
  const wide = layer.split("\n").filter((l) => l.includes("aspect-ratio:16/9"));
  assert.deepEqual(wide, [
    ".mc.wide .poster.wide-p{width:var(--card-w-wide);aspect-ratio:16/9;position:relative;",
    ".epc-th{position:relative;aspect-ratio:16/9;border-radius:10px;overflow:hidden;background:var(--card);",
    ".cat-tile{position:relative;aspect-ratio:16/9;padding:0;border:1px solid rgba(255,255,255,.1);border-radius:16px;overflow:hidden;background:var(--card);color:#fff;cursor:pointer;scroll-snap-align:start;text-align:start}",
  ]);
  assert.ok(layer.includes(".mc .poster{aspect-ratio:2/3;border-radius:10px}"));
});

test("one control/popover family + small-window + reduced motion", () => {
  assert.match(layer, /\.btn\{height:var\(--ctl-h\)/);
  assert.match(layer, /\.modal,\.ctx,\.sugg,\.prof-menu/);
  assert.match(layer, /@media\(max-width:860px\)/);
  assert.match(layer, /prefers-reduced-motion:reduce/);
});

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
