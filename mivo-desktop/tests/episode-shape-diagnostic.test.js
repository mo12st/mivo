// One log line per details payload (v1.8.64), so a short episode list
// names itself: his Stone Ocean page held six rows of a 38-episode
// season and nothing anywhere said so.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const O = require("../src/orchestrator.js");

const MAIN = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8");
const ep = (season, episode) => ({ season, episode });

test("the shape line lists the count per season, in order", () => {
  const item = { id: "tt2359704", episodes: [
    ...Array.from({ length: 6 }, (_, i) => ep(5, 33 + i)),
    ...Array.from({ length: 12 }, (_, i) => ep(6, 1 + i)),
  ] };
  assert.equal(O.episodeShapeLine(item),
    "details tt2359704 episodes=18 S5:6 S6:12");
});

test("a short season is visible as short", () => {
  const item = { id: "tt2359704", episodes: Array.from({ length: 6 }, (_, i) => ep(5, 33 + i)) };
  assert.match(O.episodeShapeLine(item), /episodes=6 S5:6$/);
});

test("no episodes is an honest zero line", () => {
  assert.equal(O.episodeShapeLine({ id: "tt1", episodes: [] }), "details tt1 episodes=0");
  assert.equal(O.episodeShapeLine(null), "details ? episodes=0");
});

test("both details paths log the line", () => {
  const start = MAIN.indexOf("async function catalogDetails(");
  const body = MAIN.slice(start, MAIN.indexOf("async function catalogHome("));
  assert.equal((body.match(/phaseLog\(ORCH\.episodeShapeLine\(/g) || []).length, 2,
    "the Cinemeta path and the Rust fallback both log it");
});
