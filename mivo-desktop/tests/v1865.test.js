// A last-resort turn is a real attempt, with the normal budget, and the
// work cannot be called exhausted until that attempt has failed.
//
// His log: play-last-resort fired at 00:49:55.094 and play-terminal
// reason=last-resort-exhausted landed 1.1 seconds later - far too short
// for anything to have been tried, on a provider that had served him a
// stream three minutes earlier. Cause: the last-resort candidate was
// handed the v1.8.53 repeated-provider window (2500ms startup) instead
// of a normal one, so it died on the clock and the turn was spent
// without a real attempt.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const main = fs.readFileSync(path.join(__dirname, "..", "src/main.js"), "utf8")
  .replace(/\r\n/g, "\n");

test("the last-resort attempt gets the normal startup budget", () => {
  const i = main.indexOf("const stallMs = (phase) =>");
  const body = main.slice(i, i + 1800);
  assert.match(body, /&& !\(playCtx\?\.lastResortOffer/,
    "the repeated-provider window still applies to the last-resort turn");
  assert.match(body, /playCtx\.lastResortOffer\.idx === opts\.candIdx/);
});

test("the turn is offered as an attempt, not a formality", () => {
  assert.match(main, /playCtx\.lastResortOffer = \{ provKey, idx, at: Date\.now\(\) \};/);
  assert.match(main, /playCtx\.lastResortFailed = null;/);
});

test("only a failed attempt spends the turn", () => {
  assert.match(main, /playCtx\.lastResortFailed = playCtx\.lastResortOffer\.provKey;/);
  assert.match(main, /play-last-resort-failed provider=/);
  const i = main.indexOf("if (offered.has(provKey) && playCtx.lastResortFailed === provKey)");
  assert.ok(i > 0, "the terminal branch does not require the failed attempt");
});
