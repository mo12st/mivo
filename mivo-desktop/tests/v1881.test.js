// The terminal decision is made once per work, and the wrong-work line
// carries the provenance of the number it judged against (v1.8.81).
//
// His 1.8.79 log:
//   wrong-work side=short expected=10740s actual=4068s allowed=5907s
//   wrong-work side=short expected=2940s actual=1526.525s allowed=1617s
//   play-terminal ... last-resort-exhausted   (five times, same ms,
//   with fresh-hunt candidates=1 new=1 between each)
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const ORCH = require("../src/orchestrator.js");
const main = fs.readFileSync(path.join(__dirname, "..", "src", "main.js"), "utf8")
  .replace(/\r\n/g, "\n");

test("allowed is a flat 0.55 of the catalogue runtime on the short side", () => {
  // his two rows, exactly
  const a = ORCH.durationMismatchDetail(10740 / 60, 4068);
  assert.equal(a.side, "short");
  assert.equal(a.allowedSec, 5907);
  const b = ORCH.durationMismatchDetail(2940 / 60, 1526.525);
  assert.equal(b.side, "short");
  assert.equal(b.allowedSec, 1617);
});

test("a file at or above the allowance is not rejected", () => {
  // 0.55 of 179 minutes is 98.45 minutes; anything at or above plays
  assert.equal(ORCH.durationMismatchDetail(179, 5907), null);
  assert.equal(ORCH.durationMismatchDetail(179, 4068).side, "short");
  // and a two-part release is rejected by design: each half is ~0.5
  assert.equal(ORCH.durationMismatchDetail(179, 179 * 60 * 0.5).side, "short");
});

test("the expectation comes from the episode when it has one", () => {
  const i = main.indexOf("function expectedRuntimeFor(item, episode) {");
  const fn = main.slice(i, i + 300);
  assert.ok(fn.includes("runtimeMin({ runtime: episode?.runtime })"), fn);
  assert.ok(fn.includes("expectedMin: exact || runtimeMin(item)"), fn);
  assert.ok(fn.includes("exactRuntime: !!exact"), fn);
});

test("the wrong-work line names where the expectation came from", () => {
  const i = main.indexOf("wrong-work side=");
  const fn = main.slice(i, i + 1400);
  assert.ok(fn.includes('src=${identity.exactRuntime ? "episode" : "item"}'), fn);
  assert.ok(fn.includes("expMin=${identity.expectedMin}"), fn);
  assert.ok(fn.includes('item=${String(item?.id || "?").slice(0, 40)}'), fn);
  assert.ok(fn.includes('rule=${detail && detail.side === "short" ? "0.55x" : "long-side"}'), fn);
});

test("a terminal work is decided once, not once per re-entry", () => {
  assert.ok(main.includes("const terminalWorks = new Set();"));
  const i = main.indexOf("if (terminalWorks.has(offerKey)");
  assert.ok(i > 0, "the terminal branch does not consult the per-work set");
  const fn = main.slice(i - 300, i + 600);
  // v1.8.107: the memo is playCtx.terminalLogged; terminalWorks is
  // added only inside recordTerminalFailure, or its own gate
  // swallowed the failure screen entirely.
  assert.ok(fn.includes("playCtx.terminalLogged = true;"), fn);
  assert.ok(!fn.includes("terminalWorks.add(offerKey);"), fn);
  assert.ok(fn.indexOf("play-terminal")
    > fn.indexOf("playCtx.terminalLogged"));
});

test("a decided work does not start another fresh hunt", () => {
  const i = main.indexOf("if (playCtx && invoke && !playCtx.retriedFresh");
  const fn = main.slice(i, i + 300);
  assert.ok(fn.includes("!terminalWorks.has(workKey(playCtx.item, playCtx.episode))"), fn);
});

test("a user pressing play again decides afresh", () => {
  // the terminal set must not outlive the attempt-chain: autoPlay (the
  // user's own play) clears it, an internal re-entry does not
  const i = main.indexOf("async function autoPlayInner(item, episode = null, opts = {}) {");
  const fn = main.slice(i, i + 900);
  assert.ok(fn.includes("if (!opts.internal) terminalWorks.delete(workKey(item, episode));"), fn);
  const j = main.indexOf("function playManualCandidate(item, episode, candidate, extra = {}) {");
  const manual = main.slice(j, j + 900);
  assert.ok(manual.includes("terminalWorks.delete(workKey(item, episode));"), manual);
});
