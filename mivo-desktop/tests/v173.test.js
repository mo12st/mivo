// v1.7.3: Steins;Gate sources matched but yielded no stream —
// season/episode never reached provider_links, and anime search
// lands on series index / player-less watch pages.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
// Normalize CRLF: the Windows CI checkout converts text files, and
// a multiline includes() with \n must not depend on line endings
// (this exact assert killed every build from v1.7.3 to v1.7.5).
const read = (p) => fs.readFileSync(path.join(__dirname, p), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("../src/main.js");
const rust = read("../src-tauri/src/lib.rs");

test("season/episode ride every provider_links call", () => {
  const calls = main.match(/invoke\("provider_links(_ext)?",/g) || [];
  // v1.8.45: the dub pass has its own provider_links calls, so this is a
  // floor now, not an exact count - every call site still carries the
  // season and episode.
  assert.ok(calls.length >= 3, `only ${calls.length} call sites`);
  // v1.8.8: season rides as huntSeasonOf (derived parts name
  // their real season in the title while episodes renumber).
  const withEp = main.match(/season: huntTargetOf\(item, episode\)\.season,/g) || [];
  assert.ok(withEp.length >= 3);
  assert.ok(rust.includes("season: Option<i64>,\n    episode: Option<i64>,"));
});

test("series index pages follow the wanted episode anchor", () => {
  assert.ok(rust.includes("fn episode_anchor_targets"));
  assert.ok(rust.includes("episode_anchor_targets(&html, &url, season, ep, alt_episode)"));
  // Wrong explicit episode/season rejected; bare ids are not episodes.
  assert.ok(rust.includes("got == Some(episode) || got == alt_episode"));
  assert.ok(rust.includes("fn explicit_episode_number"));
});

test("HiAnime episode API and Zoko config extraction", () => {
  assert.ok(rust.includes("/api/theme/episode/list/{anime_id}"));
  assert.ok(rust.includes("/api/theme/episode/servers?episodeId={episode_id}"));
  assert.ok(rust.includes("data-hash"));
  assert.ok(rust.includes("fn zoko_streams"));
  assert.ok(rust.includes('b"otaku-embed-v1"'));
  assert.ok(rust.includes('body.contains("window.__P")'));
});
