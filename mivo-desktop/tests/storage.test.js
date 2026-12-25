// Storage rule: a cache may be dropped to save space, user data may not.
// The functions are called with a fake localStorage, so this tests the
// behaviour that protects a watchlist instead of the text of main.js.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const S = require("../src/storage.js");

function fakeIo(initial = {}, opts = {}) {
  const data = new Map(Object.entries(initial));
  const logs = [];
  return {
    logs,
    log: (m) => logs.push(m),
    data,
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => {
      if (opts.failWrites) throw new Error("quota");
      data.set(k, v);
    },
    removeItem: (k) => { data.delete(k); },
    now: () => 0,
    onWriteFailed: (k) => logs.push("failed:" + k),
  };
}

test("the cache and user-data key lists do not overlap", () => {
  const overlap = S.USER_DATA_KEYS.filter((k) => S.isCacheKey(k));
  assert.deepEqual(overlap, []);
});

test("an oversized cache key is dropped and the fallback returned", () => {
  const io = fakeIo({ "mivo-home-cache": "x".repeat(600001) });
  const st = S.createStore(io);
  assert.deepEqual(st.store("mivo-home-cache", []), []);
  assert.equal(io.data.has("mivo-home-cache"), false);
  assert.ok(io.logs.some((l) => l.includes("oversized")));
});

test("an oversized user key is never deleted, however large it is", () => {
  const big = JSON.stringify([{ id: "tt1", title: "x".repeat(900000) }]);
  const io = fakeIo({ "mivo-list": big });
  const st = S.createStore(io);
  const out = st.store("mivo-list", []);
  assert.equal(out.length, 1);
  assert.equal(io.data.has("mivo-list"), true); // still there
});

test("a user key that someone added to the cap table is still protected", () => {
  // The guard is the key list, not the number: give a user key a cap and it
  // must still be read rather than dropped.
  const big = JSON.stringify([{ id: "tt1", title: "x".repeat(900000) }]);
  const io = fakeIo({ "mivo-history": big });
  const st = S.createStore(io);
  const out = st.store("mivo-history", []);
  assert.equal(out.length, 1);
  assert.equal(io.data.has("mivo-history"), true);
});

test("a missing key returns the fallback", () => {
  const st = S.createStore(fakeIo());
  assert.deepEqual(st.store("mivo-list", []), []);
  assert.deepEqual(st.store("mivo-progress", {}), {});
});

test("a value of the wrong shape is rejected instead of crashing a render", () => {
  const st = S.createStore(fakeIo({ "mivo-list": '{"not":"an array"}' }));
  assert.deepEqual(st.store("mivo-list", []), []);
  const st2 = S.createStore(fakeIo({ "mivo-progress": "[1,2,3]" }));
  assert.deepEqual(st2.store("mivo-progress", {}), {});
});

test("the parsed value is cached by the raw string, not by key alone", () => {
  const io = fakeIo({ "mivo-list": '[{"id":"tt1"}]' });
  const st = S.createStore(io);
  assert.equal(st.store("mivo-list", []).length, 1);
  io.data.set("mivo-list", '[{"id":"tt1"},{"id":"tt2"}]'); // written elsewhere
  assert.equal(st.store("mivo-list", []).length, 2);
});

test("a failed write reports instead of throwing, and names the key", () => {
  const io = fakeIo({}, { failWrites: true });
  const st = S.createStore(io);
  assert.equal(st.safeSet("mivo-list", []), false);
  assert.ok(io.logs.includes("failed:mivo-list"), JSON.stringify(io.logs));
});

test("a successful write returns true", () => {
  const io = fakeIo();
  const st = S.createStore(io);
  assert.equal(st.safeSet("mivo-list", [{ id: "tt1" }]), true);
  assert.equal(io.data.get("mivo-list"), '[{"id":"tt1"}]');
});

test("a pending write is visible to reads before it lands (SYS-A02)", () => {
  const io = fakeIo({ "mivo-list": JSON.stringify([{ id: "old" }]) }, { failWrites: true });
  const st = S.createStore(io);
  assert.equal(st.safeSet("mivo-list", [{ id: "new" }]), false);
  assert.deepEqual(st.store("mivo-list", []), [{ id: "new" }],
    "read must see the queued value, not the stale stored one");
});

test("safeSet reports unserializable values instead of throwing (SYS-A02)", () => {
  const st = S.createStore(fakeIo());
  const circular = {}; circular.self = circular;
  assert.equal(st.safeSet("mivo-list", circular), false);
});
