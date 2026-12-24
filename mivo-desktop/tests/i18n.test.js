// Interface strings: the table moved out of main.js into i18n.js, so these
// call the module instead of looking for the text inside main.js.
const { test } = require("node:test");
const assert = require("node:assert/strict");

// ---------- interface strings ----------

const i18n = require("../src/i18n.js");

test("both first-class languages carry the same keys", () => {
  // Arabic is a first-class UI language, not a partial translation: a string
  // added to English without its Arabic twin would ship as English text.
  const en = Object.keys(i18n.STR.en).sort();
  const ar = Object.keys(i18n.STR.ar).sort();
  assert.deepEqual(ar, en);
});

test("a partial language falls back to English per key", () => {
  assert.equal(i18n.t("fr", "home"), "Accueil");
  assert.equal(i18n.t("fr", "animeHome"), "Anime home"); // not translated yet
  assert.equal(i18n.t("es", "watchlist"), "Por ver");
});

test("an unknown language falls back to English", () => {
  assert.equal(i18n.t("zz", "home"), "Home");
  assert.equal(i18n.t(undefined, "home"), "Home");
});

test("a key that exists nowhere returns itself, never undefined", () => {
  assert.equal(i18n.t("en", "no_such_key"), "no_such_key");
  assert.equal(i18n.t("ar", "no_such_key"), "no_such_key");
});

test("rail titles and view labels resolve per language with a fallback", () => {
  assert.equal(i18n.railTitle("en", "no_such_rail"), "no_such_rail");
  assert.equal(i18n.viewLabel("en", "movies"), "Movies");
  assert.equal(i18n.viewLabel("zz", "movies"), "Movies");
});
