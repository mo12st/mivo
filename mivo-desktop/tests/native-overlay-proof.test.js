const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const read = (name) => fs.readFileSync(path.join(root, name), "utf8");
const lib = read("src-tauri/src/lib.rs");
const workflow = read("../.github/workflows/mivo-desktop-windows.yml");

test("native HWND overlay proof is devtools-only and captured by the Windows runner", () => {
  assert.match(lib, /#\[cfg\(all\(target_os = "windows", feature = "devtools-port"\)\)\]\s*mod overlay_proof;/);
  assert.match(lib, /#\[cfg\(all\(target_os = "windows", feature = "devtools-port"\)\)\]\s*if std::env::var\("MIVO_NATIVE_OVERLAY_PROOF"\)/);
  assert.match(workflow, /native-overlay-proof\.ps1/);
  assert.match(workflow, /name: mivo-native-overlay-proof/);
});
