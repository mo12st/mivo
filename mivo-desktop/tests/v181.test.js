// v1.8.1 engineering overhaul: lifecycle-aware withTimeout and
// Google sync deletion tombstones. Confirmed defects: the old
// inline Promise.race leaked its timer and turned late rejections
// into unhandledrejection log noise; union-only sync resurrected
// deleted playlist items from Drive.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (p) => fs.readFileSync(path.join(__dirname, p), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("../src/main.js");
const O = require("../src/orchestrator.js");

test("withTimeout resolves fast value and clears up", async () => {
  assert.equal(await O.withTimeout(Promise.resolve(7), 1000), 7);
  assert.equal(await O.withTimeout(new Promise(() => {}), 10, "fb"), "fb");
  assert.equal(await O.withTimeout(Promise.reject(new Error("x")), 1000), null);
});

test("late rejection after timeout is handled, not unhandled", async () => {
  let unhandled = null;
  const onU = (e) => { unhandled = e; };
  process.on("unhandledRejection", onU);
  try {
    const late = new Promise((_, rej) =>
      setTimeout(() => rej(new Error("late")), 30));
    assert.equal(await O.withTimeout(late, 5, "fb"), "fb");
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(unhandled, null);
  } finally { process.off("unhandledRejection", onU); }
  // main.js delegates instead of the leaking inline race.
  assert.ok(main.includes("ORCH.withTimeout(p, ms, null)"));
  assert.ok(!main.includes("Promise.race([p, new Promise"));
});

test("tombstone merge: newest wins, expired pruned, junk ignored", () => {
  const now = 1_000_000_000_000;
  const m = O.mergeTombstones(
    { "list:tt1": now - 100, bad: "x" },
    { "list:tt1": now - 50, "list:old": now - 181 * 24 * 3600 * 1000 },
    now);
  assert.equal(m["list:tt1"], now - 50);
  assert.equal(m["list:old"], undefined);
  assert.equal(m.bad, undefined);
});

test("diff: deletion tombstones, re-add clears", () => {
  const now = 1_000_000_000_000;
  let t = O.diffTombstones(["list:tt1", "list:tt2"], ["list:tt1"], {}, now);
  assert.equal(t["list:tt2"], now);
  t = O.diffTombstones(["list:tt1"], ["list:tt1", "list:tt2"], t, now + 1);
  assert.equal(t["list:tt2"], undefined);
});

test("filterTombstoned drops only tombstoned field identities", () => {
  const items = [{ id: "tt1" }, { id: "tt2" }];
  const out = O.filterTombstoned(items, "list",
    { "list:tt2": 5, "favs:tt1": 5 }, (i) => i.id);
  assert.deepEqual(out, [{ id: "tt1" }]);
});

test("sync wires tombstones before pull, snapshot after push", () => {
  assert.ok(main.includes("tombstones: tombstoneStore()"));
  assert.ok(main.includes("ORCH.diffTombstones(st0.ids, syncSnapshotIds()"));
  assert.ok(main.includes("ids: syncSnapshotIds()"));
  // Account switch must not tombstone another account's library.
  assert.ok(main.includes("st0.account !== acct"));
});
