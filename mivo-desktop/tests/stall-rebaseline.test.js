// Run 51792888035: mpv logged "Invalid video timestamp: 23.96 -> 0.00",
// the clock reset to zero, and the stall watchdog read pos=0.00 against
// baseline=14.68 (advanced=-14.68) as a dead stream and tore the player
// down. A backwards jump is a timestamp discontinuity, not a stall: it
// re-baselines, capped at 3 in 60s so a reset-looping stream still
// fails. The diag line also put paused/optsPaused past the log cap, so
// they now come first after input.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const main = fs.readFileSync(
  path.join(__dirname, "..", "src", "main.js"), "utf8");

test("backwards jump re-baselines on both arms, capped", () => {
  assert.ok(main.includes('stallRebaseline("native-arm", nativePos)'));
  assert.ok(main.includes('stallRebaseline("html5-arm", video.currentTime)'));
  assert.ok(main.includes("if (stallRebaselines.length >= 3) return false;"));
  assert.ok(main.includes("now - at < 60000"));
  assert.ok(main.includes("diag-stall-rebaseline"));
});

test("diag line puts paused and optsPaused right after input", () => {
  const i = main.indexOf("return `input=${input}`");
  assert.ok(i > 0);
  const head = main.slice(i, i + 220);
  assert.ok(head.indexOf("paused=") > 0
    && head.indexOf("paused=") < head.indexOf("phase="));
  assert.ok(head.indexOf("optsPaused=") < head.indexOf("phase="));
});
