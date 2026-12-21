// v1.7.8 — UI/UX Pro Max pass: measured contrast for every theme,
// themed accent fills, focus/hit-target CSS. Reads normalize CRLF
// (the v1.7.6 Windows build-gate lesson).
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const ORCH = require("../src/orchestrator.js");
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8")
  .replace(/\r\n/g, "\n");
const css = read("src/styles.css");
const main = read("src/main.js");

test("every theme passes 4.5:1 for text, muted and accent fill", () => {
  for (const t of ORCH.THEMES) {
    const tk = ORCH.resolveTheme(t.id).tokens;
    assert.ok(ORCH.contrastRatio(tk.text, tk.bg) >= 4.5,
      `${t.id} text/bg ${ORCH.contrastRatio(tk.text, tk.bg)}`);
    assert.ok(ORCH.contrastRatio(tk.muted, tk.elev) >= 4.5,
      `${t.id} muted/elev ${ORCH.contrastRatio(tk.muted, tk.elev)}`);
    assert.ok(ORCH.contrastRatio(tk.onAccent, tk.accentFill) >= 4.5,
      `${t.id} onAccent/accentFill `
      + ORCH.contrastRatio(tk.onAccent, tk.accentFill));
  }
});

test("accentFill keeps a passing accent, fixes a failing one", () => {
  // Obsidian white-on-#F04452 is 3.71:1 -> fill must move to accent2.
  const obs = ORCH.resolveTheme("obsidian").tokens;
  assert.strictEqual(obs.accent, "#F04452");
  assert.strictEqual(obs.accentFill, "#B92D40");
  // Catppuccin accent already passes -> identity kept.
  const cat = ORCH.resolveTheme("catppuccin").tokens;
  assert.strictEqual(cat.accentFill, cat.accent);
  // A light gem accent override still yields a passing fill.
  const gem = ORCH.resolveTheme("obsidian", null,
    { accent: "#FFD166" }).tokens;
  assert.ok(ORCH.contrastRatio(gem.onAccent, gem.accentFill) >= 4.5);
});

test("filled surfaces and nav pill use the themed fill token", () => {
  assert.match(main, /"--red-fill": tk\.accentFill/);
  assert.match(css, /\.btn\.p\{background:var\(--red-fill\)/);
  assert.match(css, /#side \.ni\.on\{background:linear-gradient\([^)]*var\(--red-fill\)/);
  assert.match(css, /\.spot-hero \.tag\{background:linear-gradient\([^)]*var\(--red-fill\)/);
});

test("focus lands clear of the pill; hit targets grew", () => {
  assert.match(css, /#view\{scroll-padding-top:88px/);
  assert.match(css, /\.dots button\{width:24px;height:24px/);
  assert.match(css, /\.ssel-arrow\{width:36px;height:36px\}/);
  assert.match(css, /input::placeholder,textarea::placeholder\{color:var\(--muted\)/);
  assert.match(css, /@media\(prefers-contrast:more\)/);
  assert.match(css, /@media\(forced-colors:active\)/);
});

test("the version is one number in package.json, tauri.conf.json and Cargo.toml", () => {
  // Pinning the literal here meant every version bump turned the prebuild
  // gate red and blocked the release (1.8.145 and 1.8.146 both died on
  // this). The invariant is that the three files agree, not that they say
  // any particular number.
  const fs = require("node:fs"), path = require("node:path");
  const at = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");
  const pkg = JSON.parse(at("package.json")).version;
  const conf = JSON.parse(at("src-tauri/tauri.conf.json")).version;
  const cargo = /\[package\][\s\S]*?\nversion = "([^"]+)"/.exec(at("src-tauri/Cargo.toml"))[1];
  assert.match(pkg, /^\d+\.\d+\.\d+$/);
  assert.equal(conf, pkg);
  assert.equal(cargo, pkg);
});
