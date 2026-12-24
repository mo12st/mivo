// A test that reads main.js and asserts a string is there pins the wrong
// thing in place. The panel shipped a green suite while rendering no
// audio rows, because the source said `ORCH?.audioRows` and the test
// asserted that exact string, while audioRows lives in playback-rules and
// ORCH never exported it. The string was true and the panel was empty.
//
// This is the behavioural version: main.js names two module objects,
// ORCH (window.MivoOrchestrator) and RULES (window.MivoPlaybackRules).
// Every member it reaches through either one must actually exist on the
// object it names, and the two objects must not be interchangeable.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const main = fs.readFileSync(path.join(root, "src", "main.js"), "utf8")
  .replace(/\r\n/g, "\n");
const ORCH = require(path.join(root, "src", "orchestrator.js"));
const RULES = require(path.join(root, "src", "playback-rules.js"));

const members = (ident) => [...new Set(
  [...main.matchAll(new RegExp(ident + "\\??\\.([A-Za-z_][A-Za-z0-9_]*)", "g"))]
    .map((m) => m[1]))];

test("every member main.js reaches through ORCH exists on the orchestrator", () => {
  const missing = members("ORCH").filter((n) => !(n in ORCH));
  assert.deepEqual(missing, [],
    `main.js calls ORCH.${missing.join(", ORCH.")} but the orchestrator does not export it`);
});

test("every member main.js reaches through RULES exists on playback-rules", () => {
  const missing = members("RULES").filter((n) => !(n in RULES));
  assert.deepEqual(missing, [],
    `main.js calls RULES.${missing.join(", RULES.")} but playback-rules does not export it`);
});

test("the two module objects are not interchangeable for the panel's rows", () => {
  // The exact bug: audioRows belongs to the rules, not to the orchestrator.
  assert.equal(typeof RULES.audioRows, "function");
  assert.equal(ORCH.audioRows, undefined,
    "if this ever moves, move the call site with it");
  // And the call site names the object that owns it.
  const binding = main.match(/const rows = (\w+)\?\.audioRows \? \1\.audioRows\(\{/);
  assert.ok(binding, "the rows expression reads one named object, twice");
  assert.equal(binding[1], "RULES");
});
