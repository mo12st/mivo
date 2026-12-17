// Library merge rules: what survives an import or a Drive sync. Moved out
// of main.js, so these call the merge with real list and store shapes.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const L = require("../src/library-sync.js");

const byId = (i) => i?.id;

test("a union merge keeps what is here and adds only what is new", () => {
  const m = L.mergeNew([{ id: "a" }, { id: "b" }], [{ id: "b" }, { id: "c" }], byId);
  assert.deepEqual(m.list.map(byId), ["a", "b", "c"]);
  assert.equal(m.added, 1);
  assert.equal(m.applied, true);
});

test("a duplicate inside the incoming side is added once", () => {
  const m = L.mergeNew([], [{ id: "a" }, { id: "a" }], byId);
  assert.deepEqual(m.list.map(byId), ["a"]);
  assert.equal(m.added, 1);
});

test("an entry with no key is skipped instead of added blind", () => {
  const m = L.mergeNew([{ id: "a" }], [{ id: "a" }, { title: "no id" }], byId);
  assert.equal(m.list.length, 1);
  assert.equal(m.added, 0);
});

test("a missing incoming list leaves the store alone", () => {
  const m = L.mergeNew([{ id: "a" }], undefined, byId);
  assert.deepEqual(m.list.map(byId), ["a"]);
  assert.equal(m.applied, false);
});

test("the current list is not mutated", () => {
  const cur = [{ id: "a" }];
  L.mergeNew(cur, [{ id: "b" }], byId);
  assert.equal(cur.length, 1);
});

test("newest wins: a newer progress point replaces the stored one", () => {
  const m = L.mergeNewest({ k: { pos: 10, at: 100 } }, { k: { pos: 50, at: 200 } });
  assert.equal(m.store.k.pos, 50);
  assert.equal(m.added, 1);
});

test("newest wins: an older progress point cannot undo progress", () => {
  const m = L.mergeNewest({ k: { pos: 50, at: 200 } }, { k: { pos: 10, at: 100 } });
  assert.equal(m.store.k.pos, 50);
  assert.equal(m.added, 0);
});

test("an entry without a timestamp counts as oldest", () => {
  const m = L.mergeNewest({ k: { pos: 50, at: 200 } }, { k: { pos: 10 } });
  assert.equal(m.store.k.pos, 50);
});

test("a key that is not stored yet is always added", () => {
  const m = L.mergeNewest({}, { k: { pos: 10 } });
  assert.equal(m.store.k.pos, 10);
  assert.equal(m.added, 1);
});

test("a missing incoming store leaves the current one alone", () => {
  const m = L.mergeNewest({ k: { pos: 10, at: 1 } }, null);
  assert.equal(m.store.k.pos, 10);
  assert.equal(m.added, 0);
});

test("an empty current store takes everything incoming", () => {
  const m = L.mergeNewest({}, { a: { at: 1 }, b: { at: 2 } });
  assert.deepEqual(Object.keys(m.store).sort(), ["a", "b"]);
  assert.equal(m.added, 2);
});
