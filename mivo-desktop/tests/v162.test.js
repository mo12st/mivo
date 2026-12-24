// v1.6.2: Egyptian content search («عسل اسود» -> 31 Black-* titles).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const orch = require("../src/orchestrator.js");
const main = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8");

test("عسل اسود translates fully, catalogue order first", () => {
  const v = orch.arabicQueryVariants("عسل اسود");
  assert.equal(v[0], "black honey");
  assert.equal(orch.arabicTitleMatches("عسل اسود", "عسل أسود"), true);
});

test("one translated word of a multi-word title is not a query", () => {
  // The exact failure: unknown word + اسود must not search "black".
  assert.deepEqual(orch.arabicQueryVariants("زززز اسود"), []);
  // A single-word query still searches.
  assert.ok(orch.arabicQueryVariants("اسود").includes("black"));
});

test("verified Egyptian titles are in the local catalogue", () => {
  assert.match(main, /tt2210441","Bittersweet","عسل أسود"/);
  assert.match(main, /tt0107227","The Terrorism and the Kebab","الإرهاب والكباب"/);
  assert.match(main, /tt0382010","Ellembi","اللمبي"/);
  assert.match(main, /tt0328349","Sleepless Nights","سهر الليالي"/);
});

test("translated Arabic query requires every word in the title", () => {
  assert.match(main, /matched < qtokens\.length\) continue/);
});
