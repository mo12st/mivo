// Provider queries must not carry an orphan possessive (v1.8.64).
// "JoJo's Bizarre Adventure" reached every site as
// "jojo s bizarre adventure", which is a bad search string on all of
// them, Arabic ones included. The mark goes and the s stays attached,
// whatever the source uses for it.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const O = require("../src/orchestrator.js");

const MAIN = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8");

test("a straight apostrophe keeps the s attached", () => {
  assert.equal(O.collapsePossessives("JoJo's Bizarre Adventure"),
    "JoJos Bizarre Adventure");
});

test("a curly apostrophe and a modifier letter behave the same", () => {
  assert.equal(O.collapsePossessives("JoJo\u2019s Bizarre Adventure"),
    "JoJos Bizarre Adventure");
  assert.equal(O.collapsePossessives("JoJo\u02BCs Bizarre Adventure"),
    "JoJos Bizarre Adventure");
});

test("a bare trailing apostrophe just goes", () => {
  assert.equal(O.collapsePossessives("The Dogs' Home"), "The Dogs Home");
  assert.equal(O.collapsePossessives("The Dogs\u2019 Home"), "The Dogs Home");
});

test("an apostrophe inside a word is not a possessive separator", () => {
  assert.equal(O.collapsePossessives("O'Brien"), "OBrien");
  assert.equal(O.collapsePossessives("rock 'n' roll"), "rock n roll");
});

test("the hunt queries carry no orphan s", () => {
  const q = O.huntTitleQueries("JoJo's Bizarre Adventure",
    { season: 6, episode: 1, year: "2026" });
  assert.deepEqual(q, ["jojos bizarre adventure",
    "jojos bizarre adventure season 6", "jojos bizarre adventure 6 1"]);
  for (const one of q) assert.ok(!/ s /.test(one), one);
});

test("both query builders collapse the possessive before stripping punctuation", () => {
  assert.equal((MAIN.match(/ORCH\.collapsePossessives\(item\.title\)/g) || []).length, 2);
});
