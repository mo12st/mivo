// v1.5.4: episode-only fullscreen, Arabic search, derived works.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const orch = require("../src/orchestrator.js");
const main = fs.readFileSync(path.join(__dirname, "..", "src/main.js"), "utf8");
const css = fs.readFileSync(path.join(__dirname, "..", "src/styles.css"), "utf8");

test("Arabic dialect query matches the Egyptian title", () => {
  // His exact search vs the film's Arabic name.
  assert.equal(orch.arabicTitleMatches("الحرب العالميه التالته",
    "الحرب العالمية الثالثة"), true);
  assert.equal(orch.arabicTitleMatches("الفيل الازرق", "الفيل الأزرق"), true);
  assert.equal(orch.arabicTitleMatches("ولاد رزق", "ولاد رزق 2"), true);
  assert.equal(orch.arabicTitleMatches("الحرب العالميه التالته",
    "الفيل الأزرق"), false);
  assert.equal(orch.arabicTitleMatches("", "الحرب العالمية الثالثة"), false);
});

test("Arabic query translates to catalogue English variants", () => {
  const v = orch.arabicQueryVariants("الحرب العالميه التالته");
  assert.equal(v[0], "world war iii");
  assert.ok(v.includes("world war 3"));
  assert.ok(!v.some((x) => x.startsWith("iii ")));
  assert.deepEqual(orch.arabicQueryVariants("world war"), []);
  assert.deepEqual(orch.arabicQueryVariants("زززز قققق"), []);
  // The verified Egyptian film is in the local catalogue now.
  assert.match(main, /tt3957098","World War III","الحرب العالمية الثالثة"/);
  // Raw Arabic is never sent to the remote catalogue as-is when a
  // translation exists, and zero-word-match junk is dropped.
  assert.match(main, /arVariants = ORCH\?\.arabicQueryVariants/);
  assert.match(main, /matched < qtokens\.length\) continue/); // strengthened in v1.6.2: every word must match
});

test("fullscreen belongs to the episode element, not the app window", () => {
  assert.equal(orch.playerFullscreenPlan("fullscreen", false), "element");
  assert.equal(orch.playerFullscreenPlan("cinematic", true), "element");
  assert.equal(orch.playerFullscreenPlan("cinematic", false), "none");
  assert.equal(orch.playerFullscreenPlan("watch", true), "none");
  // Element fullscreen is the HTML5/opening path. The native
  // picture is a top-level window and a forwarded double-click is
  // not a WebView user gesture, so native toggles (double-click,
  // button, F, gamepad) use the one window mechanism, serialized.
  assert.match(main, /function toggleNativeWindowFullscreen/);
  assert.match(main, /createFullscreenSequencer\(applyPlayerFullscreen\)/);
  assert.equal((main.match(/win\.setFullscreen/g) || []).length, 1);
  assert.match(main, /el\.requestFullscreen\(\)/);
  assert.match(main, /setPlayerFullscreen\(!document\.fullscreenElement\)/);
  // Open-time element intent must never drive the native window:
  // with the engine already native at open it fullscreened the
  // app unclicked (run 51784764846) and inverted double-click.
  assert.match(main, /setPlayerFullscreen\(true, \{ elementOnly: true \}\)/);
  assert.match(main,
    /if \(!opts\.elementOnly && \(currentPlayback\?\.native \|\| nativeWindowFs\)\)/);
  assert.match(css, /\.pl:fullscreen\{[^}]*width:100%!important/);
});

test("derived works read cleanly: format, kind, poster, tabs", () => {
  assert.equal(orch.formatLabel("TV_SHORT"), "TV Short");
  assert.equal(orch.formatLabel("OVA"), "OVA");
  assert.equal(orch.formatLabel("MOVIE"), "Movie");
  assert.equal(orch.formatLabel(null), null);
  // Small AniList cover first, extraLarge only as fallback.
  assert.match(main, /poster_url: m\.coverImage\?\.large/);
  assert.match(main, /poster_alt_url: m\.coverImage\?\.extraLarge/);
  // Related section has its own tab; tabs stick below the search
  // pill instead of overlapping the heading/count.
  assert.match(main, /\["sec-related", t\("relatedWorks"\)\]/);
  assert.match(css, /\.dtabs\{top:68px/);
  assert.match(css, /\.sec\{scroll-margin-top:150px\}/);
});
