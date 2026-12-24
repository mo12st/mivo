const { test } = require("node:test");
const assert = require("node:assert/strict");
const R = require("../src/storage-registry.js");
const S = require("../src/storage.js");

test("registry covers the pinned 72-key inventory with owners", () => {
  // 69 at the first pin, plus the three list keys a scan of src found
  // undeclared: mivo-mylist, mivo-ratings, mivo-watching. The count is
  // pinned so adding a key is a decision someone makes, not a number
  // that drifts.
  assert.equal(R.REGISTRY.length, 72);
  assert.deepEqual(R.validateRegistry(), { ok: true, errors: [], count: 72 });
  assert.ok(R.REGISTRY.every((entry) => entry.owner && entry.kind && entry.sync && entry.retention));
});

test("existing storage declarations are all registered consistently", () => {
  const declared = [...Object.keys(S.CACHE_CAPS), ...S.USER_DATA_KEYS];
  const audit = R.auditKeys(declared);
  assert.equal(audit.ok, true);
  assert.deepEqual(audit.unregistered, []);
  for (const key of S.USER_DATA_KEYS) {
    assert.equal(R.classifyKey(key).deletableByCacheCleanup, false, key);
  }
});

test("unknown keys are reported and preserved, never cleaned as cache", () => {
  const audit = R.auditKeys(["mivo-list", "mivo-brand-new-key"]);
  assert.equal(audit.ok, false);
  assert.deepEqual(audit.unregistered, ["mivo-brand-new-key"]);
  const plan = R.planCacheCleanup(["mivo-list", "mivo-home-cache", "mivo-brand-new-key"]);
  assert.deepEqual(plan.deleteKeys, ["mivo-home-cache"]);
  assert.deepEqual(plan.unknownKeys, ["mivo-brand-new-key"]);
  assert.ok(plan.preserveKeys.includes("mivo-list"));
  assert.ok(plan.preserveKeys.includes("mivo-brand-new-key"));
});

test("cache cleanup can never include user data or settings", () => {
  const plan = R.planCacheCleanup(R.REGISTRY.map((entry) => entry.key));
  for (const key of plan.deleteKeys) {
    assert.ok(["cache", "diagnostic"].includes(R.classifyKey(key).kind), key);
  }
  assert.ok(plan.preserveKeys.includes("mivo-history"));
  assert.ok(plan.preserveKeys.includes("mivo-settings"));
  assert.ok(plan.preserveKeys.includes("mivo-google"));
});

test("migration is read-only alias first and never deletes the original now", () => {
  const plan = R.migrationPlan("mivo.candidateCache.v6", "mivo.candidateCache.v7");
  assert.equal(plan.ok, true);
  assert.equal(plan.deleteOriginalNow, false);
  assert.ok(plan.steps.includes("keep-alias-for-rollback"));
  assert.equal(R.migrationPlan("mivo-history", "mivo-home-cache").ok, false);
  assert.equal(R.migrationPlan("mivo-unknown", "mivo-list").reason, "unregistered-key");
});

test("validator catches duplicates and protected deletable keys", () => {
  const bad = R.validateRegistry([
    { key: "mivo-list", owner: "library", kind: "user-data", sync: "library-sync", retention: "x", deletableByCacheCleanup: true },
    { key: "mivo-list", owner: "", kind: "cache", sync: "never-sync", retention: "x", deletableByCacheCleanup: true },
  ]);
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.includes("duplicate:mivo-list"));
  assert.ok(bad.errors.includes("protected-key-deletable:mivo-list"));
  assert.ok(bad.errors.includes("missing-owner:mivo-list"));
});
