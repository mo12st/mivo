// The home page must not present a saved copy as live data.
//
// The bundled snapshot paints with zero network, so an outage or a hung
// request produced a page that looked completely loaded: rails, posters, a
// single "1 section could not load" line that counted rails (and was floored
// to 1) rather than describing the catalogue. A broken page gets reported; a
// page that quietly shows old data as current gets believed.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const main = fs.readFileSync(path.join(__dirname, "..", "src/main.js"), "utf8");
const snap = fs.readFileSync(path.join(__dirname, "..", "src/catalog-snapshot.js"), "utf8");
const i18n = fs.readFileSync(path.join(__dirname, "..", "src/i18n.js"), "utf8");

test("the snapshot carries the day it was taken", () => {
  const m = snap.match(/__MIVO_HOME_SNAPSHOT\.savedAt\s*=\s*"(\d{4}-\d{2}-\d{2})"/);
  assert.ok(m, "catalog-snapshot.js does not expose savedAt");
  assert.ok(!isNaN(new Date(m[1] + "T00:00:00")), "savedAt is not a date");
});

test("the notice is dated and translated in both languages", () => {
  assert.match(main, /snapshotNotice/);
  assert.match(main, /__MIVO_HOME_SNAPSHOT\?\.savedAt/);
  assert.strictEqual((i18n.match(/snapshotNotice:/g) || []).length, 2,
    "snapshotNotice needs an English and an Arabic string");
  assert.strictEqual((i18n.match(/catLoading:/g) || []).length, 2,
    "catLoading needs an English and an Arabic string");
});

test("a stale copy outranks the section count", () => {
  const stale = main.indexOf("const staleLine");
  const count = main.indexOf('const railNotice = staleLine || loadingLine || (homeFailedRails > 0');
  assert.ok(stale > 0 && count > stale, "railNotice no longer prefers the stale line over the count");
});

test("in flight over a saved copy says so", () => {
  assert.match(main, /homeInFlight = true;/, "the boot paint does not mark the catalogue in flight");
  assert.match(main, /homeInFlight = false/, "nothing clears the in-flight mark");
  assert.match(main, /const loadingLine = !staleLine && homeInFlight/);
});

test("a failed refresh over a saved copy marks the paint stale", () => {
  assert.match(main, /homeStale = homeSource === "snapshot" \|\| homeSource === "cache"/);
  assert.match(main, /homeSource = "network"; homeStale = false;/);
});
