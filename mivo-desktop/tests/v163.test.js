// v1.6.3: cold hunt died at "0.0s · 0 sources checked" (Black
// Adam screenshot) + season label/arrows (season 9 unreachable).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const main = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8");
const css = fs.readFileSync(path.join(__dirname, "../src/styles.css"), "utf8");

test("provider list is reassignable: tier ordering cannot throw", () => {
  // Root cause: v1.5.8 reassigned a const, so every cold hunt
  // rejected before any provider ran and the shell froze at 0.
  assert.match(main, /let providers = NATIVE_PROVIDERS\.filter/);
  assert.doesNotMatch(main, /const providers = NATIVE_PROVIDERS/);
  assert.match(main, /providers = \[\.\.\.plan\.annotated\]/);
  // Tier ordering is guarded: a failure there keeps fit order.
  assert.match(main, /server-memory tier order skipped/);
});

test("a throwing hunt surfaces instead of freezing the shell", () => {
  // v1.8.74: the cold hunt runs under the start deadline (it can end
  // at the line instead of running to the end). The intent here is
  // unchanged: a hunt that throws still surfaces, never freezes.
  assert.match(main, /try \{ candidates = await huntWithDeadline\(\); \}/);
  assert.match(main, /hunt failed:/);
  // v1.8.60 supersedes the modal: the failure now surfaces as one quiet
  // line in the shell, because the Choose-a-source window must never
  // open by itself.
  assert.match(main, /return quietHuntEnd\(t\("allSourcesFailed"\)\);/);
});

test("season chips say Season N and arrows reach season 9+", () => {
  assert.match(main, /data-a="season-scroll" data-d="-1"/);
  assert.match(main, /data-a="season-scroll" data-d="1"/);
  assert.match(main, /"season-scroll": \(\) =>/);
  assert.match(main, /function syncSeasonArrows\(\)/);
  // Wheel over the row scrolls it sideways.
  assert.match(main, /closest\?\.\("#seasons"\)/);
  assert.match(css, /\.ssel-wrap\{display:flex/);
  assert.match(css, /\.ssel-arrow\{/);
  // Arrows never get the chip "on" toggle.
  assert.match(main, /\$\$\("#seasons button\[data-k\]"\)/);
});
