// His complaint: "some anime show every quality and dub, others show one
// quality and no dub". The panel was not throwing anything away - it lists
// every candidate the hunt produced - but the hunt commits at the first
// clean stream and never opens the rest of the pages, so the list was as
// wide as the pages opened.
//
// The fix: after the first frame only, one more page per provider, bounded
// by the lane that plans them (8 for anime, 3 for film), merged into the
// same candidate list the player already uses. And the panel says what it
// asked instead of shrugging.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const ORCH = require(path.join(root, "src", "orchestrator.js"));
const main = fs.readFileSync(path.join(root, "src", "main.js"), "utf8")
  .replace(/\r\n/g, "\n");
const i18n = fs.readFileSync(path.join(root, "src", "i18n.js"), "utf8")
  .replace(/\r\n/g, "\n");
const rust = fs.readFileSync(path.join(root, "src-tauri", "src", "lib.rs"), "utf8")
  .replace(/\r\n/g, "\n");

test("the pass opens one page per provider, the best one, and never a page already opened", () => {
  const pages = [
    { provider: "HiAnime", url: "a1", score: 13, opened: true },
    { provider: "HiAnime", url: "a2", score: 9 },
    { provider: "HiAnime", url: "a3", score: 11 },
    { provider: "Anikoto", url: "b1", score: 13 },
    { provider: "Miruro", url: "c1", score: 13, opened: true },
  ];
  const plan = ORCH.enumPassPlan(pages, { maxProviders: 8 });
  assert.equal(plan.length, 2);
  assert.deepEqual(plan.map((p) => p.url).sort(), ["a3", "b1"]);
});

test("the pass is bounded by the lane, not by how many cards came back", () => {
  const many = Array.from({ length: 12 }, (_, i) => ({
    provider: `p${i}`, url: `u${i}`, score: 5 }));
  assert.equal(ORCH.enumPassPlan(many, { maxProviders: 8 }).length, 8);
  assert.equal(ORCH.enumPassPlan(many, { maxProviders: 3 }).length, 3);
  assert.equal(ORCH.enumPassPlan([], { maxProviders: 8 }).length, 0);
});

test("nothing runs before the first frame", () => {
  // The only start point is the player's own "playing" listener, which
  // fires when a frame is on screen.
  const playing = main.indexOf('video.addEventListener("playing", () => {');
  const call = main.indexOf("enumerateAfterFrame(playCtx?.item");
  assert.ok(playing > 0 && call > playing, "the pass must start from the playing listener");
  // And it is not called from the hunt, the player setup, or a click path.
  const calls = main.split("enumerateAfterFrame(").length - 1;
  assert.equal(calls, 2, "one definition and one call site only");
});

test("the pass never switches the stream it is enriching", () => {
  const at = main.indexOf("async function enumerateAfterFrame(");
  assert.ok(at > 0);
  const body = main.slice(at, at + 2600);
  for (const forbidden of ["playCandidate(", "switchTo(", "playIndex("]) {
    assert.equal(body.includes(forbidden), false, `the pass must not call ${forbidden}`);
  }
  // It merges into the list the player already holds.
  assert.match(body, /adoptCandidateList\(merged\)/);
  assert.match(body, /publishRunCandidates\(run, cands\)/);
});

test("a short quality list is a claim with a receipt, and an empty dub list names who was asked", () => {
  for (const key of ["qualityAsking", "qualityAskedAll", "dubAskedNone"]) {
    assert.ok(i18n.includes(`${key}:`), `${key} is missing from i18n`);
  }
  // Both languages.
  assert.ok(i18n.includes("بنسأل"), "the Arabic asking line is missing");
  assert.ok(i18n.includes("مفيش دبلجة — سألنا"), "the Arabic dub receipt is missing");
  const q = main.indexOf("const enumNote = () => {");
  assert.ok(q > 0, "the panel lost its receipt");
  const body = main.slice(q, q + 600);
  assert.match(body, /qualityAsking/);
  assert.match(body, /qualityAskedAll/);
  assert.match(main, /dubPass\.asked\s*\n?\s*\? t\("dubAskedNone"\)/);
});

test("the dub pass counts what it asked", () => {
  const at = main.indexOf("const run = { startedAt: Date.now(), abandoned: false, found: 0, lang,");
  assert.ok(at > 0);
  const body = main.slice(at, at + 400);
  assert.match(body, /asked: 0, answered: 0/);
  assert.match(main, /run\.asked \+= 1;/);
  assert.match(main, /if \(\(results \|\| \[\]\)\.length\) run\.answered \+= 1;/);
});

test("1440 is a real quality everywhere a height is parsed or chosen", () => {
  // JS reads 1440 already; the Rust url parser and the quality picker did not.
  assert.match(rust, /for q in \["2160", "1440", "1080"/);
  assert.ok(main.includes('["1440", "1440p"]'),
    "1440 is not in the quality picker");
  assert.match(main, /2160\|1440\|1080/);
});
