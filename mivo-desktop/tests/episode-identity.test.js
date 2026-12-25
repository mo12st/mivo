// EP-A01/A02/A04: episode identity must not erase specials,
// fractional episodes, or same-number parts, ordering follows
// release chronology when dates exist, and Play never opens a
// season-0 special when a real S1E1 exists.
const test = require("node:test");
const assert = require("node:assert/strict");
const ORCH = require("../src/orchestrator.js");

test("E0 and fractional episodes survive normalization", () => {
  const out = ORCH.normalizeEpisodes([
    { season: 1, episode: 1, name: "One" },
    { season: 0, episode: 1, name: "OVA" },
    { season: 1, episode: 0, name: "Prologue" },
    { season: 1, episode: 5.5, name: "Recap" },
    { season: 1, episode: 6, name: "Six" },
  ]);
  assert.equal(out.length, 5);
  assert.ok(out.some((e) => e.season === 0), "special kept");
  assert.ok(out.some((e) => e.episode === 0), "E0 kept");
  assert.ok(out.some((e) => e.episode === 5.5), "fractional kept");
});

test("same-number parts are distinct rows, exact duplicates collapse", () => {
  const out = ORCH.normalizeEpisodes([
    { season: 2, episode: 1, part: 1, name: "Part 1" },
    { season: 2, episode: 1, part: 2, name: "Part 2" },
    { season: 2, episode: 1, part: 1, name: "Part 1", overview: "richer" },
  ]);
  assert.equal(out.length, 2);
  assert.equal(out.find((e) => e.part === 1).overview, "richer");
});

test("dated episodes order by release chronology, not numbering", () => {
  const out = ORCH.normalizeEpisodes([
    { season: 0, episode: 1, name: "Special", released: "2024-06-01" },
    { season: 1, episode: 1, name: "One", released: "2024-01-01" },
    { season: 1, episode: 2, name: "Two", released: "2024-01-08" },
  ]);
  assert.deepEqual(out.map((e) => e.name), ["One", "Two", "Special"]);
});

test("laneEpisode opens S1E1, never the S0 special (EP-A04)", () => {
  const item = { media_type: "series", episodes: [
    { season: 0, episode: 1, name: "OVA" },
    { season: 1, episode: 2, name: "Two" },
    { season: 1, episode: 1, name: "One" },
  ] };
  const pick = ORCH.laneEpisode(item, null, {});
  assert.equal(pick.season, 1);
  assert.equal(pick.episode, 1);
});
