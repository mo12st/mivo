// Last-resort gets one turn per provider per work, then the work is
// terminal. His log (1.8.55+): Anime3rb repeated six times between
// 00:04:12 and 00:05:20 - play-last-resort provider=Anime3rb index=0
// category=none, then probe-reject category=invalid-response
// attempt-spent=0, then "Switching to another server", then
// play-last-resort again - with "All servers failed" printed twice in
// the middle of it and the retrying continuing afterwards.
//
// The tell is attempt-spent=0: an invalid-response rejection costs no
// attempt, so nothing counted the repeat, and because last-resort only
// asks "is anyone else left" it re-offered the provider the probe had
// just rejected. Now a provider that has had its last-resort turn and
// been rejected ends the work instead of being offered again, and the
// terminal state owns the toast.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const main = fs.readFileSync(path.join(__dirname, "..", "src/main.js"), "utf8")
  .replace(/\r\n/g, "\n");

const start = main.indexOf("const others = (playCtx.candidates || [])");
// v1.8.73 lengthened the block with the duplicate-offer guard, so the
// window has to cover the whole thing for the ordering checks below.
// v1.8.88 branch + local: the block gained the ownership comment and
// the identity-fresh hunt, so the window covers the combined block.
const block = main.slice(start, start + 9800);

test("a rejected provider is not re-offered by last-resort", () => {
  assert.ok(start > 0, "the last-resort block moved");
  const terminal = block.indexOf("play-terminal provider=");
  const lastResort = block.indexOf("play-last-resort provider=");
  const rejectedCheck = block.indexOf("lastResortOfferedFor(");
  // v1.8.62: the terminal state also requires that the turn was actually
  // spent by a failed attempt, not merely offered.
  assert.ok(block.includes("playCtx.lastResortFailed === provKey"),
    "the terminal branch does not wait for the attempt to fail");
  assert.ok(rejectedCheck > 0, "last-resort does not check its own offers");
  assert.ok(terminal > rejectedCheck && lastResort > terminal,
    "the terminal branch must run before last-resort logs the offer");
});

test("the terminal state owns the failure, once", () => {
  // v1.8.75: the failure is painted inside the player (one line, two
  // quiet actions) instead of a toast over a video he is not watching.
  assert.match(block, /recordTerminalFailure\(playCtx\);\n        return;/);
  // v1.8.149: assert the behaviour, not a line of source. A merge
  // silently reverted the v1.8.148 fix while this assertion was pinned
  // to the old text, so it now checks what the test exists to protect:
  // the terminal path paints the failure exactly once, for this item's
  // own episode, with an explicit reason, and hands the screen the
  // attribution instead of letting it reach for a context that may not
  // exist.
  const termFn = (main.match(/function recordTerminalFailure\([\s\S]*?\n}/) || [""])[0];
  assert.ok(termFn.length > 0, "recordTerminalFailure must exist");
  const paints = (termFn.match(/paintPlayerFail\(/g) || []).length;
  assert.equal(paints, 1,
    "the terminal path must paint the failure exactly once");
  assert.match(termFn,
    /paintPlayerFail\(\s*ctx\.item\s*,\s*ctx\.episode\s*,\s*"failReasonStream"/,
    "the failure must be painted with the item's own episode and the stream reason");
  assert.match(termFn, /paintPlayerFail\([^;]*lastFailedAttempt/s,
    "the failure screen must be handed its attribution, not reach for it");
  const failFn = (main.match(/function paintPlayerFail\([\s\S]*?\n}/) || [""])[0];
  assert.ok(failFn.length > 0, "paintPlayerFail must exist");
  assert.ok(!/playCtx/.test(failFn),
    "the failure screen must not read a play context it may not have");
  assert.match(block, /reason=last-resort-exhausted/);
});

test("last-resort still plays the last candidate standing", () => {
  // The escape hatch that fixed the "nothing opens" regression stays:
  // an untried last candidate still gets its one turn.
  assert.match(block, /offered\.add\(provKey\);/);
  assert.match(block, /play-last-resort provider=/);
  assert.match(block, /category=\$\{stamped\?\.failureCategory \|\| "none"\}/);
});
