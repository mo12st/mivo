const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8").replace(/\r\n/g, "\n");
const main = read("src/main.js"), css = read("src/styles.css");
const ORCH = require("../src/orchestrator.js");

test("the version is one number in package.json, tauri.conf.json and Cargo.toml", () => {
  // Pinning the literal here meant every version bump turned the prebuild
  // gate red and blocked the release (1.8.145 and 1.8.146 both died on
  // this). The invariant is that the three files agree, not that they say
  // any particular number.
  const fs = require("node:fs"), path = require("node:path");
  const at = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");
  const pkg = JSON.parse(at("package.json")).version;
  const conf = JSON.parse(at("src-tauri/tauri.conf.json")).version;
  const cargo = /\[package\][\s\S]*?\nversion = "([^"]+)"/.exec(at("src-tauri/Cargo.toml"))[1];
  assert.match(pkg, /^\d+\.\d+\.\d+$/);
  assert.equal(conf, pkg);
  assert.equal(cargo, pkg);
});

test("aspect-ratio 16/9 restored; nothing keeps a 37.5% band", () => {
  // 14 since the F direction. The two new 16:9 surfaces are named here
  // rather than left to the count, because a number nobody can read is how
  // this guard went red with nothing to say: the wide card and the episode
  // still are the only additions, and the twelve that predate the
  // direction are the ones this test was written to protect.
  for (const sel of [".mc.wide .poster.wide-p{", ".epc-th{"])
    assert.ok(css.split("\n").some((l) => l.includes(sel) && l.includes("aspect-ratio:16/9")), sel);
  assert.equal((css.match(/aspect-ratio:16\/9/g) || []).length, 14,
    "a third 16:9 surface arrived without being named here");
  // v1.8.60: the trailer no longer sits in a 16:9 band across the
  // poster - it is cover-cropped into the card's own media box, so no
  // rule may keep that 37.5% strip.
  const left = css.split("\n").filter((l) => l.includes("height:37.5%"));
  assert.equal(left.length, 0, `a 37.5% band is back: ${left.join(" | ")}`);
  for (const sel of [".epth{", ".er .th{", ".watch-slot{", ".trv{"])
    assert.ok(css.split("\n").some((l) => l.includes(sel) && l.includes("aspect-ratio:16/9")), sel);
});

test("validation runs behind the claim and spends no attempt", () => {
  const open = main.indexOf("Promise.resolve(openPlayer(playCtx.item");
  const validator = main.indexOf("void validateBehindPlay(playCtx);");
  assert.ok(open > 0 && validator > open, "validator runs behind the live attempt");
  assert.ok(!main.includes("attempt-spent=0"));
  assert.ok(main.includes("async function validateBehindPlay(ctx)"));
  // definitive non-media verdicts are invalid, empty is not
  assert.equal(ORCH.probeVerdict({ category: "invalid-response" }, {}).state, "invalid");
  assert.equal(ORCH.probeVerdict({ category: "html-response" }, {}).state, "invalid");
  assert.equal(ORCH.probeVerdict(null, {}).state, "inconclusive");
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
