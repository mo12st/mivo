// v1.8.107 — purpose pass (dead rail arrows, nav overlap, light
// Play, killed Concept C signals, duplicates), PS5 layer
// (ambient tint, focus feel, directional transitions, arrow +
// gamepad nav, interface sounds) and hunt measurement counters.
// Behavioural where the model is pure; wiring where it is DOM.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const O = require("../src/orchestrator.js");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const main = read("src/main.js");
const css = read("src/styles.css");
const html = read("src/index.html");
const i18n = read("src/i18n.js");
const NOW = Date.UTC(2026, 11, 19);

test("hunt counters: record, guards, diagnostics denominator", () => {
  let mem = O.recordHuntMemory(null, "MyCima",
    { queried: true, responded: true, matched: true,
      anyLinks: true, found: true }, { now: NOW }).memory;
  mem = O.recordHuntMemory(mem, "MyCima",
    { queried: true }, { now: NOW }).memory;
  const diag = O.serverMemoryDiagnostics(mem, {}, NOW);
  assert.equal(diag.hunts.mycima.hunts, 2);
  assert.equal(diag.hunts.mycima.streams, 1);
  assert.equal(O.recordHuntMemory(mem, "MyCima",
    { queried: false }, { now: NOW }).recorded, false);
  // applyHuntOutcome is pure and leaves reputation fields alone.
  const st = O.applyHuntOutcome(
    { ok: 5, fail: 1, recent: "111110", streak: 0, last: NOW },
    { responded: true }, NOW);
  assert.equal(st.ok, 5);
  assert.equal(st.recent, "111110");
  assert.equal(st.last, NOW);
  assert.equal(st.hunts, 1);
});

test("hunt recording is wired outside the hunt-provider log condition", () => {
  const finish = main.indexOf("finishHunt();");
  const logCond = main.indexOf("const huntState =");
  assert.ok(finish > 0 && logCond > finish,
    "recordHunt runs before/outside the log condition");
  assert.match(main, /queried = true;/);
  assert.match(main, /recordHunt\(prov\.name/);
  assert.match(main, /hunt-memory streams\/links\/matched/);
  // Native providers only: extensions never record hunts.
  assert.ok(!/recordHunt\(ext\./.test(main));
});

test("rail arrows resolve through their section, not .rh sibling", () => {
  assert.match(main,
    /el\.closest\("section,\.sec"\)\?\.querySelector\("\.car,\.cast"\)/);
  assert.ok(!main.includes('closest(".rh")?.nextElementSibling'));
});

test("light theme: Play label is var(--bg) on var(--text) fill", () => {
  assert.match(css,
    /\.spot-hero \.acts \.btn\.p,\.dinfo \.acts \.btn\.p\{background:var\(--text\);color:var\(--bg\)\}/);
  // Paper & Ink really is the light case this fixes.
  const paper = O.THEMES.find((t) => t.id === "paper");
  assert.equal(paper.kind, "light");
  assert.ok(O.contrastRatio(paper.tokens.bg, paper.tokens.text) > 7);
});

test("Concept C inset signals survive the low-power reset", () => {
  for (const sel of ["#side .ni.on", ".chip.on", ".spot-thumb.on",
      ".er.cur", ".snav button.on"])
    assert.ok(css.includes(sel + "{box-shadow:inset")
      || css.includes(sel + "{box-shadow:0 0 0 2px")
      || new RegExp(sel.replace(/[.#]/g, "\\$&")
        + "\\{[^}]*!important").test(css), sel);
  assert.match(css, /\.art\.soft-hero img\{filter:blur\(18px\) brightness\(\.72\)!important;/);
});

test("nav pill cannot grow over search at <=1240px; offline bar below top", () => {
  assert.match(css, /@media\(max-width:1240px\)\{\s*#side \.ni:hover/);
  assert.match(css, /#offline-bar\{position:absolute;top:72px/);
  // One tooltip: data-tip only, no native title duplicate.
  assert.ok(!/data-tip="\$\{esc\(t\(k\)\)\}" title=/.test(main));
});

test("duplicates removed: today badge, big search, second Back, player title", () => {
  assert.ok(!main.includes('rank-bdg">${ic("spark")}#'));
  assert.ok(!main.includes('id="bigq"'));
  assert.ok(!main.includes('data-a="season-back"'));
  assert.ok(!main.includes('class="ptitle-c"'));
  assert.ok(!main.includes('id="p-quality">'));
  assert.match(main, /id="p-qualitybar"/);
  assert.match(main, /id="p-qsec" open/);
  // Discover labels localized, sort options distinct.
  assert.match(main, /esc\(genreLabel\(g\)\)\}<\/button>/);
  assert.match(main, /animeStatusLabel\(x\)/);
  assert.match(main, /pop: \(x, y\) => \(\(y\.popularity/);
});

test("ambient tint: two layers, phGrad colour, three call sites", () => {
  assert.match(html, /id="amb-a"/);
  assert.match(html, /id="amb-b"/);
  assert.match(main, /next\.style\.setProperty\("--amb", phGrad\(title\)\[0\]\)/);
  assert.match(main, /setAmbient\(btn\?\.getAttribute\("aria-label"\)\)/);
  assert.match(main, /setAmbientSoon\(cardItem\.title\)/);
  assert.match(main, /setAmbient\(currentItem\.title\)/);
  assert.match(css, /#amb-a\.on,#amb-b\.on\{opacity:\.16\}/);
});

test("interface sounds: setting, cues, player silence, i18n", () => {
  assert.match(main, /uiSounds: true/);
  assert.match(main, /"spotlightRotate", "uiSounds", "gpuAccel"/);
  assert.match(main, /sToggle\("uiSounds"/);
  assert.match(main, /window\.MIVO_UI_SOUNDS\?\.play\(kind\)/);
  assert.match(main, /if \(playerOpen && kind !== "warning" && kind !== "error"\) return;/);
  assert.match(main, /uiCue\("play"\)/);
  assert.match(main, /uiCue\(settings\[k\] \? "toggle" : "toggleOff"\)/);
  assert.match(i18n, /uiSounds:"Interface sounds"/);
  assert.match(i18n, /uiSounds:"أصوات الواجهة"/);
});

test("arrow + gamepad navigation and directional transitions", () => {
  assert.match(main, /function moveFocus\(dir\)/);
  assert.match(main, /ArrowLeft: "left"/);
  assert.match(main, /startGamepadNav\(\)/);
  assert.match(main, /edge\(14, \(\) => moveFocus\("left"\)\)/);
  assert.ok(main.includes('else if ($("#modal")) closeModal();'));
  assert.match(main, /document\.body\.dataset\.nav = navDir/);
  assert.match(main, /classList\.add\("nav-anim"\)/);
  assert.match(css, /body\[data-nav="fwd"\] \.vin\.nav-anim/);
  assert.match(css, /\.mc:focus-visible\{transition-delay:0s\}/);
  // Same-page repaint does not replay: nav-anim only inside the
  // view-changed branch of render().
  const branch = main.slice(main.indexOf("if (view !== lastAnnouncedView)"));
  assert.ok(branch.indexOf("nav-anim") < branch.indexOf("lastAnnouncedView = view"));
});

test("verified flags and Anime3rb exclusion untouched", () => {
  for (const name of ["TopCinema", "Aflaam", "Faselhd", "Wecima"])
    assert.ok(!main.includes(`internalName: "${name}"`), `${name} removed v1.8.107`);
  assert.ok(!main.includes('internalName: "Anim3rb"'));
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

test("every planned provider leaves a trace before its lane wait", () => {
  // Run 51615771358: hunt n=8 in 815ms, Miruro/Anikoto/GogoAnime zero
  // log lines - a provider returning zero (or never settling) left no
  // trace, so the log could not distinguish planned/queued/empty.
  assert.match(main, /hunt-plan providers=\$\{providers\.length\}`\n\s+\+ ` names=\$\{providers\.map\(\(p\) => p\.internalName\)\.join\(","\)\}/);
  const queued = main.indexOf("state=queued idx=${provIdx}");
  const lane = main.indexOf("await laneGate(provIdx");
  assert.ok(queued > 0 && lane > queued,
    "queued line must precede the lane wait it explains");
});
