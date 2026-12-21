// v1.8.107: 8D tuning (his "fix the 8D mode") — audible smooth
// rotation, limiter against clipping, lighter reverb, full
// graph teardown. Honest limit: simulated stereo panning,
// not true rotating spatial audio.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");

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

test("8D rotation audible, limited, toggle persisted", () => {
  assert.ok(main.includes("0.12 + 0.18 * k"));
  assert.ok(main.includes("0.35 + 0.6 * k"));
  assert.ok(main.includes("createDynamicsCompressor"));
  assert.ok(main.includes("wet.connect(limiter)"));
  assert.ok(main.includes('"audio8d", "audio8dIntensity"')
    || main.includes("audio8dIntensity"));
  assert.ok(main.includes("n?.disconnect()"));
});
