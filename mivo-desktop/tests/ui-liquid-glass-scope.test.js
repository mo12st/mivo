// Regression: liquid glass is for action buttons (.btn) only. A global
// `.btn,button` pill rule turned navigation, hero artwork, icon tools
// and the avatar into padded pills in build #916 screenshots.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const css = fs.readFileSync(path.join(__dirname, "..", "src/styles.css"), "utf8").replace(/\r\n/g, "\n");

test("liquid glass is scoped to .btn, never every button", () => {
  assert.ok(!/\.btn\s*,\s*button\s*\{[^}]*border-radius:999px/.test(css), "no global button pill");
  assert.match(css, /\.btn\{[^}]*border-radius:999px[^}]*background:var\(--glass\)/, "action buttons are liquid glass");
  assert.match(css, /\.btn\.p\{[^}]*color:#101012/, "primary action is white with dark text");
});

test("navigation, hero artwork and avatar are reset out of pill shape", () => {
  assert.match(css, /#top #side \.ni\{[^}]*background:none!important/, "nav is words, not pills");
  assert.match(css, /#top #side \.ni \.lbl\{display:inline!important\}/, "active nav label stays visible");
  assert.match(css, /\.spot-hero \.spot-img\{[^}]*padding:0!important[^}]*border-radius:0!important/, "hero artwork is full-bleed rectangle");
  assert.match(css, /#top \.prof-top\{[^}]*padding:0!important/, "avatar keeps its circle");
});
