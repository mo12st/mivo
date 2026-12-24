// Naming a part whose season TVMaze does not file (v1.8.64). His Steel
// Ball Run page was headed "JoJo's Bizarre Adventure · Season 6" while
// the Stone Ocean page carried its own name, because TVMaze files Steel
// Ball Run as a separate show (id 90817) and season 5 of the parent as
// "Stone Ocean". The part name is in the season's own first episode
// ("STEEL BALL RUN" on Cinemeta's S6E1), so it is used when it reads as
// a name, and a separately filed TVMaze show may confirm it only when
// its premiere falls inside the season's air window.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const O = require("../src/orchestrator.js");

const MAIN = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8");

test("a shouting first-episode title is a part name, set in title case", () => {
  assert.equal(O.partNameFromEpisode("STEEL BALL RUN", "JoJo's Bizarre Adventure"),
    "Steel Ball Run");
  assert.equal(O.partNameFromEpisode("Stone Ocean", "JoJo's Bizarre Adventure"),
    "Stone Ocean");
  assert.equal(O.partNameFromEpisode("PHANTOM BLOOD", "JoJo's Bizarre Adventure"),
    "Phantom Blood");
});

test("ordinary first-episode titles are not part names", () => {
  for (const t of ["Episode 1", "episode 12", "Ep 3", "Pilot", "Chapter 2",
    "Part 1", "Special", "", null, "1", "  "])
    assert.equal(O.partNameFromEpisode(t, "Some Show"), null, String(t));
});

test("the series' own name repeated back is not a part name", () => {
  assert.equal(O.partNameFromEpisode("JoJo's Bizarre Adventure",
    "JoJo's Bizarre Adventure"), null);
});

test("small words stay lower case, the first word is capitalised", () => {
  assert.equal(O.titleCaseShouting("THE DEVIL'S PALM"), "The Devil's Palm");
  assert.equal(O.titleCaseShouting("Steel Ball Run"), "Steel Ball Run");
});

test("a separately filed show only names the season inside its air window", () => {
  const eps = [{ released: "2026-03-19" }, { released: "2026-09-25" },
    { released: "2026-12-04" }];
  assert.equal(O.tvmazePartAccepted(
    { name: "Steel Ball Run: JoJo's Bizarre Adventure", premiered: "2026-03-19" }, eps), true);
  assert.equal(O.tvmazePartAccepted(
    { name: "Some Namesake", premiered: "1994-01-01" }, eps), false);
  assert.equal(O.tvmazePartAccepted({ name: "No date" }, eps), false);
  assert.equal(O.tvmazePartAccepted({ premiered: "2026-03-19" }, []), false);
});

test("the heading falls back to the episode name, then to the generic label", () => {
  const start = MAIN.indexOf("function vSeasonPage()");
  const body = MAIN.slice(start, MAIN.indexOf("// ---------- profile"));
  assert.match(body, /ORCH\.partNameFromEpisode\(st\.eps\[0\]\?\.name, item\.title\)/);
  assert.match(body, /<h1>\$\{esc\(partName \|\| `\$\{item\.title\} · \$\{t\("season"\)\(season\)\}`\)\}<\/h1>/);
  assert.match(body, /learnPartName\(item, season, partName, st\.eps\)/);
});

test("the accepted name is written to the season index, once per season", () => {
  const start = MAIN.indexOf("async function learnPartName(");
  const body = MAIN.slice(start, start + 1200);
  assert.match(body, /api\.tvmaze\.com\/search\/shows\?q=/);
  assert.match(body, /ORCH\?\.tvmazePartAccepted\?\.\(show, eps\)/);
  assert.match(body, /if \(!row \|\| row\.name\) return;/);
  assert.match(body, /localStorage\.setItem\("mivo-season-index"/);
  assert.match(body, /partNameTried\.add\(key\)/);
});
