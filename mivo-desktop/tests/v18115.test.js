"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8").replace(/\r\n/g, "\n");
const main = read("src/main.js");
const ORCH = require("../src/orchestrator.js");

test("version is 1.8.120 everywhere it lives", () => {
  assert.equal(JSON.parse(read("package.json")).version, "1.8.120");
  assert.ok(read("src-tauri/Cargo.toml").includes('version = "1.8.120"'));
  assert.equal(JSON.parse(read("src-tauri/tauri.conf.json")).version, "1.8.120");
});

test("Vidrift is a first-class TMDB-keyed server, resolved via Wikidata", () => {
  assert.ok(main.includes('id: "srv-0"'));
  assert.ok(main.includes("tmdbKeyed: true"));
  assert.ok(main.includes("embed.vidrift.net/embed/movie/"));
  assert.ok(main.includes("async function tmdbIdFor(item)"));
  assert.ok(main.includes("P4947") && main.includes("P4983"));
  assert.ok(main.includes("mivo-tmdb-ids"));
});

test("episode duration guard rejects 38:40 compilation for 24min episode", () => {
  assert.ok(ORCH.durationMismatch(24, 38 * 60 + 40, { episode: true, exactRuntime: true }));
  assert.ok(!ORCH.durationMismatch(24, 24 * 60, { episode: true, exactRuntime: true }));
  assert.ok(!ORCH.durationMismatch(24, 28 * 60, { episode: true, exactRuntime: true }));
});

test("cam and low-res streams sink in qScore", () => {
  assert.ok(main.includes("hdcam|hdts"));
  assert.ok(main.includes("qNum(c) <= 360 ? 300"));
});

test("AniList derived season surfaces prequel/sequel season chips", () => {
  assert.ok(main.includes('["prequel", "sequel"].includes(i._relationKind)'));
  assert.ok(main.includes('b.className = "chip derived"'));
});
