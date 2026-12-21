// v1.8.60: the "Choose a source" window never opens by itself.
//
// His screenshot: it opened over the title page during a hunt, headed
// Choose a source, "Loading streams… 1/28", with a row per provider and
// most of them already saying "No streams found from this source" while
// the hunt was still running. Playback should start without it, and the
// panel should be something he opens, not something that opens on him.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");

test("nothing in the play path opens the sources sheet", () => {
  const calls = main.match(/openSources\(item, episode\)/g) || [];
  assert.equal(calls.length, 0, "the play path still opens the sheet by itself");
  assert.match(main, /async function openSources\(item, episode = null\) \{/);
});

test("a hunt that ends with nothing says so in one quiet line", () => {
  assert.match(main, /const quietHuntEnd = \(message\) => \{/);
  // Item 5: the quiet line was 13px grey on black (backdrop
  // faded to 0, no icon/retry/reason); the fail shell replaces it.
  assert.match(main, /paintPlayerFail\(item, episode, "failReasonNoSource"\)/);
  assert.match(main, /return quietHuntEnd\(t\("allSourcesFailed"\)\);/);
});

test("the Sources button stays the way in", () => {
  assert.match(main, /class="pl-srcbtn" data-a="psources"/);
  assert.match(main, /"psources"/);
});

test("a provider that has not answered yet is not shown as a failure", () => {
  assert.match(main, /<p class="src-note">\$\{t\("loadingStreams"\)\}<\/p><\/div>`\)\.join\(""\)/);
  assert.match(main, /g\.dataset\.state = g\.querySelector\("\.src-note"\) \? "checking" : "ready";/);
});
