// v1.8.107 — welcome replay button in Settings (branch build).
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8").replace(/\r\n/g, "\n");

test("version is 1.8.136 everywhere", () => {
  assert.strictEqual(JSON.parse(read("package.json")).version, "1.8.136");
  assert.ok(read("src-tauri/Cargo.toml").includes('version = "1.8.136"'));
  assert.strictEqual(
    JSON.parse(read("src-tauri/tauri.conf.json")).version, "1.8.136");
});

test("settings replay button shows welcome without touching data", () => {
  const main = read("src/main.js");
  assert.ok(main.includes('sBtn("welcome-replay", t("welcomeReplayBtn"))'));
  assert.ok(main.includes('"welcome-replay": () => showWelcome()'));
  const i18n = read("src/i18n.js");
  assert.ok(i18n.includes('welcomeReplayBtn:"Replay welcome"'));
  assert.ok(i18n.includes('welcomeReplayBtn:"عيد الترحيب"'));
  // showWelcome itself writes no storage; only the existing
  // language/guest choices save settings, as before.
  const body = main.slice(main.indexOf("function showWelcome()"),
    main.indexOf("// ---------- boot ----------"));
  assert.ok(!body.includes("localStorage"));
  assert.ok(!body.includes("saveSettings"));
  // Automatic welcome contract unchanged: fresh installs only.
  assert.ok(main.includes("shouldShowWelcome"));
});
