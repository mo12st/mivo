// The rule that decides which ttff record the Windows play gate may
// believe. Named for the defect it exists to stop: the probe read the
// oldest record in the ring and passed on `total > 0`, so a stale
// session could satisfy a new playback test.
//
// The module under test is ESM; this file is CJS so the default suite
// (`node --test "tests/*.test.js"`) picks it up. Dynamic import bridges
// the two.

const test = require("node:test");
const assert = require("node:assert/strict");

const load = () => import("../scripts/ttff-ring.mjs");

// A ring as main.js writes it: index 0 newest, unshifted, capped at 40.
const ringOf = (records) => records.slice();

test("picks the newest record, not the oldest still kept", async () => {
  const { pickSessionTtff } = await load();
  const ring = ringOf([
    { total: 1200, at: 2000, work: "a" },
    { total: 999, at: 1000, work: "b" },
    { total: 888, at: 500, work: "c" },
  ]);
  const picked = pickSessionTtff(ring, { sinceMs: 1500, expect: { work: "a" } });
  assert.equal(picked.ok, true);
  assert.equal(picked.record.total, 1200);
  assert.equal(picked.identity, "verified");
});

test("the old selection would have passed this same ring on a stale record", async () => {
  const { pickSessionTtff } = await load();
  const ring = ringOf([
    { total: 888, at: 500, work: "c" },
    { total: 999, at: 1000, work: "b" },
    { total: 1200, at: 2000, work: "a" },
  ]);
  // r[r.length - 1] is what the probe used to read, and it passes the
  // old `total > 0` check.
  const legacy = ring[ring.length - 1];
  assert.ok(legacy.total > 0);
  // The session started after every record in this ring.
  const picked = pickSessionTtff(ring, { sinceMs: 5000, expect: { work: "c" } });
  assert.equal(picked.ok, false);
  assert.match(picked.reason, /stale/);
});

test("rejects a ring whose newest record is older than this session", async () => {
  const { pickSessionTtff } = await load();
  const picked = pickSessionTtff([{ total: 1500, at: 1000 }], { sinceMs: 60000 });
  assert.equal(picked.ok, false);
  assert.match(picked.reason, /stale/);
});

test("accepts a record written after the session started", async () => {
  const { pickSessionTtff } = await load();
  const picked = pickSessionTtff(
    [{ total: 1500, at: 60001, providerHost: "media.example" }],
    { sinceMs: 60000, expect: { providerHost: "media.example" } }
  );
  assert.equal(picked.ok, true);
  assert.equal(picked.identity, "verified");
});

test("rejects an empty ring and a missing ring", async () => {
  const { pickSessionTtff } = await load();
  assert.equal(pickSessionTtff([], { sinceMs: 1 }).ok, false);
  assert.equal(pickSessionTtff(undefined, { sinceMs: 1 }).ok, false);
  assert.match(pickSessionTtff(undefined, {}).reason, /not an array/);
});

test("rejects a record with no total, a zero total, or no timestamp", async () => {
  const { pickSessionTtff } = await load();
  assert.equal(pickSessionTtff([{ at: 10 }], { sinceMs: 1 }).ok, false);
  assert.equal(pickSessionTtff([{ total: 0, at: 10 }], { sinceMs: 1 }).ok, false);
  assert.equal(pickSessionTtff([{ total: 100 }], { sinceMs: 1 }).ok, false);
  assert.match(pickSessionTtff([{ total: 100 }], {}).reason, /timestamp/);
});

test("a mismatched identity fails the gate", async () => {
  const { pickSessionTtff } = await load();
  const picked = pickSessionTtff(
    [{ total: 900, at: 5000, work: "the-wrong-title" }],
    { sinceMs: 1000, expect: { work: "the-title-the-gate-opened" } }
  );
  assert.equal(picked.ok, false);
  assert.equal(picked.identity, "mismatch");
  assert.match(picked.reason, /work/);
});

test("a record with no identity field is rejected as absent", async () => {
  const { pickSessionTtff } = await load();
  const picked = pickSessionTtff(
    [{ total: 900, at: 5000 }],
    { sinceMs: 1000, expect: { work: "w", providerHost: "127.0.0.1:8731" } }
  );
  assert.equal(picked.ok, false);
  assert.equal(picked.identity, "absent");
  assert.match(picked.reason, /carries no/);
});

test("a matching provider host verifies identity on today's records", async () => {
  const { pickSessionTtff } = await load();
  const picked = pickSessionTtff(
    [{ total: 900, at: 5000, providerHost: "127.0.0.1:8731" }],
    { sinceMs: 1000, expect: { providerHost: "127.0.0.1:8731" } }
  );
  assert.equal(picked.ok, true);
  assert.equal(picked.identity, "verified");
});

test("normalizes provider host ports before comparing", async () => {
  const { pickSessionTtff } = await load();
  const picked = pickSessionTtff(
    [{ total: 900, at: 5000, providerHost: "127.0.0.1" }],
    { sinceMs: 1000, expect: { providerHost: "127.0.0.1:8731" } }
  );
  assert.equal(picked.ok, true);
  assert.equal(picked.identity, "verified");
});

test("a different provider host fails the gate", async () => {
  const { pickSessionTtff } = await load();
  const picked = pickSessionTtff(
    [{ total: 900, at: 5000, providerHost: "cdn.example" }],
    { sinceMs: 1000, expect: { providerHost: "127.0.0.1:8731" } }
  );
  assert.equal(picked.ok, false);
  assert.equal(picked.identity, "mismatch");
});

test("no expected identity does not pass as verified", async () => {
  const { pickSessionTtff } = await load();
  const picked = pickSessionTtff([{ total: 900, at: 5000 }], { sinceMs: 1000 });
  assert.equal(picked.ok, false);
  assert.equal(picked.identity, "absent");
});
