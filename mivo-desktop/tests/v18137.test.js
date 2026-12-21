// v1.8.137: GOT audit leftovers — dead tmdbKeyed URL in Sources
// sheet, embed lane locked without IMDb id, TMDB id dropped by
// home cache, "Now playing" in sheet/click guard before first
// frame, star 0 in hub/IMDb card.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");
test("version is 1.8.146", () => {
  assert.equal(JSON.parse(read("package.json")).version, "1.8.146");
});
test("embed lane unlocks on carried TMDB id; sheet never builds dead URL", () => {
  assert.ok(main.includes('if (imdbIdOf(item) || /^\\d+$/.test(String(item.tmdb_id'));
  assert.ok(main.includes("!x.tmdbKeyed ||"));
  assert.ok(main.includes("srv.tv(item.tmdb_id || item.moviedb_id,"));
  assert.ok(main.includes("episode-suffixed id"));
});
test("home cache keeps tmdb id and honest rating", () => {
  assert.ok(main.includes("tmdb_id: i.tmdb_id || i.moviedb_id || null,"));
  assert.ok(main.includes("rating: +i.rating > 0 ? i.rating : null,"));
});
test("now playing honest in sheet and click guard", () => {
  assert.ok(main.includes("i === playCtx.idx && playCtx.session?.confirmed && !playerFailState"));
  assert.ok(main.includes('view === "watch" && playCtx?.session?.confirmed && !playerFailState'));
});
test("no star 0 in hub card or IMDb card", () => {
  assert.ok(main.includes("if (+i.rating > 0 && yr)"));
  assert.ok(main.includes('return r > 0 ? r : null; // "0" is no rating'));
  assert.ok(main.includes("if (!(r > 0) || currentItem?.id !== item.id) return;"));
});
