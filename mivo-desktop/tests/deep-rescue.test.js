// Sources engine: an empty first hunt is not the end of the sources.
// planExtensionHunt parks recently failed domains as resting, so the first
// hunt asks only the sources that are not resting. His Odyssey film run
// planned 3 providers and 6 extensions against 73 resting, and the sources
// that carried the film were reached only by the deep pass after he pressed
// Retry by hand. These tests cover the premise (resting really does empty a
// first hunt) and the decision that now starts one deep pass by itself.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const O = require("../src/orchestrator.js");
const main = fs.readFileSync(path.join(__dirname, "..", "src", "main.js"), "utf8")
  .replace(/\r\n/g, "\n");

const NOW = 1766000000000;

test("resting domains are exactly what a first hunt skips", () => {
  const exts = [
    { internalName: "a", name: "A", domain: "a.example", guessed: false },
    { internalName: "b", name: "B", domain: "b.example", guessed: false },
    { internalName: "c", name: "C", domain: "c.example", guessed: false },
  ];
  const health = {
    "a.example": { fails: 1, lastTry: NOW - 1000, until: NOW + 6 * 3600e3 },
    "b.example": { fails: 1, lastTry: NOW - 1000, until: NOW + 6 * 3600e3 },
    "c.example": { fails: 1, lastTry: NOW - 1000, until: NOW + 6 * 3600e3 },
  };
  const first = O.planExtensionHunt(exts, health, { now: NOW });
  assert.equal(first.run.length, 0);
  assert.equal(first.resting.length, 3);
  // The deep pass is the one that releases them, which is why it is the
  // pass worth running when a play found nothing.
  const deep = O.planExtensionHunt(exts, health, { now: NOW, deep: true });
  assert.equal(deep.run.length, 3);
  assert.equal(deep.resting.length, 0);
});

test("one deep pass is started for a play that found nothing", () => {
  assert.equal(O.deepRescueNeeded({ invoke: true, deep: false,
    background: false, candidates: 0, pending: false }), true);
});

test("the deep pass never starts another deep pass", () => {
  assert.equal(O.deepRescueNeeded({ invoke: true, deep: true,
    background: false, candidates: 0, pending: false }), false);
});

test("browsing never stacks a rescue hunt", () => {
  assert.equal(O.deepRescueNeeded({ invoke: true, deep: false,
    background: true, candidates: 0, pending: false }), false);
});

test("a hunt that is still answering is left alone", () => {
  assert.equal(O.deepRescueNeeded({ invoke: true, deep: false,
    background: false, candidates: 0, pending: true }), false);
});

test("a play that already has a candidate needs no rescue", () => {
  assert.equal(O.deepRescueNeeded({ invoke: true, deep: false,
    background: false, candidates: 2, pending: false }), false);
});

test("no Tauri bridge, no rescue hunt", () => {
  assert.equal(O.deepRescueNeeded({ invoke: false, deep: false,
    background: false, candidates: 0, pending: false }), false);
  assert.equal(O.deepRescueNeeded({}), false);
});

test("main wires the rescue into the empty-hunt path only", () => {
  const block = main.slice(main.indexOf("if (!candidates.length) {"),
    main.indexOf("// The user may have switched mode during the hunt; that wins."));
  assert.ok(block.length > 200, "empty-hunt block found");
  assert.ok(block.includes("ORCH.deepRescueNeeded"));
  assert.ok(block.includes("deep: true"));
  // The deep pass starts before the late-candidate wait reads the run.
  assert.ok(block.indexOf("deep: true") < block.indexOf("lateCandidateResume"));
  assert.ok(block.includes("expectRun: rescue"));
});

test("the late-candidate wait tolerates a rescue run that is still starting", () => {
  const fn = main.slice(main.indexOf("async function awaitLateCandidates"),
    main.indexOf("function lateCandidateResume"));
  assert.ok(fn.includes("opts.expectRun"));
  assert.ok(fn.includes("readyBy"));
  // Without a run expected, the old behaviour stands: no run, no wait.
  assert.ok(/const readyBy = opts\.expectRun \? Date\.now\(\) \+ 3000 : 0;/
    .test(fn));
});

test("the rescue is logged so his log shows it", () => {
  assert.ok(main.includes('`deep-rescue start work=${item?.id}`'));
});
