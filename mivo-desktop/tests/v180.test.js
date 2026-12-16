// v1.8.0: Google sign-in saves his playlists. "مش قولتك تسجيل
// الدخول بجوجل يحفظ البلايست بتاعتك وكل الكلام دا" — until now
// sign-in was profile-only and lists lived on this PC. Now the
// whole library syncs to a hidden appDataFolder file in his Drive.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (p) => fs.readFileSync(path.join(__dirname, p), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("../src/main.js");
const rust = read("../src-tauri/src/lib.rs");
const O = require("../src/orchestrator.js");

test("sign-in asks for Drive app-data scope only", () => {
  assert.ok(rust.includes("https://www.googleapis.com/auth/drive.appdata"));
  assert.ok(!rust.includes("auth/drive.file"));
  assert.ok(rust.includes("appDataFolder"));
  assert.ok(rust.includes("google_drive_load") && rust.includes("google_drive_save"));
  // Tokens never cross to the frontend for sync either.
  assert.ok(!/access_token.*Serialize/.test(rust));
});

test("library payload carries playlists, history, progress, statuses", () => {
  for (const k of ["list:", "favs:", "watched:", "history:", "progress:",
      "bookmarks:", "favoriteEpisodes:", "animeLibrary:", "workStatus:"])
    assert.ok(main.includes(k), k);
  assert.ok(main.includes('invoke("google_drive_load"'));
  assert.ok(main.includes('invoke("google_drive_save"'));
  // Sync runs at sign-in and boot, plus a manual button.
  assert.ok(main.includes("googleSync(true)"));
  assert.ok(main.includes('data-a="google-sync"'));
});

test("hash detects change; status merge is newest-wins", () => {
  assert.equal(O.libraryHash("abc"), O.libraryHash("abc"));
  assert.notEqual(O.libraryHash("abc"), O.libraryHash("abd"));
  const local = { tt1: { item: { id: "tt1" }, status: "planning", at: 5 } };
  const remote = { tt1: { item: { id: "tt1" }, status: "completed", at: 9 },
    tt2: { item: { id: "tt2" }, status: "watching", at: 1 },
    bad: { status: "watching", at: 99 } };
  const m = O.mergeStatusStore(local, remote);
  assert.equal(m.store.tt1.status, "completed");
  assert.equal(m.store.tt2.status, "watching");
  assert.equal(m.store.bad, undefined);
  assert.equal(m.changed, 2);
  // Older remote never clobbers newer local.
  const m2 = O.mergeStatusStore(m.store, local);
  assert.equal(m2.store.tt1.status, "completed");
});

test("consent/API failures are named, not silent", () => {
  assert.ok(rust.includes("drive-consent-needed"));
  assert.ok(rust.includes("drive-api-disabled"));
  assert.ok(main.includes("syncNeedConsent") && main.includes("syncApiOff"));
});
