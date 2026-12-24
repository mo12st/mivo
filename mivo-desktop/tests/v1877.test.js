// Concept C detailed — Gem Vault Editorial (v1.8.77).
// Mostafa approved the detailed C direction: calm single reading path
// with C's character — hairlines, small numbered indexes, ledger
// rows, facet-cut corners. Organization, not a reskin.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8").replace(/\r\n/g, "\n");
const css = read("src/styles.css");
const { withoutGlass } = require("./glass-exception");
const layer = withoutGlass(css).slice(withoutGlass(css).indexOf("v1.8.77 Concept C detailed"));
const pkg = JSON.parse(read("package.json"));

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

test("the C layer exists and is the last word in the stylesheet", () => {
  assert.ok(layer.length > 2000, "concept C layer missing");
  assert.ok(css.indexOf("v1.8.77 Concept C detailed") > css.length / 2);
});

test("hero is a split exhibition plate, not full-bleed text on art", () => {
  assert.match(layer, /\.spot-hero\{[^}]*border:1px solid var\(--line\)/);
  assert.match(layer, /\.spot-hero \.slide \.spot-img\{[^}]*inset-inline-start:43%/);
  assert.match(layer, /\.spot-hero \.sc\{width:43%/);
  // featured works become a numbered catalogue index strip
  assert.match(layer, /\.spot-thumbs\{inset-inline:0;bottom:0/);
  assert.match(layer, /counter\(vault-spot,decimal-leading-zero\)/);
  assert.match(layer, /\.spot-thumb-art\{display:none\}/);
});

test("Play is the one dominant ivory button, red only as signal", () => {
  assert.match(layer, /\.spot-hero \.acts \.btn\.p\{background:var\(--text\)/);
  assert.match(layer, /\.spot-hero \.acts \.btn\.p svg\{color:var\(--red\)\}/);
  assert.match(layer, /\.spot-hero \.tag\{background:none;border:1px solid var\(--red\)/);
  // nav active is a red rule, not a red fill
  assert.match(layer, /#side \.ni\.on\{background:none[^}]*inset 0 -2px 0 var\(--red\)/);
});

test("rails and details sections carry small numbered indexes", () => {
  assert.match(layer, /counter\(vault-rail,decimal-leading-zero\)/);
  assert.match(layer, /\.vin-home\{counter-reset:vault-rail 1\}/);
  assert.match(layer, /counter\(vault-sec,decimal-leading-zero\)/);
  assert.match(layer, /\.rail \.rh\{border-top:1px solid var\(--line\)/);
});

test("episodes, settings and library rows are ledger rows", () => {
  assert.match(layer, /\.eps\{grid-template-columns:1fr;gap:0\}/);
  assert.match(layer, /\.er\{background:none;border-radius:0;border-bottom:1px solid var\(--line\)/);
  assert.match(layer, /counter\(vault-set,decimal-leading-zero\)/);
  assert.match(layer, /\.lib-summary\{border-block:1px solid var\(--line\)/);
});

test("facet-cut posters stay portrait 2:3, no blur or glass in the layer", () => {
  assert.match(layer, /\.poster\{border-radius:4px;clip-path:polygon/);
  assert.match(css, /\.poster\{position:relative;aspect-ratio:2\/3/);
  assert.doesNotMatch(layer, /backdrop-filter|filter:blur/);
});

test("narrow and short windows keep Play reachable", () => {
  assert.match(layer, /@media\(max-width:900px\)/);
  assert.match(layer, /@media\(max-height:640px\)/);
});
