// v1.8.39: his «وزود سورس» (add more sources). Seven Arabic /
// Arabic-anime sources that existed only as guessed-domain
// repository-plugin hunts (their re-3arabi icons carry no real
// domain, so the PC engine invented slug.com) are now curated
// native providers with current domains checked against
// maintained provider definitions on 2026-12-17. Honest limits:
// verified:false until a live search/playback on his PC proves
// each; they rank behind the audited lines, never displacing
// Anim3rb/Wecima/FaselHD; repository copies dedupe by the exact
// internal name the repository itself uses.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");
const lib = read("src-tauri/src/lib.rs");

const jsProviders = [...main.matchAll(
  /internalName: "([^"]+)", name: "([^"]+)", language: "([^"]+)", verified: (true|false)([^}]*)/g)]
  .map((m) => ({
    internalName: m[1], name: m[2], language: m[3],
    verified: m[4] === "true",
    animeOnly: /animeOnly: true/.test(m[5]),
    animePriority: +(m[5].match(/animePriority: (\d+)/) || [])[1] || null,
    priority: +(m[5].match(/priority: (\d+)/) || [])[1] || null,
  }));
const rustInternals = [...lib.matchAll(/internal: "([^"]+)"/g)].map((m) => m[1]);
const byInternal = new Map(jsProviders.map((x) => [x.internalName, x]));

const NEW_ARABIC = ["Akwam", "Egydead", "TukTukcima", "CimaClub"];
const NEW_ANIME = ["Witanime", "Animerco", "Animewitcher"];

test("JS and Rust provider tables stay in sync at 10 foreign-only", () => {
  assert.equal(jsProviders.length, 10);
  assert.equal(rustInternals.length, 10);
  assert.deepEqual([...rustInternals].sort(),
    jsProviders.map((x) => x.internalName).sort());
  assert.ok(lib.includes("assert_eq!(PROVIDERS.len(), 10);"));
});

test("v1.8.107: Arabic sources removed entirely, foreign only", () => {
  for (const name of [...NEW_ARABIC, ...NEW_ANIME, "TopCinema", "Wecima",
      "Faselhd", "MyCimaProvider", "Egibest", "Anim3rb"])
    assert.equal(byInternal.has(name), false, `${name} must be gone`);
  assert.ok(jsProviders.every((x) => x.language !== "ar"),
    "no Arabic-language native provider remains");
});


test("rust specs carry no Arabic source", () => {
  for (const name of [...NEW_ARABIC, ...NEW_ANIME])
    assert.ok(!lib.includes(`internal: "${name}"`), `${name} gone from Rust`);
  assert.ok(!/ProviderSpec \{[^\n]*language: "ar"/.test(lib));
});


test("repository copies dedupe against the native table", () => {
  // engineExtensions excludes any plugin whose canonical internal
  // or display name matches a native provider, so the seeded
  // re-3arabi copies of these seven never run a second
  // guessed-domain hunt beside the curated provider.
  assert.ok(main.includes("const native = new Set(NATIVE_PROVIDERS.flatMap"));
  assert.ok(main.includes("if (native.has(canon(name)) || native.has(canon(pl.name))) continue;"));
  for (const name of [...NEW_ARABIC, ...NEW_ANIME])
    assert.equal(byInternal.has(name), false, `${name} excluded, not deduped`);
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
