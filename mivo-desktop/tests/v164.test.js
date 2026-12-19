// v1.6.4 micro-UX regression guards.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const i18n = require("../src/i18n.js");
const main = fs.readFileSync(path.join(__dirname, "..", "src", "main.js"), "utf8");
const css = fs.readFileSync(path.join(__dirname, "..", "src", "styles.css"), "utf8");

test("modal traps Tab, labels itself, returns focus", () => {
  assert.match(main, /modalReturnFocus = document\.activeElement/);
  assert.match(main, /e\.key !== "Tab"/);
  assert.match(main, /aria-modal="true" tabindex="-1"/);
  assert.match(main, /dlg\.setAttribute\("aria-label", heading\)/);
  assert.match(main, /modalReturnFocus\?\.isConnected/);
  // replacing a modal must not steal the return target
  assert.match(main, /closeModal\(true\)/);
});

test("toast dismisses on click and pauses on hover", () => {
  assert.match(main, /el\.addEventListener\("click", dismiss\)/);
  assert.match(main, /mouseenter.*clearTimeout\(timer\)/);
  assert.match(main, /mouseleave", arm/);
  assert.equal(i18n.t("en", "dismiss"), "Dismiss");
  assert.equal(i18n.t("ar", "dismiss"), "إغلاق");
});

test("cards expose full title: tooltip + accessible name", () => {
  assert.match(main, /role="button" aria-label="\$\{esc\(\["ar","eg"\].includes\(settings\.lang\)/);
  assert.match(main, /<div class="cap"><b title=/);
});

test("rail arrows disable honestly at both ends", () => {
  assert.match(main, /function syncCarArrows\(car\)/);
  assert.match(main, /prev\.disabled = max <= 4 \|\| pos <= 4/);
  assert.match(main, /next\.disabled = max <= 4 \|\| pos >= max - 4/);
  assert.match(main, /syncAllCarArrows\(v\)/);
});

test("CSS states: focus tooltips, disabled, input rings, pressed", () => {
  assert.match(css, /\[data-tip\]:focus-visible::after/);
  assert.match(css, /button:disabled\{cursor:not-allowed\}/);
  assert.match(css, /\.fi:focus,\.set-input:focus\{border-color:rgba\(240,68,82,\.55\)/);
  assert.match(css, /\.ni:active,\.ib:active/);
  assert.match(css, /\.toast\{cursor:pointer/);
});
