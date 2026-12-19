// v1.8.88 — his 2026-12-18 18:46Z log: Anime3rb candidate judged
// invalid-response in prep, re-offered as last-resort, probe-rejected,
// then the fresh hunt returned the same stream re-signed, counted it
// new=1, and the loop guard declared the work terminal at 18:47:00
// while the hunt tail was still answering (Anim3rb found a stream at
// 18:47:02). Also linksMs=-1 beside
// pages=5 hiding that extraction is what failed.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const O = require("../src/orchestrator.js");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const main = read("src/main.js");
const lib = read("src-tauri/src/lib.rs");

test("fresh hunt: a re-signed copy of a judged stream is not new", () => {
  const judged = { url: "https://cdn.example/v/abc.mp4?token=old&exp=1",
    source: "Anime3rb" };
  const resigned = { url: "https://cdn.example/v/abc.mp4?token=new&exp=2",
    source: "Anime3rb" };
  const other = { url: "https://cdn.example/v/xyz.mp4?token=new",
    source: "Lodynet" };
  const known = new Set([judged.url, O.sourceIdentity(judged)]);
  assert.deepEqual(O.freshHuntNew([resigned], known), []);
  assert.deepEqual(O.freshHuntNew([resigned, other], known), [other]);
});

test("verified flags untouched here (drift fix owned by parallel stack)", () => {
  // Coordination 2026-12-18: engine-owns-verified-flag on the
  // parallel stack is the canonical drift fix; 1.8.88 must not flip
  // the JS booleans to shallow-match Rust. Values stay at 1.8.87.
  for (const [name, v] of [["TopCinema", "false"], ["Aflaam", "true"],
      ["Faselhd", "true"], ["Wecima", "true"]])
    assert.ok(main.includes(
      `internalName: "${name}", name: "${name === "Faselhd" ? "FaselHD" : name}", language: "ar", verified: ${v},`),
      `${name} verified must stay ${v} until the stack lands`);
});

test("terminal waits for the hunt tail; new identity re-offers", () => {
  assert.match(main, /fresh-hunt-tail candidates=/);
  assert.match(main, /play-last-resort-new provider=/);
  // failure-stamped candidates never persist or replay
  assert.match(main, /!c\.failureCategory && c\.validationState !== "failed"/);
  // linksMs records the first page answer even with no links
  assert.match(main, /if \(linksMs < 0\) linksMs = Date\.now\(\) - provT0;/);
});

test("version is 1.8.101 everywhere", () => {
  assert.strictEqual(JSON.parse(read("package.json")).version, "1.8.101");
  assert.ok(read("src-tauri/Cargo.toml").includes('version = "1.8.101"'));
  assert.strictEqual(
    JSON.parse(read("src-tauri/tauri.conf.json")).version, "1.8.101");
});

test("Anime3rb/Anim3rb excluded however it arrives", () => {
  const x = O.excludedPlaybackSource;
  assert.equal(x({ source: "Anime3rb", url: "https://cdn.example/a.mp4" }), true);
  assert.equal(x({ internalName: "Anim3rbProvider" }), true);
  assert.equal(x({ name: "عرب أنمي" }), true);
  assert.equal(x({ source: "Lodynet",
    url: "https://video.vid3rb.com/player/1" }), true);
  assert.equal(x({ source: "Lodynet", url: "https://cdn.example/a.mp4",
    referer: "https://anime3rb.com/episode/1" }), true);
  assert.equal(x({ source: "Witanime", url: "https://cdn.example/a.mp4" }), false);
  // A work title mentioning it is not a source.
  assert.equal(x({ source: "Witanime", title: "Anime3rb story",
    url: "https://cdn.example/a.mp4" }), false);
  const c = O.classifyExtension(
    { internalName: "Anim3rb", name: "Anime3rb" },
    { nativeEngine: new Set(["Anim3rb"]), domain: "anime3rb.com" });
  assert.equal(c.playablePath, false);
  // Tables, hunt and cache gates carry the exclusion.
  assert.ok(!main.includes('internalName: "Anim3rb"'));
  assert.ok(!lib.includes('internal: "Anim3rb"'));
  assert.ok(main.includes("ORCH.excludedPlaybackSource(c)"));
  assert.ok(lib.includes("excluded_source_url(&url)"));
});
