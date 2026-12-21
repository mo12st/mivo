// v1.8.2: in-app update ("خلي التحديث يبقي من جوا الاب"). The
// updater existed but was easy to miss: one silent launch check,
// no recheck while CI was still building the verified artifact,
// no visible badge, a second Install confirm, then the NSIS
// wizard outside the app. Now pending updates show on the avatar
// and in the profile menu, still-building artifacts recheck every
// 3 minutes (long-open app: every 6 hours), and one click
// downloads, installs silently (/S, per-user NSIS) and relaunches.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");
const css = read("src/styles.css");
const lib = read("src-tauri/src/lib.rs");

test("pending update is visible on avatar and profile menu", () => {
  assert.match(main, /function updatePending\(\)/);
  assert.match(main, /class="prof-upd" hidden/);
  assert.match(main, /prof-upd-item" data-a="update-now"/);
  assert.match(main, /syncUpdateBadge\(\)/);
  assert.match(css, /\.prof-top>\.prof-upd\{/);
  // Skipped version stays hidden everywhere, badge included.
  assert.match(main, /mivo-update-skip"\) !== info\.latest_version/);
});

test("still-building artifact rechecks instead of going silent", () => {
  assert.match(main, /info\.update_available && !info\.download_url && updateRechecks < 20/);
  assert.match(main, /scheduleUpdateRecheck\(3 \* 60 \* 1000\)/);
  assert.match(main, /scheduleUpdateRecheck\(6 \* 60 \* 60 \* 1000\)/);
  // Auto-check setting still gates every scheduled recheck.
  assert.match(main, /settings\.autoCheckUpdates === false/);
});

test("one click downloads and installs, no second confirm", () => {
  assert.match(main, /updateInstalling/);
  assert.match(main, /await invoke\("install_update", \{ path: updateInstallerPath \}\)/);
  assert.doesNotMatch(main, /data-a="update-install">\$\{esc\(t\("installNow"\)\)\}/);
});

test("Rust installs silently and relaunches, wizard only as fallback", () => {
  assert.match(lib, /MIVO_UPDATE_SETUP/);
  assert.match(lib, /-ArgumentList '\/S' -Wait/);
  assert.match(lib, /Start-Process -FilePath \$env:MIVO_UPDATE_EXE/);
  assert.match(lib, /if !helper_started/);
  // Verification still runs before anything is launched.
  const at = lib.indexOf("fn install_update");
  assert.ok(lib.indexOf("verify_installer(&p)?;", at)
    < lib.indexOf("MIVO_UPDATE_SETUP", at));
});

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
