// v1.8.107: JoJo S5E1 (Stone Ocean) played S1E1 (Jonathan) —
// per-part anime sites index the plain parent title as the
// first part, and nothing rejected it for a season-5 hunt.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8")
  .replace(/\r\n/g, "\n");
const O = require("../src/orchestrator.js");
const main = read("src/main.js");

test("version is 1.8.133 everywhere it lives", () => {
  assert.equal(JSON.parse(read("package.json")).version, "1.8.133");
  assert.match(read("src-tauri/tauri.conf.json"), /"version": "1\.8\.133"/);
  assert.match(read("src-tauri/Cargo.toml"), /version = "1\.8\.133"/);
});

test("JoJo S5E1: plain first-part entry rejected, Stone Ocean wins", () => {
  const opts = { season: 5, episode: 1, anime: true,
    episodeName: "Stone Ocean" };
  assert.equal(O.resultMatchScore(["JoJo's Bizarre Adventure"],
    ["JoJo's Bizarre Adventure"], opts), -Infinity);
  const stone = O.resultMatchScore(["JoJo's Bizarre Adventure"],
    ["JoJo's Bizarre Adventure: STONE OCEAN"], opts);
  assert.ok(stone >= 4, `Stone Ocean clears the gate (${stone})`);
  // S1 hunt still accepts the plain entry; non-anime untouched.
  assert.ok(O.resultMatchScore(["JoJo's Bizarre Adventure"],
    ["JoJo's Bizarre Adventure"],
    { season: 1, episode: 1, anime: true,
      episodeName: "Dio the Invader" }) >= 4);
  assert.ok(O.resultMatchScore(["Some Show"], ["Some Show"],
    { season: 5, episode: 1, episodeName: "Stone Ocean" }) >= 4);
});

test("named-part query is foreground for season > 1", () => {
  const qs = O.huntTitleQueries("JoJo's Bizarre Adventure",
    { season: 5, episode: 1, episodeName: "Stone Ocean" });
  assert.ok(qs[1].includes("stone ocean"), qs.join(" | "));
});

test("hunt passes episode name and anime identity to scoring", () => {
  assert.ok(main.includes("episodeName: episode?.name || null"));
  assert.ok(main.includes("anime: isLikelyAnime(item)"));
});

test("HLS anime dub generalized: dub track cannot be capped out", () => {
  const lib = read("src-tauri/src/lib.rs");
  assert.ok(lib.includes("Round-robin by audio kind"));
  assert.ok(main.includes("const animeDub = isLikelyAnime(item)"));
  assert.ok(main.includes("animeDub ? 8 : 6"));
});
