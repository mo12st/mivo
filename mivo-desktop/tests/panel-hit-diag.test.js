// Panel click DOM verdict (2026-12-25): the audiosubs click landed at
// the measured centre with the right window-from-point and produced
// no diag-panel-toggle line. Measurement only: geometry now reports
// elementFromPoint at the toggle centre (hit, stack, pointer-events,
// z-index, handler presence) and the page logs both pointerdown and
// click targets in the control strip, so an overlay, an idle row
// waking between down and up, and a dead handler read differently.
// The harness assertion and the button are untouched.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (p) => fs.readFileSync(path.join(__dirname, p), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("../src/main.js");
const geo = read("../scripts/native-geometry.mjs");
const ps1 = read("../scripts/native-live-proof.ps1");

test("geometry measures elementFromPoint at the audiosubs centre", () => {
  assert.ok(geo.includes("atAudiosubs:"));
  assert.ok(geo.includes("document.elementFromPoint(cx, cy)"));
  assert.ok(geo.includes("document.elementsFromPoint(cx, cy)"));
  for (const field of ["hitIsToggle", "hitInsideToggle", "toggleOnclick",
      "ctlOpacity", "ctlPointer", "pointer: cs.pointerEvents",
      "z: cs.zIndex"])
    assert.ok(geo.includes(field), `atAudiosubs is missing ${field}`);
  assert.ok(ps1.includes("atAudiosubs=$($panelJson.atAudiosubs"),
    "panel stage does not log the DOM verdict");
});

test("the page logs down and click targets in the control strip", () => {
  assert.ok(main.includes(
    'for (const kind of ["pointerdown", "pointerup", "pointercancel", "click"])'));
  for (const field of ["button=${e.button}", "in-strip=${",
      "ms-since-down=${", "downTarget=${", "sameNode=${",
      "let diagDown = null;"])
    assert.ok(main.includes(field), `diag-ctl-pointer is missing ${field}`);
  assert.ok(main.includes("diag-ctl-pointer kind=${kind}"));
  // The idle row is pointer-events:none, so the down target is NOT
  // inside .ctl; gating on closest(.ctl) alone would log nothing in
  // exactly the case under investigation.
  assert.ok(main.includes("e.clientY >= ctlRect.top"),
    "strip test must be by coordinates, not only by ancestry");
  assert.ok(main.includes('idle=${el.classList.contains("idle")}'));
  assert.ok(main.includes('warming=${el.classList.contains("warming")}'));
});

test("measurement moves neither button nor assertion", () => {
  assert.ok(ps1.includes(
    "diag-panel-toggle panel=aspanel open=true' line, so the click cannot be shown to have reached the button"),
    "panel assertion was weakened");
  assert.ok(main.includes('$("#p-audiosubs").onclick = () => {'),
    "toggle handler moved");
});
