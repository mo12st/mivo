// Run 51792888035: the audiosubs click reached the button (diag-ctl-pointer
// closest=p-audiosubs, idle=false) but no diag-panel-toggle line ever
// appeared. Cause: paintAudio threw in workKey (playCtx?.item is undefined
// on the direct-stream path, item.id dereferenced undefined), aborting
// renderVideoPlayer before the audiosubs onclick wiring, which sat after
// the synchronous paints at the end of the function. Play, wired early,
// kept working. toggleOnclick:"object" in the geometry probe is typeof
// null, not a function.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const main = fs.readFileSync(
  path.join(__dirname, "..", "src", "main.js"), "utf8");

test("workKey survives a missing item", () => {
  assert.match(main, /const workKey = \(item, episode\) => `\$\{item\?\.id \?\? "-"\}/);
  assert.doesNotMatch(main, /const workKey = \(item, episode\) => `\$\{item\.id\}/);
});

test("paintAudio falls back to the render item without playCtx", () => {
  assert.ok(main.includes(
    "const wk = workKey(playCtx?.item || item, playCtx?.episode || opts.episode);"));
});

test("audiosubs is wired with the early panel toggles, before the paints", () => {
  const wiring = main.indexOf('$("#p-audiosubs").onclick = () => {');
  assert.ok(wiring > 0, "audiosubs wiring exists");
  assert.strictEqual(main.indexOf('$("#p-audiosubs").onclick = () => {', wiring + 1), -1,
    "exactly one audiosubs wiring site");
  const more = main.indexOf('$("#p-more").onclick = () => {');
  const paints = main.indexOf("for (const paint of [paintAudio, paintSubs, paintQuality])");
  assert.ok(more > 0 && wiring > more, "wired beside p-more");
  assert.ok(paints > 0 && wiring < paints, "wired before the initial paints");
});

test("initial paints cannot abort the render", () => {
  assert.ok(main.includes("diag-paint-failed"));
  assert.doesNotMatch(main, /^  paintAudio\(\); paintSubs\(\); paintQuality\(\);$/m);
});
