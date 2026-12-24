// Audit batch 1 (v1.8.83): a failed play must not kill prep for the
// session (D1), the seed must not start a measured line at 176p (D8), and
// the hls-start line must print a level that exists (D10).
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const O = require("../src/orchestrator.js");
const main = fs.readFileSync(path.join(__dirname, "..", "src", "main.js"), "utf8")
  .replace(/\r\n/g, "\n");

test("a shown player that failed is not playback", () => {
  const i = main.indexOf("function playbackBufferCushion() {");
  const fn = main.slice(i, i + 700);
  assert.ok(fn.includes('if (playerFailState || el.classList.contains("error")) return true;'), fn);
  assert.ok(fn.includes("if (v.ended || v.paused) return true;"), fn);
  // the fail shell records it, and a new play clears it
  assert.ok(main.includes("playerFailState = Date.now();"));
  assert.ok(main.includes("playerFailState = null;"));
});

test("a queued prep ages out instead of waiting for the session to end", () => {
  const i = main.indexOf("const PREP_QUEUE_MAX_WAIT_MS");
  assert.ok(i > 0, "no age limit on the queued prep");
  const fn = main.slice(i, i + 1800); // v1.8.88 decision wiring sits between
  assert.ok(fn.includes("prep-drain reason=aged"), fn);
  assert.ok(fn.includes("prefetchCandidates(q.item, q.episode"), fn);
  // and it is stamped when queued, so the age is real
  assert.ok(main.includes("queuedAt: Date.now()"));
});

test("a measured 2Mbps line does not seed at the 176p rung", () => {
  // his readings: 1909kbps measured, then 601kbps
  assert.equal(O.startSeedBps(1909000), 1272667);
  assert.equal(O.startSeedBps(601000), 601000); // v1.8.88 floor capped at measurement
  // a weak-only pool is divided wider
  assert.equal(O.startSeedBps(1909000, { divisor: 2.5, minBps: 600000 }), 763600);
  assert.ok(main.includes("bwWeakOnly()"));
});

test("hls-start prints the level the engine is using", () => {
  const i = main.indexOf("logEvent(`hls-start seed=");
  const fn = main.slice(i, i + 1800); // v1.8.88 decision wiring sits between
  assert.ok(fn.includes("active=${activeLevel}"), fn);
  assert.ok(fn.includes("auto=${hls?.autoLevelEnabled ? 1 : 0}"), fn);
  assert.ok(fn.includes("levelBr=${Math.round((Number(activeLvl?.bitrate || lvl?.bitrate) || 0) / 1000)}kbps"), fn);
  // -1 no longer yields a 0kbps level beside it
  const j = main.indexOf("const activeLevel = curLevel >= 0 ? curLevel");
  assert.ok(j > 0, "no resolved level behind currentLevel=-1");
  assert.ok(main.slice(j, j + 260).includes("[hls?.nextLevel, hls?.loadLevel, hls?.firstLevel]"));
});
