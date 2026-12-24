// v1.7.4: Netflix-style home/library + terminal playback error.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const ORCH = require("../src/orchestrator.js");
// Normalize CRLF (Windows CI checkout) — see v173.test.js.
const read = (p) => fs.readFileSync(path.join(__dirname, p), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("../src/main.js");
const css = read("../src/styles.css");

test("home: ranked top-rated row, poster rows, hero not repeated", () => {
  assert.ok(main.includes('add(t("topRatedRail"), byRating'));
  assert.ok(main.includes("ranked: true, cap: 10"));
  assert.ok(main.includes("const notHero = visibleAll.filter"));
  assert.ok(main.includes('class="rank-num"'));
  assert.ok(css.includes(".rank-num{"));
  // Continue -> personal -> My List -> ranked order is preserved.
  const cont = main.indexOf('add(t("contWatch"), hist');
  const mine = main.indexOf('add(t("myList"), myList()');
  const ranked = main.indexOf('add(t("topRatedRail"), byRating');
  assert.ok(cont > 0 && cont < mine && mine < ranked);
});

test("rows page from the edges and cards expand with real info", () => {
  assert.ok(main.includes('class="car-arrow prev"'));
  assert.ok(main.includes('class="car-arrow next"'));
  assert.ok(css.includes(".rail:hover .car-arrow"));
  assert.ok(css.includes(".mc:hover,.mc:focus-visible{transform:scale(1.07)"));
  // v1.8.60 superseded the in-poster info stack (bmatch/bgenres and
  // the rectangular Play/Add buttons): his reference hover is three
  // small round controls on the poster edge, title and meta below.
  assert.ok(main.includes('class="cbtns"'));
  assert.ok(main.includes('class="cap"'));
  // Full-bleed rows are scoped to home/library, not details.
  assert.ok(css.includes(".vin-home .rail,.vin-library .rail"));
  assert.ok(main.includes('class="vin vin-home"'));
  assert.ok(main.includes('class="vin vin-library"'));
});

test("library leads with resume + saved grid, counts, suggestions", () => {
  // Owner plate 2026-12-24: poster wall first, wide Continue rail,
  // one counts line; tabs and suggestions remain reachable.
  assert.ok(main.includes('Carousel(t("contWatch"), cont, { noExpand: true, wide: true })'));
  assert.ok(main.includes('Grid(wall, "library-wall")'));
  assert.ok(main.includes('class="lib-counts"'));
  assert.ok(main.includes("${counts[k] ? `<small>${counts[k]}</small>` : \"\"}"));
  assert.ok(main.includes('Carousel(t("libSuggestions"), sugg'));
});

test("last server failing runs the fresh hunt, not settings error", () => {
  assert.ok(main.includes("!playCtx.retriedFresh) {\n    playCandidate(opts.candIdx + 1);"));
  // Settings pointer only for the settings test stream.
  assert.ok(main.includes('item.id === "__test__"'));
  assert.ok(main.includes('data-a="pretry"'));
  assert.ok(main.includes("pretry: () => {"));
  // v1.8.75: the failure panel is the player's own quiet block, and the
  // settings test stream is the only one pointed at Settings.
  assert.ok(main.includes('data-a="psettings"'));
});

test("HEVC-hinted files rank below plain playable servers", () => {
  assert.ok(ORCH.formatPenalty("https://cdn.example/movie.x265.mp4") >= 180);
  assert.ok(ORCH.formatPenalty("https://cdn.example/movie.HEVC.10bit.mkv") >= 180);
  assert.equal(ORCH.formatPenalty("https://cdn.example/movie.mp4"), 0);
  assert.equal(ORCH.formatPenalty("https://cdn.example/live.m3u8"), 0);
  // A signed query token must not be read as a codec hint.
  assert.equal(ORCH.formatPenalty("https://cdn.example/movie.mp4?sig=x265abc"), 0);
});
