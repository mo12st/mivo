// The audio gate must judge the app on the fixture, never on whatever
// stream the player happened to open.
//
// On 23 Dec the gate ran a real network hunt, could not find the
// custom-stream row, kept "the stream the player already opened", and then
// reported the app as broken because a live provider stream carried no
// Arabic renditions. The gate passed whenever the hunt failed and failed
// whenever it succeeded.
//
// probe-fixture-guard.cjs is the single decision the probe now makes
// before it judges anything. These cases pin it: the fixture is the
// fixture, anything else is inconclusive, and the reason names what was
// measured so the next agent does not go looking in the app.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { fixtureVerdict } = require("../scripts/probe-fixture-guard.cjs");

const FIXTURE = "http://127.0.0.1:8731/hls-noar/master.m3u8";

test("the fixture playing is the fixture", () => {
  const v = fixtureVerdict({ expectedUrl: FIXTURE, hlsUrl: FIXTURE,
    videoSrc: "blob:http://tauri.localhost/abc", hlsLevels: 1 });
  assert.equal(v.ok, true);
  assert.equal(v.measured, FIXTURE);
});

test("a direct-file fixture counts when the element carries it", () => {
  const v = fixtureVerdict({ expectedUrl: "http://127.0.0.1:8731/film.mkv",
    hlsUrl: "", videoSrc: "http://127.0.0.1:8731/film.mkv", hlsLevels: -1 });
  assert.equal(v.ok, true);
});

test("a provider stream is inconclusive and is named", () => {
  const provider = "https://cdn.example.net/show/master.m3u8";
  const v = fixtureVerdict({ expectedUrl: FIXTURE, hlsUrl: provider,
    videoSrc: "blob:http://tauri.localhost/abc", hlsLevels: 3 });
  assert.equal(v.ok, false);
  assert.equal(v.measured, provider);
  assert.match(v.reason, /not the fixture/);
  assert.match(v.reason, /cdn\.example\.net/);
});

test("an attached but empty media source is inconclusive, not a fail", () => {
  // The 23 Dec state: hls.js had attached (blob:), levels 0, nothing read.
  const v = fixtureVerdict({ expectedUrl: FIXTURE, hlsUrl: "",
    videoSrc: "blob:http://tauri.localhost/40089d25", hlsLevels: 0 });
  assert.equal(v.ok, false);
  assert.match(v.reason, /never loaded the fixture/);
});

test("a case with no fixture set cannot judge anything", () => {
  const v = fixtureVerdict({ expectedUrl: "", hlsUrl: "", videoSrc: "", hlsLevels: 0 });
  assert.equal(v.ok, false);
  assert.match(v.reason, /no fixture url/);
});

test("the probe asks this before it judges the panel", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const src = fs.readFileSync(path.join(__dirname, "..", "scripts", "cdp-probe.mjs"), "utf8")
    .replace(/\r\n/g, "\n");
  const guard = src.indexOf("fixtureGuard.fixtureVerdict");
  const judge = src.indexOf("const problems = [];");
  assert.ok(guard > 0, "the probe does not ask which stream it measured");
  assert.ok(judge > 0, "the panel judging block moved");
  assert.ok(guard < judge, "the probe judges the panel before checking the fixture");
  assert.ok(src.includes("AUDIO CASE INCONCLUSIVE"));
});
