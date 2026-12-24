// v1.8.107 — welcome replay button in Settings (branch build).
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8").replace(/\r\n/g, "\n");

test("the version is one number in package.json, tauri.conf.json and Cargo.toml", () => {
  // Pinning the literal here meant every version bump turned the prebuild
  // gate red and blocked the release (1.8.145 and 1.8.146 both died on
  // this). The invariant is that the three files agree, not that they say
  // any particular number.
  const fs = require("node:fs"), path = require("node:path");
  const at = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");
  const pkg = JSON.parse(at("package.json")).version;
  const conf = JSON.parse(at("src-tauri/tauri.conf.json")).version;
  const cargo = /\[package\][\s\S]*?\nversion = "([^"]+)"/.exec(at("src-tauri/Cargo.toml"))[1];
  assert.match(pkg, /^\d+\.\d+\.\d+$/);
  assert.equal(conf, pkg);
  assert.equal(cargo, pkg);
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
