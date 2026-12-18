// v1.8.74 — requirement 2: every subtitle, not one.
//
// The player reduced a language's hits to a single file and the panel
// listed languages rather than files. These pin the menu model that
// replaces it: every file the services returned, per language, plus
// the tracks the stream itself carries, each reachable by its own
// index - and no silent fallback to the first file.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const O = require("../src/orchestrator.js");

const hits = {
  en: [{ release: "Gladiator.2000.1080p.BluRay" }, { release: "Gladiator.2000.720p" },
    { source: "wyzie" }],
  ar: [{ release: "جلاديتور" }],
  fr: [],
};

test("every file of a language is in the menu, not just the first", () => {
  const rows = O.subtitleMenu({ hits });
  const en = rows.find((r) => r.kind === "lang" && r.lang === "en");
  assert.equal(en.count, 3);
  assert.equal(en.files.length, 3);
  assert.deepEqual(en.files.map((f) => f.index), [0, 1, 2]);
  assert.equal(en.files[1].release, "Gladiator.2000.720p");
});

test("a language with no hits is not a row", () => {
  const rows = O.subtitleMenu({ hits });
  assert.ok(!rows.some((r) => r.lang === "fr"));
});

test("stream tracks come before the languages, with their own index", () => {
  const rows = O.subtitleMenu({ hits, embedded: [
    { index: 0, name: "English SDH", lang: "en" },
    { index: 1, name: "عربي", lang: "ar" }] });
  assert.equal(rows[0].kind, "embedded");
  assert.equal(rows[0].index, 0);
  assert.equal(rows[1].kind, "embedded");
  assert.equal(rows[1].index, 1);
  assert.equal(rows[2].kind, "lang");
});

test("choosing the third file loads the third file", () => {
  const menu = O.subtitleMenu({ hits });
  const en = menu.find((r) => r.lang === "en");
  const third = O.subtitleHitAt(hits, "en", en.files[2].index);
  assert.equal(third.source, "wyzie");
  assert.equal(O.subtitleHitAt(hits, "en", 1).release, "Gladiator.2000.720p");
});

test("an index outside the list is null, never the first file", () => {
  assert.equal(O.subtitleHitAt(hits, "en", 9), null);
  assert.equal(O.subtitleHitAt(hits, "en", -1), null);
  assert.equal(O.subtitleHitAt(hits, "xx", 0), null);
  assert.equal(O.subtitleHitAt(null, "en", 0), null);
});

test("a menu row label is the release name, trimmed, or the service", () => {
  assert.equal(O.subtitleFileLabel({ release: "Gladiator.2000.1080p.BluRay.x264" }),
    "Gladiator.2000.1080p.BluRay.x264");
  assert.equal(O.subtitleFileLabel({ release: "x".repeat(90) }).length, 64);
  assert.equal(O.subtitleFileLabel({ source: "wyzie" }), "wyzie");
  assert.equal(O.subtitleFileLabel({}, "File 1"), "File 1");
});

test("the off row leads when the caller wants one", () => {
  const rows = O.subtitleMenu({ hits, offLabel: "Off" });
  assert.deepEqual(rows[0], { kind: "off", label: "Off" });
});

test("an empty search is an empty menu, not a crash", () => {
  assert.deepEqual(O.subtitleMenu({}), []);
  assert.deepEqual(O.subtitleMenu(), []);
});

// ---------- wiring: the panel actually offers them ----------
const fs = require("node:fs");
const path = require("node:path");
const main = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8");

test("the panel is built from the menu model, and rows carry a file index", () => {
  assert.ok(main.includes("ORCH.subtitleMenu({ hits: subProbe.hits, embedded,"));
  assert.ok(main.includes('data-subfile="${f.index}"'));
  assert.ok(main.includes("chooseSub(b.dataset.sublang, parseInt(b.dataset.subfile, 10))"));
});

test("loading uses the exact file he picked, never bestSubHit", () => {
  assert.ok(main.includes("ORCH.subtitleHitAt(subProbe.hits, lang, fileIndex)"));
  assert.ok(!main.includes("const hit = bestSubHit(subProbe.hits[lang] || []);"),
    "a language must not collapse to one file again");
});

test("the fold is complete: it offers the rest behind a count", () => {
  assert.ok(main.includes('t("subMore")(sorted.length - shown.length)'));
  assert.ok(main.includes("subShowAll.add(b.dataset.submore)"));
});

test("the same language with a different file reloads instead of reusing", () => {
  assert.ok(main.includes("if (existing && (loadedSubFile === fileIndex || fileIndex == null))"));
});
