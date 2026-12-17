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

// A full disk is the failure the user actually hits: the app writes a
// watchlist entry, localStorage says no, and before v1.8.46 the write was
// silently dropped. These use a fake store with a hard byte limit.
function limitedIo(initial = {}, limit = 1000) {
  const data = new Map(Object.entries(initial));
  const logs = [];
  const used = () => [...data.entries()]
    .reduce((n, [k, v]) => n + k.length + v.length, 0);
  return {
    logs, data, used,
    log: (m) => logs.push(m),
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => {
      const prev = data.has(k) ? k.length + data.get(k).length : 0;
      if (used() - prev + k.length + v.length > limit) throw new Error("QuotaExceededError");
      data.set(k, v);
    },
    removeItem: (k) => { data.delete(k); },
    now: () => 0,
    onWriteFailed: (k) => logs.push("failed:" + k),
  };
}

test("a full disk drops cache to make room instead of losing the write", () => {
  const io = limitedIo({
    "mivo-home-cache": "x".repeat(500),
    "mivo-anime-rows": "y".repeat(300),
  }, 900);
  const st = S.createStore(io);
  const list = [{ id: "tt1", title: "z".repeat(600) }];
  assert.equal(st.safeSet("mivo-list", list), true);
  assert.equal(JSON.parse(io.data.get("mivo-list")).length, 1);
  assert.equal(io.data.has("mivo-home-cache"), false); // largest cache went
  assert.ok(io.logs.some((l) => l.includes("recovered")), JSON.stringify(io.logs));
});

test("cache is freed largest first, and only as much as needed", () => {
  const io = limitedIo({
    "mivo-home-cache": "x".repeat(300),
    "mivo-anime-rows": "y".repeat(200),
  }, 700);
  const st = S.createStore(io);
  assert.equal(st.safeSet("mivo-list", [{ id: "tt1", title: "z".repeat(400) }]), true);
  assert.equal(io.data.has("mivo-home-cache"), false);
  assert.equal(io.data.has("mivo-anime-rows"), true);
});

test("user data is never evicted to make room for another user-data write", () => {
  const io = limitedIo({
    "mivo-list": JSON.stringify([{ id: "tt1", title: "keep me" }]),
  }, 1000);
  const st = S.createStore(io);
  assert.equal(st.safeSet("mivo-history", [{ id: "tt2", title: "z".repeat(2000) }]), false);
  assert.equal(io.data.has("mivo-list"), true);
  assert.ok(io.logs.includes("failed:mivo-history"));
});

test("with no cache to drop the failure is still reported, not thrown", () => {
  const io = limitedIo({}, 100);
  const st = S.createStore(io);
  assert.equal(st.safeSet("mivo-list", [{ id: "tt1", title: "z".repeat(500) }]), false);
  assert.ok(io.logs.includes("failed:mivo-list"));
});
