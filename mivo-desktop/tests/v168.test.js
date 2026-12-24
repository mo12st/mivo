// v1.6.8: picking a derived part in the season row opens its own
// page (own banner/description/trailer); design-audit fixes keep
// every theme honest (no hardcoded black melt / crimson chips).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const O = require("../src/orchestrator.js");
const main = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8");
const css = fs.readFileSync(path.join(__dirname, "../src/styles.css"), "utf8");

const jojo = { id: "tt2359703", title: "JoJo's Bizarre Adventure",
  poster_url: "parent-poster", backdrop_url: "parent-banner",
  overview: "parent overview", trailer_youtube_id: "parentTrailer" };
const sbr = { season: 7, name: "Steel Ball Run", poster: "sbr-poster",
  backdrop: "sbr-banner", summary: "SBR summary", trailer: "sbrTrailer" };
const ordinary = { season: 2, name: "Season 2",
  poster: "sc-poster", summary: "SC summary" }; // generic label: not derived

test("every season chip navigates to its own page (watch page excepted)", () => {
  const plan = O.seasonSelectorPlan(jojo, [1, 2, 7],
    { 2: ordinary, 7: sbr }, "details");
  assert.deepEqual(plan.map((p) => p.derived), [false, false, true]);
  assert.equal(plan[2].name, "Steel Ball Run");
  // Watch page never navigates away mid-playback.
  assert.ok(O.seasonSelectorPlan(jojo, [1, 7], { 7: sbr }, "watch")
    .every((p) => !p.derived));
  // First season is the original work, not a derived page.
  assert.equal(O.seasonSelectorPlan(jojo, [7], { 7: sbr }, "details")[0].derived, false);
  // Wiring: derived chip uses the season-page action with its name.
  assert.ok(main.includes('data-a="${view === "watch" ? "season" : "season-page"}"'));
  assert.ok(main.includes("seasonSelectorPlan(item, seasons, metaBySeason, view)"));
});

test("season page art is the part's own, never the parent's", () => {
  assert.deepEqual(O.seasonPageArt(jojo, sbr, "ep-still"),
    { title: "Steel Ball Run", poster: "sbr-poster", posterOwn: true,
      backdrop: "sbr-banner", overview: "SBR summary" });
  // No own backdrop learned: its episode still stands in.
  assert.equal(O.seasonPageArt(jojo, { ...sbr, backdrop: null }, "ep-still").backdrop, "ep-still");
  // Nothing of its own: no parent banner/overview borrowing.
  const bare = O.seasonPageArt(jojo, { season: 7 }, null);
  assert.equal(bare.backdrop, null);
  assert.equal(bare.overview, null);
  // Banner is actually painted on the season page, own art only.
  assert.ok(main.includes('class="season-banner"'));
  assert.ok(main.includes("poster_url: null, logo_url: null"));
  assert.ok(css.includes(".season-banner{"));
});

test("design audit: banner melt and active states follow the theme", () => {
  const block = css.slice(css.indexOf("v1.6.8 design audit"));
  assert.ok(block.includes("color-mix(in srgb,var(--bg)"));
  assert.ok(block.includes(".chip.on{background:color-mix(in srgb,var(--red)"));
  assert.ok(block.includes(".ni.on{background:linear-gradient(90deg,color-mix(in srgb,var(--red)"));
  assert.ok(!block.includes("rgba(16,16,18"));
  assert.ok(!block.includes("rgba(240,68,82"));
});
