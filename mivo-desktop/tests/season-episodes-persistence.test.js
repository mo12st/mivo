// Two local stores keep whole works, episode lists included
// (mivo-anime-library and mivo-work-status). A status change carrying
// a short list used to overwrite the stored copy, so a short list
// survived restarts and was sliced into the part entry. Every write now
// carries the stored rows into the new copy: the list can only grow,
// and the next details fetch corrects a stale one.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const O = require("../src/orchestrator.js");

const MAIN = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8");
const ep = (season, episode, extra = {}) =>
  ({ id: `x:${season}:${episode}`, season, episode,
    name: `Episode ${episode}`, overview: null, thumbnail_url: null,
    released: null, rating: null, ...extra });
const season5 = (n) => Array.from({ length: n }, (_, i) => ep(5, i + 1));

test("a short write cannot shrink a stored long list", () => {
  const stored = { id: "tt2359704", title: "JoJo", episodes: season5(38) };
  const write = { id: "tt2359704", title: "JoJo", episodes: season5(6)
    .map((e) => ({ ...e, episode: e.episode + 32 })) };
  const kept = O.carryStoredEpisodes(stored, write);
  assert.equal(kept.episodes.length, 38);
  assert.equal(kept.episodes[0].episode, 1);
  assert.equal(kept.title, "JoJo");
});

test("a longer write is kept as it is", () => {
  const stored = { id: "x", episodes: season5(2) };
  const write = { id: "x", episodes: season5(38) };
  const kept = O.carryStoredEpisodes(stored, write);
  assert.equal(kept.episodes.length, 38);
});

test("the stored copy keeps its own learned fields", () => {
  const stored = { id: "x", episodes: [ep(6, 1, { name: "STEEL BALL RUN" })] };
  const write = { id: "x", episodes: [ep(6, 1, { name: "Episode 1" })] };
  const kept = O.carryStoredEpisodes(stored, write);
  assert.equal(kept.episodes[0].name, "STEEL BALL RUN");
});

test("a write with no episodes does not erase the stored list", () => {
  const stored = { id: "x", episodes: season5(12) };
  const kept = O.carryStoredEpisodes(stored, { id: "x", episodes: [] });
  assert.equal(kept.episodes.length, 12);
  const kept2 = O.carryStoredEpisodes(stored, { id: "x" });
  assert.equal(kept2.episodes.length, 12);
});

test("nothing stored means the write passes through untouched", () => {
  const write = { id: "x", episodes: season5(3) };
  assert.equal(O.carryStoredEpisodes(null, write), write);
  assert.equal(O.carryStoredEpisodes({ id: "x", episodes: [] }, write), write);
  const same = O.carryStoredEpisodes({ id: "x", episodes: season5(3) }, write);
  assert.equal(same, write, "an equal list is not rewritten");
  assert.equal(O.carryStoredEpisodes(null, null), null);
});

test("both status writers carry the stored episode list", () => {
  for (const fn of ["setAnimeLibStatus", "setWorkStatus"]) {
    const start = MAIN.indexOf(`function ${fn}(`);
    assert.ok(start > 0, `${fn} must exist`);
    const body = MAIN.slice(start, start + 900);
    assert.match(body, /ORCH\.carryStoredEpisodes\(all\[k\]\?\.item, item\)/,
      `${fn} must carry the stored copy`);
    assert.match(body, /item: kept/,
      `${fn} must store the carried copy, not the raw write`);
  }
  // the anime library write is the store that keeps whole works
  assert.match(MAIN, /localStorage\.setItem\("mivo-anime-library", JSON\.stringify\(all\)\)/);
});
