// v1.8.107: HLS audio tracks make server dub rows redundant
// (his panel screenshot: English HLS + Original + English dub
// servers, two selections at once). Hidden by default, real
// Settings toggle to bring them back.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");
const i18n = read("src/i18n.js");

test("version is 1.8.141 everywhere it lives", () => {
  assert.equal(JSON.parse(read("package.json")).version, "1.8.141");
  assert.match(read("src-tauri/tauri.conf.json"), /"version": "1\.8\.141"/);
  assert.match(read("src-tauri/Cargo.toml"), /version = "1\.8\.141"/);
});

test("server dub rows hidden when HLS tracks exist, settings toggle real", () => {
  assert.ok(main.includes("showServerDubs: false"));
  assert.ok(main.includes("hlsLangs.has")); // v1.8.132 dedupe by language
  assert.ok(main.includes('sToggle("showServerDubs"'));
  assert.ok(i18n.includes("Show server dub options"));
  assert.ok(i18n.includes("إظهار دبلجة السيرفرات"));
});

test("foreign movie sources skip anime episode hunts", () => {
  assert.ok(main.includes("movieOnly: true"));
  assert.ok(main.includes("animeTitle && episode && x.movieOnly"));
});
