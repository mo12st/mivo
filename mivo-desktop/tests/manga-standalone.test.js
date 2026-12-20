"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { cinemetaItem } = require("../src/catalog-normalize.js");
const main = fs.readFileSync(
  path.join(__dirname, "..", "src", "main.js"), "utf8").replace(/\r\n/g, "\n");

test("manga rows never become standalone catalog works", () => {
  assert.equal(cinemetaItem(
    { id: "manga:1", name: "Sisters", type: "manga" }), null);
  assert.equal(cinemetaItem(
    { id: "novel:1", name: "A Novel", type: "novel" }), null);
  assert.ok(cinemetaItem(
    { id: "tt1234567", name: "A Film", type: "movie" }));
  assert.ok(cinemetaItem(
    { id: "tt7654321", name: "A Series", type: "series" }));
});

test("AniList manga/anthology segments are rejected in anilistItem", () => {
  assert.match(main, /if \(m\.type && m\.type !== "ANIME"\) return null;/);
  assert.match(main,
    /\["MANGA", "NOVEL", "ONE_SHOT"\]\.includes\(m\.format\)/);
  assert.match(main, /relationType === "PARENT"/);
  assert.match(main, /relations \{ edges \{ relationType node \{ id type \} \} \}/);
});

