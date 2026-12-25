// v1.6.1 — startup "crash" on first open (his 2026-12-16 log).
// v1.5.7 removed the sidebar and moved the brand into #top, but
// the boot paint probe still looked for "#side .brand", so every
// launch raised the full-screen boot-error overlay over a healthy
// app; Reload raised it again (three page loads in his log), and
// the overlay had no hide path. He read it as "مش راضي يفتح".
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const main = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8");
const guard = fs.readFileSync(path.join(__dirname, "../src/boot-guard.js"), "utf8");
const html = fs.readFileSync(path.join(__dirname, "../src/index.html"), "utf8");

test("boot paint probe matches the chrome that exists", () => {
  // renderSide paints the nav pill into #side; renderTop paints
  // the brand into #top. The probe must check those, not the
  // pre-v1.5.7 sidebar brand.
  // F direction: renderTop builds the nav beside the wordmark and
  // renderSide refreshes its items, so the probe checks the nav that
  // exists rather than the pill that used to exist.
  assert.match(main, /navHtml = \(\) => `<nav id="side" class="nav"/);
  assert.match(main, /\$\("#side"\)/);
  assert.match(main, /<div class="brand" aria-label="Mivo">/);
  assert.match(main, /querySelector\("#top #side\.nav"\)/);
  // "#side .nav" (descendant) can never match <nav id="side" class="nav">:
  // it raised the startup-error overlay on every boot.
  assert.doesNotMatch(main, /querySelector\("#side \.nav"\)/);
  assert.match(main, /querySelector\("#top \.brand"\)/);
  assert.doesNotMatch(main, /querySelector\("#side \.brand"\)/);
  assert.doesNotMatch(main, /first paint produced no sidebar/);
});

test("boot-error overlay can never trap a booted app", () => {
  // Hidden when boot completes...
  assert.match(main, /__mivoBooted = true;[\s\S]{0,400}getElementById\("boot-error"\)[\s\S]{0,120}box\.hidden = true/);
  // ...and dismissible by hand without a reload loop.
  assert.match(html, /id="boot-dismiss"/);
  assert.match(guard, /boot-dismiss/);
  assert.match(guard, /box\.hidden = true/);
});
