// Every storage key the renderer uses must be named in the registry.
//
// Named for the hole it closes: src/storage-registry.js declares the
// inventory, but nothing checked that the inventory was complete, so a
// key could be written by main.js and never appear in the table that
// decides whether it may be dropped to save space. The registry's own
// test proves the table is well formed; this one proves it is the whole
// table.
//
// The scan reads source text, which is the weak kind of test this repo
// has too much of - but here the subject IS the source text: the claim
// being made is "no storage literal exists that the registry does not
// name", and only a scan can make that claim. What the scan finds is
// then checked against the registry's own data, not against a copy.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const R = require("../src/storage-registry.js");

const SRC = path.join(__dirname, "..", "src");

// Literals that begin with "mivo-" and are not storage keys. Each one is
// a named reason, not a wildcard, and the test below proves the reason
// still holds by failing if one of them starts being stored.
const NOT_STORAGE = {
  "mivo-card": "postMessage widget id (main.js, channel widget)",
  "mivo-trailer": "postMessage listening id for the trailer frame",
  "mivo-quality": "postMessage name handled by nativeOnBarMessage",
  "mivo-next": "postMessage name handled by nativeOnBarMessage",
  "mivo-subfile": "postMessage name handled by nativeOnBarMessage",
  "mivo-library.json": "export filename, not a key",
  "mivo-settings.json": "export filename, not a key",
  "mivo-theme-": "export filename prefix, not a key",
  "mivo-": "the string inside the registry's own comment",
};

function sourceFiles() {
  return fs.readdirSync(SRC)
    .filter((f) => f.endsWith(".js"))
    .map((f) => ({ name: f, text: fs.readFileSync(path.join(SRC, f), "utf8") }));
}

function storageLiterals() {
  const found = new Map();
  for (const { name, text } of sourceFiles()) {
    for (const m of text.matchAll(/["'`](mivo[-.][A-Za-z0-9_.$\-{}]*)["'`]/g)) {
      const key = m[1];
      if (!found.has(key)) found.set(key, new Set());
      found.get(key).add(name);
    }
  }
  return found;
}

test("every storage literal in src is named by the registry", () => {
  const unknown = [];
  for (const [key, files] of storageLiterals()) {
    if (NOT_STORAGE[key]) continue;
    if (R.classifyKey(key)) continue;
    unknown.push(`${key} (${[...files].join(", ")})`);
  }
  assert.deepEqual(unknown, [],
    "these keys are used in src but absent from src/storage-registry.js: "
    + unknown.join("; "));
});

test("the exclusions are still not storage keys", () => {
  // If someone starts storing one of these, the exclusion above would
  // silently hide it. This is the guard that keeps the list honest.
  const stored = [];
  for (const { name, text } of sourceFiles()) {
    for (const key of Object.keys(NOT_STORAGE)) {
      const patterns = [
        new RegExp(`store\\(\\s*["'\`]${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["'\`]`),
        new RegExp(`localStorage\\.(getItem|setItem|removeItem)\\(\\s*["'\`]${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["'\`]`),
      ];
      if (patterns.some((p) => p.test(text))) stored.push(`${key} in ${name}`);
    }
  }
  assert.deepEqual(stored, [],
    "these are excluded as non-keys but are now used as storage: " + stored.join("; "));
});

test("the registry names the three list keys the first pin missed", () => {
  for (const key of ["mivo-mylist", "mivo-ratings", "mivo-watching"]) {
    const entry = R.classifyKey(key);
    assert.ok(entry, `${key} is missing from the registry`);
    assert.equal(entry.kind, "user-data", `${key} must never be droppable`);
    assert.equal(entry.deletableByCacheCleanup, false);
  }
});

test("no user-data key can be dropped by a cache cleanup", () => {
  const cleanup = R.planCacheCleanup(R.REGISTRY.map((e) => e.key));
  const dropped = new Set(cleanup.deleteKeys);
  for (const entry of R.REGISTRY) {
    if (entry.kind !== "user-data" && entry.kind !== "settings") continue;
    assert.equal(dropped.has(entry.key), false,
      `${entry.key} is ${entry.kind} but a cleanup would delete it`);
  }
});

test("every registry row is complete enough to act on", () => {
  const v = R.validateRegistry();
  assert.equal(v.ok, true, v.errors.join(", "));
  assert.equal(v.count, R.REGISTRY.length);
});
