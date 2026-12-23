// One SFlix film page produced all three states tonight, which is why
// alive-or-dead is not enough:
//
//   media  - SFlix -> embed.vidrift.net -> master.m3u8 -> a decoded 720p
//            frame 30 minutes into Dune Part Two.
//   empty  - the second embed on the same page, vidsrc.sh, is alive and
//            answers "MEDIA NOT FOUND": no media for this film at all.
//   wall   - the segment CDN answers a bare client with 403 and an HTML
//            body, while the same URL plays in a browser.
//
// The rule that follows: an empty source falls through to the next
// candidate at once and never counts against the host; a wall is our
// client, not the host; only proof of death (bad URL, excluded source,
// DNS/TLS/refused) lowers the host's standing. A timeout is `unknown`,
// because a slow network is not a verdict either.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const ORCH = require(path.join(root, "src", "orchestrator.js"));
const main = fs.readFileSync(path.join(root, "src", "main.js"), "utf8")
  .replace(/\r\n/g, "\n");
const rust = fs.readFileSync(path.join(root, "src-tauri", "src", "lib.rs"),
  "utf8").replace(/\r\n/g, "\n");

const stateOf = (info) => ORCH.filmSourceState(info);

test("a source that carries the film is media", () => {
  assert.equal(stateOf({ streams: 3 }), "media");
  assert.equal(ORCH.filmSourcePolicy("media").fallThrough, false);
  assert.equal(ORCH.filmSourcePolicy("media").penalizeHost, false);
});

test("an alive source with nothing in it is empty, and costs the host nothing", () => {
  // What extract_stream returns when load_extractor found nothing: the
  // page answered, there is just no stream on it.
  assert.equal(stateOf({ error: { message:
    "code=no-direct-stream reason=no-direct-stream No direct stream found on this server" } }),
    "empty");
  assert.equal(stateOf({ error: null, links: [] }), "empty");
  const p = ORCH.filmSourcePolicy("empty");
  assert.equal(p.fallThrough, true, "the lane moves on immediately");
  assert.equal(p.penalizeHost, false, "an empty source is not a dead host");
});

test("a 403 or a challenge is a wall, not a death", () => {
  assert.equal(stateOf({ error: { message: "HTTP 403" } }), "wall");
  assert.equal(stateOf({ error: { message: "HTTP 429" } }), "wall");
  assert.equal(stateOf({ error: { message: "Just a moment..." } }), "wall");
  const p = ORCH.filmSourcePolicy("wall");
  assert.equal(p.fallThrough, true);
  assert.equal(p.penalizeHost, false);
});

test("only proof of death costs the host, and a timeout is not proof", () => {
  assert.equal(stateOf({ error: { message:
    "code=bad-url reason=bad-url Stream page URL must start with http:// or https://" } }),
    "dead");
  assert.equal(stateOf({ error: { message: "dns error: failed to lookup address" } }), "dead");
  assert.equal(ORCH.filmSourcePolicy("dead").penalizeHost, true);
  // A timeout says nothing about the host.
  assert.equal(stateOf({ error: { message: "operation timed out" },
    elapsedMs: 9000, budgetMs: 9000 }), "unknown");
  assert.equal(ORCH.filmSourcePolicy("unknown").penalizeHost, false);
});

test("the lane logs the state and only penalises a proven death", () => {
  assert.match(main, /const noteFilmSource = \(label, url, info\) => \{/);
  assert.match(main, /film-source state=\$\{state\}/);
  assert.match(main, /if \(direct\.length \|\| src\.penalizeHost\)\s*\n\s*recordServer\(cand/);
  assert.match(main, /if \(direct\.length \|\| srcState\.penalizeHost\)/);
  // Every host-health write on the extract path is guarded by the
  // state's verdict, so an empty source cannot reach it.
  const guarded = main.match(/recordServer\(cand, direct\.length/g) || [];
  const ifs = main.match(/if \(direct\.length \|\| src\.penalizeHost\)/g) || [];
  assert.equal(guarded.length, ifs.length,
    "each extract recordServer call sits under the policy guard");
});

test("an empty player page is recognised in one fetch, not a budget", () => {
  assert.match(rust, /fn empty_source_page\(body: &str\) -> Option<&'static str>/);
  assert.match(rust, /"media not found"/);
  // Any stream hint disqualifies the page from being "empty".
  assert.match(rust, /l\.contains\("\.m3u8"\) \|\| l\.contains\("\.mp4"\)/);
  assert.match(rust, /#ext-x-/);
  // And it is asked before the extractors run.
  const bail = rust.indexOf('log_line("extract-empty"');
  const firstExtractor = rust.indexOf("fn resolve_embed");
  assert.ok(bail > firstExtractor, "the check sits inside resolve_embed");
});
