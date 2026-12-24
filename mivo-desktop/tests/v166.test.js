// v1.6.6 multi-theme design system: 10 complete themes, safe
// import validation, overrides, contrast, gallery/preview wiring.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const O = require("../src/orchestrator.js");
const main = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8");
const css = fs.readFileSync(path.join(__dirname, "../src/styles.css"), "utf8");

test("ten genuinely distinct complete themes ship", () => {
  assert.equal(O.THEMES.length, 10);
  assert.deepEqual(O.THEMES.map((t) => t.id),
    ["obsidian", "midnight", "dracula", "nord", "catppuccin",
     "paper", "amoled", "cyberpunk", "rose", "forest"]);
  const bgs = new Set(O.THEMES.map((t) => t.tokens.bg));
  assert.equal(bgs.size, 10); // not accent presets on one background
  for (const t of O.THEMES) {
    for (const k of ["bg", "bg2", "card", "elev", "accent", "accent2",
      "deep", "text", "muted", "soft", "line", "onAccent", "glow"])
      assert.ok(t.tokens[k], `${t.id} missing ${k}`);
    assert.ok(O.THEME_FONTS[t.font], `${t.id} font`);
    assert.ok(t.radius >= 0 && t.radius <= 28);
  }
  assert.equal(O.themeById("paper").kind, "light");
  assert.equal(O.themeById("amoled").tokens.bg, "#000000");
});

test("every theme keeps readable contrast on its background", () => {
  for (const t of O.THEMES) {
    assert.ok(O.contrastRatio(t.tokens.text, t.tokens.bg) >= 7, t.id);
    assert.ok(O.contrastRatio(t.tokens.muted, t.tokens.bg) >= 4.5, t.id);
    assert.ok(O.contrastRatio(t.tokens.text, t.tokens.card) >= 4.5, t.id);
  }
});

test("resolve falls back to Obsidian and layers overrides", () => {
  assert.equal(O.resolveTheme("nope").id, "obsidian");
  assert.equal(O.resolveTheme("custom", "{broken").id, "obsidian");
  const nord = O.resolveTheme("nord", "", { radius: "round",
    fontScale: 110, anim: "calm", font: "serif" });
  assert.equal(nord.radius, 22);
  assert.equal(nord.fontScale, 110);
  assert.equal(nord.animMs, 320);
  assert.match(nord.fontHead, /Georgia/);
  const acc = O.resolveTheme("forest", "", { accent: "#FF0000" });
  assert.equal(acc.tokens.accent, "#FF0000");
  assert.notEqual(acc.tokens.accent2, "#FF0000");
  const bad = O.resolveTheme("forest", "", { accent: "red;evil" });
  assert.equal(bad.tokens.accent, O.themeById("forest").tokens.accent);
  const deep = O.resolveTheme("midnight", "", { bgIntensity: "deeper" });
  assert.notEqual(deep.tokens.bg, O.themeById("midnight").tokens.bg);
  const hi = O.resolveTheme("obsidian", "", { contrast: "high" });
  assert.equal(hi.tokens.muted, hi.tokens.soft);
});

test("imported themes are data-only and strictly validated", () => {
  const good = O.validateTheme({ version: 1, id: "my-theme",
    name: "Mine", kind: "dark", font: "mono", radius: 12,
    tokens: { bg: "#111111", text: "#EEEEEE", accent: "#FF8800",
      evil: "x" } });
  assert.equal(good.ok, true);
  assert.equal(good.theme.tokens.evil, undefined);
  const resolved = O.resolveTheme("custom", JSON.stringify(good.theme));
  assert.equal(resolved.id, "my-theme");
  assert.equal(resolved.tokens.card,
    O.themeById("obsidian").tokens.card); // missing token fallback
  for (const bad of [
    null, [], { name: "x" },
    { id: "obsidian", name: "x", tokens: { bg: "#111", text: "#eee", accent: "#f00" } },
    { id: "ok-id", name: "<script>", tokens: { bg: "#111", text: "#eee", accent: "#f00" } },
    { id: "ok-id", name: "x", tokens: { bg: "url(evil)", text: "#eee", accent: "#f00" } },
    { id: "ok-id", name: "x", tokens: { bg: "#111", text: "#eee", accent: "#f00;}" } },
    { id: "ok-id", name: "x", radius: 99, tokens: { bg: "#111", text: "#eee", accent: "#f00" } },
    { id: "ok-id", name: "x", version: 2, tokens: { bg: "#111", text: "#eee", accent: "#f00" } },
    { id: "ok-id", name: "x", tokens: { bg: "#111111" } },
  ]) assert.equal(O.validateTheme(bad).ok, false, JSON.stringify(bad));
});

test("gallery, live preview and persistence are wired in the UI", () => {
  assert.match(main, /theme-grid/);
  assert.match(main, /"theme-preview"/);
  assert.match(main, /theme-preview-bar/);
  assert.match(main, /themePreviewId = null/); // cancel/restart restores
  assert.match(main, /settings\.theme = el\.dataset\.v/);
  assert.match(main, /ORCH\.validateTheme/);
  assert.match(main, /theme: "obsidian"/); // persisted default
  assert.match(main, /dataset\.themeKind/);
  assert.match(css, /data-theme-kind="light"/);
  assert.match(css, /var\(--font-head\)/);
  assert.match(css, /var\(--on-accent\)/);
});
