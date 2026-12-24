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

test("workflow PowerShell has no bare $var: references", () => {
  // Seq222: cdp-probe passed the audio gate for the first time and
  // then died in the play gate on a PowerShell parse error -
  // "$attempt:" is not a valid variable reference, it needs
  // "${attempt}:". That line had never run because the audio gate
  // always failed ahead of it. Scoped references ($env:, $script:)
  // are valid PowerShell and stay.
  assert.match(workflow, /play gate attempt \$\{attempt\}:/);
  const bare = [...workflow.matchAll(/\$([A-Za-z_][A-Za-z0-9_]*):/g)]
    .map((m) => m[1])
    .filter((name) => !["env", "script", "global", "local", "private"].includes(name));
  assert.deepEqual(bare, [],
    `bare $var: in workflow PowerShell is a parse error: ${bare.join(", ")}`);
});
