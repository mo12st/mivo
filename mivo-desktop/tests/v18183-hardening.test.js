// v1.8.183 hardening: the subtitle key lives in the OS credential store,
// a full disk is reported as a full disk and never loses the write, and the
// install resolves to what the repo tested against.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const S = require("../src/storage.js");
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");
const rust = read("src-tauri/src/lib.rs");

function fakeIo(initial = {}, opts = {}) {
  const data = new Map(Object.entries(initial));
  const logs = [];
  const failed = [];
  return {
    logs, failed, data,
    log: (m) => logs.push(m),
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => {
      if (opts.full) {
        const e = new Error("The quota has been exceeded.");
        e.name = "QuotaExceededError";
        e.code = 22;
        throw e;
      }
      data.set(k, v);
    },
    removeItem: (k) => { data.delete(k); },
    now: () => 0,
    onWriteFailed: (k, info) => { failed.push({ k, info }); },
  };
}

test("the subtitle key is stored in the credential store, not in settings", () => {
  assert.ok(rust.includes('const SUBTITLE_CRED_SERVICE: &str = "com.mivo.desktop.subtitles";'));
  assert.ok(rust.includes("fn subtitle_key_store(key: String)"));
  assert.ok(rust.includes("fn subtitle_key_load()"));
  assert.ok(rust.includes("fn subtitle_key_delete()"));
  assert.ok(rust.includes("subtitle_key_store, subtitle_key_load, subtitle_key_delete,"),
    "the commands are not registered");
  // every settings write strips the key
  assert.ok(main.includes("const settingsForDisk = () => {"));
  assert.ok(main.includes("const { wyzieKey, ...rest } = settings;"));
  const writes = main.match(/localStorage\.setItem\("mivo-settings", JSON\.stringify\([^)]*\)\)/g) || [];
  assert.ok(writes.length >= 2, "the settings writes moved");
  for (const w of writes)
    assert.ok(w.includes("settingsForDisk()"), `a settings write still carries the key: ${w}`);
  // the field still saves, through the credential store
  assert.ok(main.includes('invoke?.("subtitle_key_store", { key: settings.wyzieKey })'));
  // and an old plaintext key is moved once at boot
  assert.ok(main.includes("const migrateSubtitleKey = async () => {"));
  assert.ok(main.includes('bootStep("subtitle-key", migrateSubtitleKey);'));
});

test("a full disk is recognised as a full disk", () => {
  const quota = new Error("The quota has been exceeded.");
  quota.name = "QuotaExceededError";
  quota.code = 22;
  assert.equal(S.isStorageFull(quota), true);
  assert.equal(S.isStorageFull({ name: "NS_ERROR_DOM_QUOTA_REACHED", code: 1014 }), true);
  assert.equal(S.isStorageFull(new Error("disk is full")), true);
  assert.equal(S.isStorageFull(new Error("something else")), false);
  assert.equal(S.isStorageFull(null), false);
});

test("a write that cannot land is kept and lands when there is room", () => {
  const io = fakeIo({ "mivo-list": JSON.stringify([{ id: "a" }]) }, { full: true });
  const store = S.createStore(io);
  assert.equal(store.safeSet("mivo-watched", [{ id: "b" }]), false);
  assert.equal(store.pendingWrites(), 1, "the write was not kept");
  assert.equal(io.failed.length, 1);
  assert.equal(io.failed[0].info.reason, "disk-full");
  // room appears: the queued write lands on its own
  io.setItem = (k, v) => { io.data.set(k, v); };
  assert.equal(store.flushPending(), 1);
  assert.equal(store.pendingWrites(), 0);
  assert.deepEqual(JSON.parse(io.data.get("mivo-watched")), [{ id: "b" }]);
});

test("a generic failure is not reported as a full disk", () => {
  const io = fakeIo({}, {});
  io.setItem = () => { throw new Error("indexeddb went away"); };
  const store = S.createStore(io);
  assert.equal(store.safeSet("mivo-favs", [{ id: "x" }]), false);
  assert.equal(io.failed[0].info.reason, "write-failed");
});

test("the install resolves to the tested tree", () => {
  const lock = JSON.parse(read("package-lock.json"));
  assert.equal(lock.lockfileVersion, 3);
  const pkg = JSON.parse(read("package.json"));
  assert.deepEqual(Object.keys(lock.packages[""].devDependencies || {}),
    Object.keys(pkg.devDependencies || {}));
});
