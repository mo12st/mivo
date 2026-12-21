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
test("version is 1.8.145", () => {
  assert.equal(JSON.parse(read("package.json")).version, "1.8.145");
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
