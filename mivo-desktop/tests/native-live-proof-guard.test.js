const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const ps1 = fs.readFileSync(path.join(root, "scripts", "native-live-proof.ps1"), "utf8").replace(/\r\n/g, "\n");

// Run 51688654977: Invoke-WebRequest -UseBasicParsing returned the HLS body
// as byte[], the guard regex matched "System.Byte[]" and measured a 144 s
// fixture as 0 s, then threw before the click pass could produce evidence.
test("the fixture guard decodes the playlist to text before measuring it", () => {
  assert.match(ps1, /-is \[byte\[\]\]/, "byte[] bodies must be recognised");
  assert.match(ps1, /\[System\.Text\.Encoding\]::UTF8\.GetString\(/, "byte[] must be decoded as UTF-8");
  assert.match(ps1, /-is \[string\]/, "a string body is used as-is");
  assert.match(ps1, /not text/, "any other reader result is a named failure, not a 0 s fixture");
  assert.match(ps1, /StartsWith\("#EXTM3U"\)/, "the decoded body must be asserted to be a playlist");
  // The old shape: regex straight over the raw .Content.
  assert.doesNotMatch(ps1, /\[regex\]::Matches\(\$fixturePlaylist/, "durations are counted from decoded text only");
});

test("an unreadable fixture measurement fails by name and does not hide the click pass", () => {
  assert.match(ps1, /\$failed \+= "geometry: fixture duration could not be measured/);
  const guard = ps1.slice(ps1.indexOf("fixture duration could not be measured"));
  assert.doesNotMatch(guard.slice(0, 400), /\bthrow\b/, "the unreadable path records and continues");
});

test("a fixture measured shorter than the click budget is still refused", () => {
  assert.match(ps1, /if \(\$fixtureSeconds -lt \$clickBudgetSeconds\) \{\s*throw "geometry: fixture lasts/);
});
