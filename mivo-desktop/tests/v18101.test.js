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
