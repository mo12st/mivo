// v1.7.2: duplicate gem, floating details tabs, unsupported-format.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const ORCH = require("../src/orchestrator.js");
const main = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8");
const css = fs.readFileSync(path.join(__dirname, "../src/styles.css"), "utf8");

test("undecodable containers rank below playable formats", () => {
  assert.ok(ORCH.formatPenalty("https://cdn.example/movie.mkv?sig=x") > 200);
  assert.ok(ORCH.formatPenalty("https://cdn.example/movie.avi") > 200);
  assert.equal(ORCH.formatPenalty("https://cdn.example/movie.mp4"), 0);
  assert.equal(ORCH.formatPenalty("https://cdn.example/live.m3u8"), 0);
  assert.ok(ORCH.formatPenalty("https://cdn.example/movie.webm") > 0);
  // The wiring lives in ranking.js now; tests/ranking.test.js calls the policy.
});

test("no duplicate red gem beside crimson in the picker", () => {
  assert.ok(!/^\s+red:\s+\{ red:/m.test(main));
  assert.ok(main.includes('red: "crimson"')); // legacy settings map
});

test("details tabs are not sticky-floating over content", () => {
  assert.ok(!/\.dtabs\{position:sticky/.test(css));
  assert.ok(css.includes(".dtabs{position:static}"));
});
