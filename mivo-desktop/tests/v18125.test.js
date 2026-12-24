// v1.8.132 speed: dub grace, Miruro parallel, probe skip, softsub
// not clean, HLS dub panel dedupe.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8")
  .replace(/\r\n/g, "\n");
const R = require("../src/ranking.js");

test("soft-sub label alone is unknown, never verified clean", () => {
  assert.equal(R.cleanlinessOf({ label: "1080p softsub", source: "X" }), "unknown");
  assert.equal(R.cleanlinessOf({ label: "1080p no subs", source: "X" }), "unknown"); // v1.8.132: no-subs is not watermark evidence
});

test("rust dub grace no longer holds first stream 2.5s", () => {
  const lib = read("src-tauri/src/lib.rs");
  assert.match(lib, /"clean" => if dub_pending \{ 700 \} else \{ 200 \}/); // grace by cleanliness v1.8.132
  assert.doesNotMatch(lib, /dub_pending > 0 \{ 2500 \}/);
});

test("miruro sub and dub fetch in parallel", () => {
  const lib = read("src-tauri/src/lib.rs");
  assert.match(lib, /futures::join!\(/);
  assert.match(lib, /audio=sub/);
  assert.match(lib, /audio=dub/);
});

test("no candidate waits on a serial probe, clean or not", () => {
  const main = read("src/main.js");
  assert.ok(!main.includes("probeSkipClean"));
  assert.match(main, /void validateBehindPlay\(playCtx\);/);
});

test("HLS tracks own original row; no redundant dub hunt", () => {
  const main = read("src/main.js");
  assert.match(main, /k !== "original" && !hlsLangs\.has\(lang2\(k\)\)/);
  assert.match(main, /kinds\.length === 1 && !hlsMulti && !dubAutoTried/);
});
