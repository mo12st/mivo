// UI heaviness (Core 2 Duo, v1.8.139 tree): Home full re-renders
// several times after open ate clicks, invisible overlays ate
// clicks, and background poster/hunt work was not gated in Lite.
// Intent/details hunts (anime speed/dubs) must stay untouched.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js"), css = read("src/styles.css");

test("background home repaints coalesce and never land mid-click", () => {
  assert.ok(main.includes("function queueBackgroundHomeRepaint(reason)"));
  assert.ok(main.includes("if (pointerHeld && Date.now() - pointerHeldAt < 5000)"));
  assert.ok(main.includes('queueBackgroundHomeRepaint("catalog-refresh")'));
  assert.ok(main.includes('queueBackgroundHomeRepaint("season-learn")'));
  assert.ok(main.includes('queueBackgroundHomeRepaint("drive-merge")'));
  // The old immediate full renders from background work are gone.
  assert.ok(!main.includes(
    "if (learned && view === v0 && ($(\"#view\")?.scrollTop || 0) < 80) render();"));
  assert.ok(!main.includes(
    'if (merged && (view === "library" || view === "profile" || view === "home")) render();'));
});

test("identical catalog refresh does not repaint Home at all", () => {
  assert.ok(main.includes("repaint skipped"));
  assert.ok(main.includes("railSig(home) === beforeSig"));
});

test("lite gates background poster warming and viewport hunt only", () => {
  assert.ok(main.includes(
    "if (liteMode()) return; // background poster warming"));
  assert.ok(main.includes("if (!root || liteMode() || !settings.prefetchSources"));
  // Intent prefetch (hover/focus Play) is NOT lite-gated: anime
  // opening speed and dub discovery ride on it.
  const intent = main.slice(main.indexOf("function intentPrefetch"),
    main.indexOf("function scheduleViewportPrefetch"));
  assert.ok(!intent.includes("liteMode()"), "intent hunt stays ungated");
  // Season learning is throttled in lite, not removed.
  assert.ok(main.includes("liteMode() ? 6 : 16"));
  assert.ok(main.includes("Math.min(liteMode() ? 1 : 4, want.length)"));
});

test("invisible overlays never eat clicks; visible state unchanged", () => {
  for (const s of [
    ".hov-acts{pointer-events:none}",
    "*:hover>.hov-acts,*:focus-within>.hov-acts{pointer-events:auto}",
    ".car-arrow{pointer-events:none}",
    ".rail:hover .car-arrow,.rail:focus-within .car-arrow{pointer-events:auto}",
    ".rail:hover .car-arrow[disabled],.rail:focus-within .car-arrow[disabled]{pointer-events:none}",
    ".rail .explore{pointer-events:none}",
    ".hub .hub-rail .explore{pointer-events:auto}",
    ".epplay,.ec .th .pl2,.er .th .pl2{pointer-events:none}",
    ".po .rb,.po .btn,.po .cbtn{pointer-events:none}",
    "body.lite #amb-a,body.lite #amb-b,body.lite #fbg-a,body.lite #fbg-b{display:none}",
  ]) assert.ok(css.includes(s), s);
});

// The version lives in three files and the app reports Cargo's copy at
// runtime (env!("CARGO_PKG_VERSION") in app_info), so a release that
// bumps two of the three ships a build that lies about itself. Assert
// the three agree instead of pinning a literal that goes stale the
// moment someone bumps the version (1.8.145 shipped with this test
// still asserting 1.8.144, so the prebuild gate was red on main).

test("version agrees across package.json, tauri.conf.json and Cargo.toml", () => {
  const pkg = JSON.parse(read("package.json")).version;
  const conf = JSON.parse(read("src-tauri/tauri.conf.json")).version;
  const cargo = /\[package\][\s\S]*?\nversion = "([^"]+)"/.exec(read("src-tauri/Cargo.toml"))[1];
  assert.match(pkg, /^\d+\.\d+\.\d+$/);
  assert.equal(conf, pkg);
  assert.equal(cargo, pkg);
});
