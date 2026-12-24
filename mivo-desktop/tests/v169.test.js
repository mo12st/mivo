// v1.6.9: his screenshot — controls stacked over the brand
// because the nav pill carried 12 icons. Browsing sections stay
// in the pill; History/Taste/Downloads/Extensions/Settings move
// into the profile menu, opened from the avatar, with Profile
// itself as the first item.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const main = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8");
const css = fs.readFileSync(path.join(__dirname, "../src/styles.css"), "utf8");
const { withoutGlass } = require("./glass-exception");

const navDecl = main.slice(main.indexOf("const NAV ="),
  main.indexOf("let profMenuOpen"));

test("pill is browsing-only, profile menu carries the rest", () => {
  const nav = navDecl.slice(0, navDecl.indexOf("const PROFILE_MENU"));
  for (const k of ["home", "discover", "movies", "tv", "anime",
      "animation", "library"])
    assert.ok(nav.includes(`["${k}",`), k);
  for (const k of ["history", "taste", "downloads", "extensions",
      "settings", "profile"])
    assert.ok(!nav.includes(`["${k}",`), `${k} left the pill`);
  const menu = navDecl.slice(navDecl.indexOf("const PROFILE_MENU"));
  // Profile itself first, then exactly the sections he circled.
  assert.deepEqual([...menu.matchAll(/\["(\w+)",/g)].map((m) => m[1]),
    ["profile", "history", "taste", "wrapped", "downloads", "extensions", "settings"]);
});

test("avatar toggles the menu, items navigate, menu closes", () => {
  const top = main.slice(main.indexOf("function renderTop()"),
    main.indexOf("function applyLang()"));
  assert.ok(top.includes('aria-haspopup="menu"'));
  assert.ok(top.includes('id="prof-menu"'));
  assert.ok(top.includes("PROFILE_MENU.map"));
  assert.ok(top.includes('data-a="nav" data-to="${k}"'));
  // Avatar no longer jumps straight to Profile.
  assert.ok(!main.includes('prof: () => go("profile")'));
  assert.ok(main.includes("profMenuOpen = !profMenuOpen"));
  // Outside click, item click, Escape and programmatic nav close it.
  assert.ok(main.includes('!e.target.closest("#prof-menu, .prof-top")'));
  assert.ok(main.includes("if (profMenuOpen) { closeProfMenu();"));
  const go = main.slice(main.indexOf("function go(to"),
    main.indexOf("async function openDetails"));
  assert.ok(go.includes("profMenuOpen = false"));
});

test("downloads badge survives the move, brand cannot be overlapped", () => {
  assert.ok(main.includes("function syncDlBadge()"));
  assert.ok(main.includes('class="prof-dl"'));
  assert.ok(css.includes(".prof-menu{position:absolute"));
  assert.ok(css.includes(".prof-dl[hidden]{display:none}"));
  const block = withoutGlass(css).slice(withoutGlass(css).indexOf("v1.6.9 profile menu"));
  assert.ok(block.includes("#top .brand{position:relative;z-index:2;flex:none}"));
  assert.ok(block.includes("@media(max-width:1240px){#top .wordmark{display:none}}"));
  assert.ok(!/backdrop-filter/.test(block), "no backdrop blur");
  assert.deepEqual(block.match(/[^\n]*filter:blur[^\n]*/g) || [],
    [".art.soft-hero img{filter:blur(18px) brightness(.72)!important;transform:scale(1.12)}",
     ".er .tx p.spo{filter:blur(3px)!important;width:fit-content;max-width:100%}"]);
});
