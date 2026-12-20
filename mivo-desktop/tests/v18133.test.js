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
  const renderSide = main.slice(main.indexOf("function renderSide()"),
    main.indexOf("function renderTop()"));
  assert.ok(!renderSide.includes("data-tip"),
    "nav button must not carry a tooltip duplicating its inline label");
  assert.ok(renderSide.includes('class="lbl"'));
  assert.ok(css.includes("#side .ni .lbl{white-space:nowrap}"));
});

test("details status never renders a raw AniList enum", () => {
  assert.ok(main.includes("const statusLabel = (x) => {"));
  assert.ok(main.includes('NOT_YET_RELEASED: "statusUpcoming"'));
  assert.ok(main.includes("${esc(statusLabel(item.status))}"),
    "tagrow uses statusLabel");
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
    main.indexOf("async function loadCharacters()") + 900);
  assert.ok(loadCharacters.includes("loadCastPhotos();\n    if (view === \"season\")"));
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

test("version is 1.8.137 everywhere it lives", () => {
  assert.equal(JSON.parse(read("package.json")).version, "1.8.137");
  assert.ok(read("src-tauri/Cargo.toml").includes('version = "1.8.137"'));
  assert.equal(JSON.parse(read("src-tauri/tauri.conf.json")).version, "1.8.137");
});
