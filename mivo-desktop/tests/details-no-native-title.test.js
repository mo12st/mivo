// The details page carries the title once, as the work's English wordmark.
// The Japanese title row ("Native title: ヤニねこ") used to sit in the
// facts grid underneath it, so an anime's own script appeared a second
// time on the same page. The field is still fetched and still available
// for matching; it is simply not printed here.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const main = fs.readFileSync(path.join(__dirname, "..", "src", "main.js"), "utf8");

test("the details facts grid does not print the native title", () => {
  assert.ok(!/t\("nativeTitle"\)/.test(main), "no native-title row on details");
});

test("the native title is still carried on the item for matching", () => {
  assert.match(main, /nativeTitle: m\.title\?\.native \|\| null/);
  assert.match(main, /\[item\.title, item\.romajiTitle, item\.nativeTitle\]/);
});
