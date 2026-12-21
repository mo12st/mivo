// v1.8.107: strict clean video (his 2026-12-19 21:41-21:43 log +
// screenshot: Sopranos with burned Arabic subtitles, "I told you
// I want clean video", "even anime must not have burned subs").
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");
const lib = read("src-tauri/src/lib.rs");
const R = require("../src/ranking.js");
const O = require("../src/orchestrator.js");

test("version is 1.8.144 everywhere it lives", () => {
  assert.equal(JSON.parse(read("package.json")).version, "1.8.144");
  assert.match(read("src-tauri/tauri.conf.json"), /"version": "1\.8\.144"/);
  assert.match(read("src-tauri/Cargo.toml"), /version = "1\.8\.144"/);
});

test("Arabic-source stream is presumed dirty, foreign unknown wins", () => {
  assert.equal(R.cleanlinessOf({ source: "TopCinema" }), "dirty");
  assert.equal(R.cleanlinessOf({ source: "MyCimaProvider" }), "dirty");
  assert.equal(R.cleanlinessOf({ source: "SFlix" }), "unknown");
  assert.equal(R.cleanlinessOf({ source: "Miruro", url: "https://miruro.tv/x.m3u8" }), "clean");
  // explicit clean verdict still proves clean; clean WORDING from
  // an Arabic source no longer self-certifies (v1.8.132 audit:
  // label "clean"/"raw" was spoofable past the hardsub presumption)
  assert.equal(R.cleanlinessOf(
    { source: "TopCinema", cleanliness: "clean" }), "clean");
  assert.equal(R.cleanlinessOf(
    { source: "TopCinema", label: "raw" }), "dirty");
  // a named dub is audio, not burned text
  assert.equal(R.cleanlinessOf(
    { source: "TopCinema", label: "dub" }), "unknown");
  // hardsub label is dirty on any provider, anime included
  assert.equal(R.cleanlinessOf(
    { source: "Miruro", name: "Hardsub" }), "dirty");
});

test("dirty-only hand does not commit while clean may still arrive", () => {
  const wait = O.startDeadlinePlan({ elapsedMs: 1600,
    stage: "discoveryStart", haveStream: true,
    haveCleanStream: false, remainingCandidates: 5 });
  assert.equal(wait.action, "continue");
  const clean = O.startDeadlinePlan({ elapsedMs: 1600,
    stage: "discoveryStart", haveStream: true,
    haveCleanStream: true, remainingCandidates: 5 });
  assert.equal(clean.action, "commit-now");
  const nobodyLeft = O.startDeadlinePlan({ elapsedMs: 1600,
    stage: "discoveryStart", haveStream: true,
    haveCleanStream: false, remainingCandidates: 0 });
  assert.equal(nobodyLeft.action, "commit-now");
  // legacy callers without classification keep old behaviour
  const legacy = O.startDeadlinePlan({ elapsedMs: 1600,
    stage: "discoveryStart", haveStream: true,
    remainingCandidates: 5 });
  assert.equal(legacy.action, "commit-now");
});

test("Miruro SSR headers carried, hardsub track handled", () => {
  assert.ok(lib.includes("fn miruro_streams"));
  assert.ok(lib.includes('track == "sub"'));
  assert.ok(lib.includes('"Hardsub"'));
  assert.ok(lib.includes("if s.referer.is_none()"));
});

test("SFlix Servers object queued, search templates fixed", () => {
  assert.ok(lib.includes("fn sflix_embeds"));
  assert.ok(lib.includes('"Servers = {"'));
  assert.ok(lib.includes('search: &["/search?q={q}"]'));
  assert.ok(lib.includes('search: &["/search?keyword={q}"]'));
  assert.ok(!lib.includes("/filter?keyword={q}"));
});

test("expired-url fails fast across provider+host, dirty is honest", () => {
  assert.ok(main.includes("expired-host-skip"));
  assert.ok(main.includes("dirty-last-resort-playing"));
  assert.ok(main.includes('t("dirtyLastResort")'));
  assert.ok(main.includes("haveCleanStream:"));
});
