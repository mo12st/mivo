// v1.8.24 UI report pass (forwarded audit of v1.8.21, rendered
// frontend at 900/1100/1440/1920, EN+AR): first-run welcome,
// Arabic meta, nav/search discoverability, rail skeletons +
// visible failure/retry, small-window fixes, library/downloads/
// settings clarity, landmarks/announcements, offline banner.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");
const css = read("src/styles.css");
const html = read("src/index.html");
const dl = read("src-tauri/src/downloads.rs");
const lib = read("src-tauri/src/lib.rs");
const ORCH = require("../src/orchestrator.js");

test("welcome only for genuinely fresh installs", () => {
  assert.strictEqual(ORCH.shouldShowWelcome(
    { hadSettings: false, onboarded: false }), true);
  assert.strictEqual(ORCH.shouldShowWelcome(
    { hadSettings: true, onboarded: false }), false);
  assert.strictEqual(ORCH.shouldShowWelcome(
    { hadSettings: false, onboarded: true }), false);
  assert.ok(main.includes("hadSettingsRaw"));
  assert.ok(main.includes('data-a="welcome-lang"'));
  assert.ok(main.includes('data-a="welcome-guest"'));
  assert.ok(main.includes("function showWelcome()"));
  // Sign-in from welcome marks onboarded and closes the modal.
  const signin = main.slice(main.indexOf('"google-signin": async'),
    main.indexOf('"google-sync": async'));
  assert.ok(signin.includes("settings.onboarded = true"), signin);
  assert.ok(signin.includes("closeModal(); renderTop(); render();"), signin);
});

test("runtime and genres speak the UI language", () => {
  assert.strictEqual(ORCH.runtimeLabelFor(24, "ar"), "24 دقيقة");
  assert.strictEqual(ORCH.runtimeLabelFor(125, "ar"), "2 س 5 د");
  assert.strictEqual(ORCH.runtimeLabelFor(60, "ar"), "1 س");
  assert.strictEqual(ORCH.runtimeLabelFor(24, "en"), "24 min");
  assert.strictEqual(ORCH.runtimeLabelFor(125, "en"), "2h 5m");
  assert.strictEqual(ORCH.runtimeLabelFor(0, "ar"), null);
  assert.strictEqual(ORCH.runtimeLabelFor(null, "en"), null);
  assert.ok(main.includes("i.genres.slice(0,3).map(genreLabel)"));
  assert.ok(main.includes('[t("runtime"), runtimeLabel(item)]'));
  // F direction: the hero's synopsis paragraph is gone - the plate's hero
  // is the mark, the facts and two actions. The overview still renders,
  // on the details page, which is what the next line asserts.
  assert.ok(!main.includes('<p dir="auto">${esc(i.overview)}</p>'));
  // The paragraph may carry a layout class (two columns only when both
  // carry real text), so the assertion is on the paragraph and its
  // direction, not on an exact attribute string.
  assert.match(main, /<p class="d-overview\$\{twoCol\}" dir="auto"/);
});

test("rail failure is visible and retryable; skeleton has rails", () => {
  assert.ok(main.includes("failedRails++"));
  assert.ok(main.includes("homeFailedRails = fresh.failedRails || 0"));
  assert.ok(main.includes('data-a="home-retry"'));
  assert.ok(main.includes("async function refreshHome()"));
  assert.ok(main.includes("skRail.repeat(3)"));
});

test("small-window and discoverability CSS", () => {
  assert.ok(css.includes("#side .ni:hover .lbl"));
  assert.ok(css.includes("@media(max-width:1100px){#top .sbar{width:min(250px,26vw)}"));
  assert.ok(css.includes(".spot-thumbs{display:none}"));
  assert.ok(css.includes("@media(max-width:900px){#side{top:13px;bottom:auto}}"));
  assert.ok(css.includes("@media(max-height:640px)"));
  // v1.8.107: data-tip is the one tooltip; the native title
  // duplicate on nav items is gone.
  // v1.8.137: nav label expands inline; a data-tip tooltip on top
  // duplicated it (his video overlap). No tooltip on nav items.
  assert.ok(!main.slice(main.indexOf("function renderSide()"),
    main.indexOf("function renderTop()")).includes("data-tip"));
});

test("library, status, settings clarity", () => {
  assert.ok(main.includes('Empty("library", t("libEmpty"), t("libEmptyBody")'));
  assert.ok(main.includes('role="tablist"'));
  assert.ok(main.includes('class="status-wrap"'));
  assert.ok(main.includes('ctl2 ctl-wrap'));
  assert.ok(css.includes(".sr .ctl2.ctl-wrap{flex-wrap:wrap"));
  assert.ok(main.includes('subSlider(t("subPos"), "line", -12, 2, 1, "lines")'));
  assert.ok(main.includes('fmt === "lines"'));
  assert.ok(main.includes("subprev-mix"));
});

test("downloads: open folder is internal-only, queue + disk shown", () => {
  assert.ok(dl.includes("pub fn download_open_dir(app: tauri::AppHandle)"));
  const open = dl.slice(dl.indexOf("pub fn download_open_dir"));
  assert.ok(open.includes("let root = downloads_root();"), open);
  assert.ok(!open.includes("dir: String"), open);
  assert.ok(lib.includes("downloads::download_open_dir"));
  assert.ok(dl.includes("pub free_bytes: Option<u64>"));
  assert.ok(main.includes('data-a="dl-open-folder"'));
  assert.ok(main.includes('data-a="dl-pause-all"'));
  assert.ok(main.includes('data-a="dl-resume-all"'));
  assert.ok(main.includes('t("queuedAt")'));
  assert.ok(main.includes("dlDirInfo?.free_bytes"));
});

test("landmarks, skip link, announcements, offline banner", () => {
  assert.ok(html.includes('class="skip-link" href="#view"'));
  // F direction: the sections are a nav landmark in the top bar rather
  // than a floating aside. The landmark itself is what matters.
  assert.ok(main.includes('nav id="side" class="nav" aria-label="Mivo"'));
  assert.ok(!html.includes('<aside id="side"'));
  assert.ok(html.includes('<main id="view" tabindex="-1"'));
  assert.ok(html.includes('id="sr-live"'));
  assert.ok(html.includes('id="offline-bar"'));
  assert.ok(main.includes("lastAnnouncedView"));
  assert.ok(main.includes("focusMainOnRender"));
  assert.ok(main.includes('window.addEventListener("offline", paintOfflineBar)'));
  assert.ok(main.includes('data-a="offline-retry"'));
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
