const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8").replace(/\r\n/g, "\n");
const main = read("src/main.js"), css = read("src/styles.css");
const ORCH = require("../src/orchestrator.js");

test("version is 1.8.40 everywhere", () => {
  assert.equal(JSON.parse(read("package.json")).version, "1.8.40");
  assert.ok(read("src-tauri/Cargo.toml").includes('version = "1.8.40"'));
  assert.equal(JSON.parse(read("src-tauri/tauri.conf.json")).version, "1.8.40");
});

test("aspect-ratio 16/9 restored; only trailer-preview keeps 37.5%", () => {
  assert.equal((css.match(/aspect-ratio:16\/9/g) || []).length, 12);
  const left = css.split("\n").filter((l) => l.includes("height:37.5%"));
  assert.equal(left.length, 1);
  assert.ok(left[0].includes(".trailer-preview"));
  for (const sel of [".epth{", ".er .th{", ".watch-slot{", ".trv{"])
    assert.ok(css.split("\n").some((l) => l.includes(sel) && l.includes("aspect-ratio:16/9")), sel);
});

test("probe mime gate rejects before claim, spends no attempt", () => {
  const gate = main.indexOf("probe-reject provider=");
  const claim = main.indexOf("playCtx.session.claim(c");
  assert.ok(gate > 0 && claim > gate, "gate runs before session claim");
  assert.ok(main.includes("attempt-spent=0"));
  assert.ok(main.includes('gateCand.validationState !== "prepared"'));
  // definitive non-media verdicts are invalid, empty is not
  assert.equal(ORCH.probeVerdict({ category: "invalid-response" }, {}).state, "invalid");
  assert.equal(ORCH.probeVerdict({ category: "html-response" }, {}).state, "invalid");
  assert.equal(ORCH.probeVerdict(null, {}).state, "inconclusive");
});

test("backdrop priority: metahub background ahead of AniList banner, derived never constructs", () => {
  assert.ok(main.includes("background/small/${ttKnown}/img"));
  assert.ok(main.includes("background/medium/${ttKnown}/img"));
  assert.ok(main.includes("!i._seasonEntry && !i._derivedPage"));
  const prio = main.indexOf("background/small/${ttKnown}");
  const fields = main.indexOf("for (const f of fields)", prio);
  assert.ok(prio > 0 && fields > prio);
});

test("empty hero is a deliberate titled gradient; season soft hero from own poster only", () => {
  assert.ok(main.includes('class="art empty-hero"'));
  assert.ok(css.includes(".dback .empty-hero .art-ph b"));
  assert.equal(ORCH.seasonPageArt({ poster_url: "parent" }, { poster: "own" }, null).posterOwn, true);
  assert.equal(ORCH.seasonPageArt({ poster_url: "parent" }, {}, null).posterOwn, false);
  assert.ok(main.includes("own.posterOwn"));
});

test("sync consent gate: manual blocked until reconnect/account change, no time expiry", () => {
  const now = 1_000_000_000;
  const state = { consentNeeded: true, consentAt: now - 13_000,
    consentAccount: "google:abc", consentEmail: "a@b.c" };
  assert.equal(ORCH.syncConsentGate(state, ["google:abc"], true, now + 86400e3).allowed, false);
  assert.equal(ORCH.syncConsentGate(state, ["google:xyz", "x@y.z"], true, now).allowed, true);
  assert.equal(ORCH.syncConsentGate({}, ["google:abc"], true, now).allowed, true);
});
