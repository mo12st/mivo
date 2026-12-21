"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8").replace(/\r\n/g, "\n");
const main = read("src/main.js");
const ORCH = require("../src/orchestrator.js");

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
