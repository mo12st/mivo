// v1.8.139: Control Center frame (Boy and the Heron) — switches
// stretched into full-width red bars clipped top-left. Cause:
// .ctx button{width:100%} outranks .toggle{width:46px}, and the
// bare fixed .ctx had no inset. Panel audit: prof-menu, pmenu,
// aspanel, suggest all carry explicit anchors; cc-menu now does.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8")
  .replace(/\r\n/g, "\n");
const css = read("src/styles.css");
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
test("cc switches keep switch size inside ctx menus", () => {
  assert.ok(css.includes(
    ".ctx button.toggle,.cc-row .toggle{width:46px;height:27px;flex:none;padding:0}"));
});
test("cc menu anchored under top bar, hidden really hidden", () => {
  assert.ok(css.includes(".cc-menu{position:absolute;top:calc(100% - 6px);inset-inline-end:96px"));
  assert.ok(css.includes(".cc-menu[hidden]{display:none}"));
});
test("audited panels keep explicit anchors", () => {
  for (const s of [".prof-menu{position:absolute;top:calc(100% - 6px)",
                   ".pmenu{position:absolute;bottom:84px",
                   ".aspanel{position:absolute;inset-inline-end:20px;bottom:104px",
                   ".suggest{position:absolute;top:calc(100% + 8px)"])
    assert.ok(css.includes(s), s);
});
