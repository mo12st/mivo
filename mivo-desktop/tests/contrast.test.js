// Contrast, computed rather than eyeballed.
//
// WCAG relative luminance linearises each channel: c_lin = ((c+0.055)/1.055)^2.4
// above 0.03928, c/12.92 below it. The naive channel average overstates a dark
// surface badly and is how a 62% scrim gets credited with 7.5:1 when it is 4.6.
// Every pair below is a shipped token pair, and the floor is derived from the
// ink that actually sits on it.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const css = fs.readFileSync(path.join(__dirname, "..", "src/styles.css"), "utf8")
  .replace(/\r\n/g, "\n").replace(/\/\*[\s\S]*?\*\//g, "");

const token = (name) => {
  const m = css.match(new RegExp(`--${name}:\\s*(#[0-9A-Fa-f]{6})`));
  return m ? m[1] : null;
};
const channels = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
const lin = (c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const lum = (hex) => {
  const [r, g, b] = channels(hex).map(lin);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
// A colour at alpha over pure white: the worst ground any artwork can be.
const overWhite = (hex, alpha) => {
  const c = channels(hex).map((v) => alpha * v + (1 - alpha));
  return c.map((v) => Math.round(v * 255));
};
const lumRgb = (rgb) => {
  const [r, g, b] = rgb.map((v) => lin(v / 255));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratioLum = (la, lb) => {
  const [x, y] = [la, lb].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

test("the shipped tokens clear 4.5:1 on every flat surface", () => {
  const surfaces = ["bg", "bg2", "card", "elev"].map((n) => [n, token(n)]);
  for (const [name, hex] of surfaces) assert.ok(hex, `--${name} exists`);
  for (const inkName of ["text", "soft", "muted"]) {
    const ink = token(inkName);
    assert.ok(ink, `--${inkName} exists`);
    for (const [surfaceName, surface] of surfaces) {
      const r = ratio(ink, surface);
      assert.ok(r >= 4.5, `--${inkName} on --${surfaceName} is ${r.toFixed(2)}:1`);
    }
  }
});

test("the details text floor clears the ink that sits on it, over pure white art", () => {
  const rule = css.match(/\.dinfo::before\{[^}]*\}/);
  assert.ok(rule, ".dinfo::before exists");
  const alphaMatch = rule[0].match(/--field,var\(--bg\)\)\s*(\d+)%,transparent\)/);
  assert.ok(alphaMatch, "the floor states its alpha");
  const alpha = Number(alphaMatch[1]) / 100;
  const ground = lumRgb(overWhite(token("bg"), alpha));
  const ink = lum(token("soft"));
  const r = ratioLum(ink, ground);
  assert.ok(r >= 4.5,
    `a ${alpha * 100}% floor leaves ${r.toFixed(2)}:1 for --soft; raise the alpha`);
});
