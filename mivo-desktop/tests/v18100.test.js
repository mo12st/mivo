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

test("version is 1.8.132 everywhere it lives", () => {
  assert.equal(JSON.parse(read("package.json")).version, "1.8.132");
  assert.match(read("src-tauri/tauri.conf.json"), /"version": "1\.8\.132"/);
  assert.match(read("src-tauri/Cargo.toml"), /version = "1\.8\.132"/);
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
