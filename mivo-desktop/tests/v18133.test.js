// v1.8.137: video-frame fixes — nav label duplication, raw status
// enum, wrong empty-season copy, initials-only cast, episode click
// errors swallowed outside the action handler.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");
const css = read("src/styles.css");
const i18n = read("src/i18n.js");

test("nav pill shows its label once, not label + tooltip", () => {
  // F direction: the item template moved out of renderSide, so the
  // assertion follows it. A nav word still carries its label once.
  const navItem = main.slice(main.indexOf("const navItem = ([k]) =>"),
    main.indexOf("const navHtml = () =>"));
  assert.ok(!navItem.includes("data-tip"),
    "nav button must not carry a tooltip duplicating its inline label");
  assert.ok(navItem.includes('class="lbl"'));
  assert.ok(css.includes("#side .ni .lbl{white-space:nowrap}"));
});

test("details status never renders a raw AniList enum", () => {
  assert.ok(main.includes("const statusLabel = (x) => {"));
  assert.ok(main.includes('NOT_YET_RELEASED: "statusUpcoming"'));
  // F direction: the kind/status tag row left the details header (it
  // duplicated the facts line). Status still renders through statusLabel,
  // in the Details table, which is the one place it now appears.
  assert.ok(main.includes('[t("status"), item.status ? statusLabel(item.status) : null]'),
    "the Details table renders the status through statusLabel");
  assert.ok(!main.includes("${esc(item.status)}"),
    "no raw status interpolation left");
  assert.ok(main.includes('[t("status"), item.status ? statusLabel(item.status) : null]'));
});

test("empty episode season uses episode copy, not anime-season copy", () => {
  assert.ok(main.includes('t("episodesEmpty")'));
  assert.ok(i18n.includes('episodesEmpty:"No episodes listed for this season yet."'));
  assert.ok(i18n.includes("episodesEmpty:\"لسه مفيش حلقات"));
  const episodesHtml = main.slice(main.indexOf("function episodesHtml"),
    main.indexOf("function episodesHtml") + 400);
  assert.ok(!episodesHtml.includes("seasonEmpty"));
});

test("cast photos load even when enrichment is not richer", () => {
  const loadCharacters = main.slice(main.indexOf("async function loadCharacters()"),
    main.indexOf("async function loadCharacters()") + 1800);
  // The photo lookup still runs before the section is dropped; the
  // cast chrome sync now sits between them.
  assert.ok(/loadCastPhotos\(\);\s*syncCastChrome\(\);/.test(loadCharacters));
  assert.ok(main.includes('!c.photo && actor ? `data-cast-name="${esc(actor)}"`'),
    "photo lookup keyed on actor, never fictional character");
  assert.ok(main.includes('el.closest?.(".cav")) el.remove()'),
    "broken cast photo falls back to initials cleanly");
});

test("episode click returns the play promise to the action handler", () => {
  assert.ok(main.includes("return autoPlay(currentItem, { ...ep,"),
    "episode action must return autoPlay so failures surface");
});

test("working server survives episode change (Firefly Wedding)", () => {
  // Unknown-clean anime winner pins; dirty never does.
  assert.ok(main.includes('pinCleanliness === "dirty") return;'));
  assert.ok(main.includes("sessionSeriesPin = { itemId: item.id, provider,"));
  assert.ok(main.includes("sessionSeriesPin?.itemId === item?.id"));
  // Pinned server full/dead: backups are in the fast lane too.
  assert.ok(main.includes("seriesPin ? 3 : 5, seriesPin ? 1800 : 3500"));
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
