// MIVO static smoke check (stabilization): catches the failures a
// text suite misses — a script that no longer parses, index.html
// loading main.js before its dependencies, version drift between
// the four version homes, and i18n keys missing in en/ar/eg.
// It is NOT a render or playback proof; that stays the owner's PC.
import { readFileSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(join(root, p), "utf8");
let fail = 0;
const check = (name, ok) => {
  console.log(`${ok ? "ok" : "FAIL"} ${name}`);
  if (!ok) fail++;
};

// 1. Every frontend script parses.
for (const f of readdirSync(join(root, "mivo-desktop/src"))
    .filter((f) => f.endsWith(".js"))) {
  try {
    execFileSync(process.execPath,
      ["--check", join(root, "mivo-desktop/src", f)]);
    check(`parse ${f}`, true);
  } catch { check(`parse ${f}`, false); }
}

// 2. index.html loads dependencies before main.js, main.js last.
const html = read("mivo-desktop/src/index.html");
const scripts = [...html.matchAll(/src="([^"]+\.js)"/g)].map((m) => m[1]);
check("main.js loads last", scripts.at(-1) === "main.js");
for (const dep of ["orchestrator.js", "i18n.js", "artwork.js", "pulse.js"])
  check(`${dep} before main.js`,
    scripts.indexOf(dep) > -1
    && scripts.indexOf(dep) < scripts.indexOf("main.js"));

// 3. One version everywhere it lives.
const v = JSON.parse(read("mivo-desktop/package.json")).version;
check(`version ${v} in tauri.conf.json`,
  read("mivo-desktop/src-tauri/tauri.conf.json")
    .includes(`"version": "${v}"`));
check(`version ${v} in Cargo.toml`,
  read("mivo-desktop/src-tauri/Cargo.toml").includes(`version = "${v}"`));
check(`version ${v} in Cargo.lock`,
  read("mivo-desktop/src-tauri/Cargo.lock")
    .includes(`name = "mivo-desktop"\nversion = "${v}"`));

// 4. Chrome i18n keys exist in en, ar and eg.
const i18n = read("mivo-desktop/src/i18n.js");
for (const key of ["controlCenter", "settings", "downloads", "profile"])
  check(`i18n ${key} x3`,
    (i18n.match(new RegExp(`${key}:`, "g")) || []).length >= 3);

console.log(fail ? `smoke: ${fail} FAIL` : "smoke: all ok");
process.exit(fail ? 1 : 0);
