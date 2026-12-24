// v1.5.5: season selector is one row, season number only.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const main = fs.readFileSync(path.join(__dirname, "..", "src/main.js"), "utf8");
const css = fs.readFileSync(path.join(__dirname, "..", "src/styles.css"), "utf8");

test("both season selectors share the number-only helper", () => {
  assert.match(main, /function seasonSelectorHtml\(item, seasons, selected\)/);
  // Details episodes section + watch-page episode rail.
  assert.match(main, /seasonSelectorHtml\(item, seasons, selSeason\)/);
  assert.match(main, /seasonSelectorHtml\(item, seasons, season\)/);
  // v1.6.3 follow-up: visible chip text is "Season N" (he asked
  // for the word beside the number); the wrapped "Season 1 · 25"
  // chip label stays gone from both places.
  // v1.6.8: ordinary chips still read "Season N"; a derived part
  // chip appends its own name and opens its own page instead.
  // Item 3 (local batch): chip leads Season N via seasonChipLabel,
  // derived name secondary in .chip-sub, series name suppressed.
  assert.match(main, /const chip = seasonChipLabel\(x, derived \? name : null, item\.title\);/);
  assert.match(main, /aria-pressed="\$\{x === selected\}">\$\{esc\(chip\.main\)\}/);
  assert.doesNotMatch(main,
    /data-a="season" data-k="\$\{x\}">\$\{t\("season"\)\(x\)\} ·/);
  // Full label survives for hover/screen readers.
  assert.match(main, /: `\$\{t\("season"\)\(x\)\} · \$\{t\("episodesCount"\)\(count\)\}`/);
  assert.match(main, /title="\$\{esc\(label\)\}" aria-label="\$\{esc\(label\)\}"/);
});

test("season row wraps, every season visible; selected stays highlighted", () => {
  assert.match(css, /\.ssel\{flex-wrap:wrap;overflow-x:visible/);
  assert.match(css, /\.ssel \.chip\{flex:0 0 auto;min-width:40px/);
  assert.match(css, /\.watch-side \.ssel \.chip\{min-width:36px/);
  assert.match(main, /function revealSeasonSelector\(\)/);
  assert.match(main, /requestAnimationFrame\(revealSeasonSelector\)/);
  // Clicking a number syncs aria-pressed and reveals it in-row.
  assert.match(main, /b\.setAttribute\("aria-pressed"/);
  // Episode count follows the season beside the player too.
  assert.match(main, /class="src-note ep-count"/);
  assert.match(main, /\$\$\("\.ep-count"\)\.forEach/);
});
