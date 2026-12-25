// Stall-watchdog verdict line (2026-12-25): four geometry-pass runs
// lost the picture at ~+62s to a stall-timeout whose log named neither
// the clock nor the input that declared it. Instrumentation only: the
// fail-attrib line a stall already writes now carries the clock
// position, the last progress event and its age, paused/seeking, and
// which input declared the stall. Thresholds and the watchdog itself
// are unchanged; Windows behaviour stays UNVERIFIED until the CI run.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const main = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8")
  .replace(/\r\n/g, "\n");

test("every stall verdict names its input and clock state", () => {
  for (const input of ["native-arm", "html5-arm", "native-freeze"])
    assert.ok(main.includes(`stallDiag: stallDiag("${input}")`),
      `${input} verdict carries no diagnostic`);
  const diag = main.slice(main.indexOf("const stallDiag = (input) => {"),
    main.indexOf("const attemptT0 = Date.now();"));
  for (const field of ["input=${input}", "phase=${stallArmPhase}",
      "pos=${pos.toFixed(2)}", "baseline=", "advanced=",
      "armedAgoMs=", "timeoutMs=${stallArmTimeoutMs}",
      "lastAdvanceAgoMs=", "lastAdvancePos=", "lastAdvanceInput=",
      "lastNativeStateAgoMs=", "mediaProgressAgoMs=",
      "paused=", "optsPaused=", "seeking=", "seekTarget=",
      "buffering=", "hasPlayed=", "freezePos=", "freezeAgoMs="])
    assert.ok(diag.includes(field), `stallDiag is missing ${field}`);
});

test("the fields ride the fail-attrib line the stall already writes", () => {
  assert.ok(main.includes("` stall ${stallDiag}`"),
    "fail-attrib does not append the stall verdict");
});

test("failOnce forwards the verdict past the category conversion", () => {
  // Regression: the verdict was read off `reason` inside failNext,
  // but failOnce had already converted the reason object to a
  // category string, so the guard was always false and the suffix
  // never printed on Windows.
  assert.ok(main.includes(
    'function failNext(opts, reason = "unknown", stallDiag = "")'),
    "failNext does not take the verdict beside the reason");
  assert.ok(main.includes(
    'typeof reason === "object" ? reason?.stallDiag : ""'),
    "failOnce drops the verdict when converting to a category");
  assert.ok(!main.includes("reason?.stallDiag\n        ? ` stall"),
    "the always-false guard is back");
});

test("progress is tracked from both clocks, separately", () => {
  assert.ok(main.includes('noteClockAdvance("native-state", state?.time)'),
    "native state does not feed the clock tracker");
  assert.ok(main.includes('noteClockAdvance("html5-timeupdate"'),
    "html5 timeupdate does not feed the clock tracker");
  // timeupdate must not join the media-progress events: that timestamp
  // earns stall-deadline extensions, so feeding it would move a
  // threshold this change is forbidden to move.
  const events = main.slice(
    main.indexOf('for (const ev of ["progress"'),
    main.indexOf('video.addEventListener("timeupdate"'));
  assert.ok(!events.includes("timeupdate"),
    "timeupdate leaked into the deadline-extension progress events");
});

test("instrumentation moves no threshold and disables nothing", () => {
  assert.ok(main.includes(
    "Date.now() - (window.__mivoNativeFreezeAt || Date.now()) > 12000"),
    "native-freeze threshold changed");
  assert.ok(main.includes("stallArmTimeoutMs = stallMs(phase);"),
    "arm no longer takes its timeout from stallMs");
  assert.ok(main.includes("timeoutMs: stallArmTimeoutMs,"),
    "deadline no longer uses the recorded timeout");
  const diag = main.slice(main.indexOf("const stallDiag = (input) => {"),
    main.indexOf("const attemptT0 = Date.now();"));
  assert.ok(!/clearTimeout|stallFired\s*=|failOnce/.test(diag),
    "the diagnostic builder itself touches the watchdog");
});
