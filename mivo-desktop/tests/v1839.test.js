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

test("JS and Rust provider tables stay in sync at 27", () => {
  assert.equal(jsProviders.length, 27);
  assert.equal(rustInternals.length, 27);
  assert.deepEqual([...rustInternals].sort(),
    jsProviders.map((x) => x.internalName).sort());
  assert.ok(lib.includes("assert_eq!(PROVIDERS.len(), 27);"));
});

test("new Arabic sources are native, Arabic, honestly unverified", () => {
  for (const name of NEW_ARABIC) {
    const p = byInternal.get(name);
    assert.ok(p, `${name} missing from NATIVE_PROVIDERS`);
    assert.equal(p.language, "ar");
    assert.equal(p.verified, false, `${name} must not claim verified`);
    assert.equal(p.animeOnly, false);
  }
  // Behind the audited Arabic line (Wecima 1 .. Lodynet 7),
  // ahead of the demoted unverified tail (60+).
  const ranks = NEW_ARABIC.map((n) => byInternal.get(n).priority);
  assert.deepEqual(ranks, [8, 9, 10, 11]);
  assert.ok(Math.min(...ranks) > byInternal.get("Lodynet").priority);
  assert.ok(Math.max(...ranks) < byInternal.get("SuperStream").priority);
  assert.equal(byInternal.get("Wecima").priority, 1);
  assert.equal(byInternal.get("Faselhd").priority, 2);
});

test("new Arabic-anime sources are anime-only behind Anim3rb", () => {
  for (const name of NEW_ANIME) {
    const p = byInternal.get(name);
    assert.ok(p, `${name} missing from NATIVE_PROVIDERS`);
    assert.equal(p.language, "ar");
    assert.equal(p.verified, false, `${name} must not claim verified`);
    assert.equal(p.animeOnly, true, `${name} must not hunt live-action`);
  }
  const ranks = NEW_ANIME.map((n) => byInternal.get(n).animePriority);
  assert.deepEqual(ranks, [8, 9, 10]);
  assert.equal(byInternal.get("Anim3rb").animePriority, 1);
  assert.ok(Math.min(...ranks) > byInternal.get("Anime4up").animePriority);
});

test("rust specs carry current domains, mirrors and search shapes", () => {
  const specs = {
    Akwam: ["https://akwam.ss", "https://akwam.live", "/search?q={q}"],
    Egydead: ["https://egydead.ca", "https://egydead.live", "/?s={q}"],
    TukTukcima: ["https://tuktukcinemas.com", "https://tuktukhd.com", "/?s={q}"],
    CimaClub: ["https://cimacub.com", "/?s={q}"],
    Witanime: ["https://witanime.site", "/?search_param=animes&s={q}"],
    Animerco: ["https://eva.animerco.org", "https://jet.animerco.org", "/?s={q}"],
    Animewitcher: ["https://animewitcher.com", "/?s={q}"],
  };
  for (const [name, needles] of Object.entries(specs)) {
    const at = lib.indexOf(`internal: "${name}"`);
    assert.ok(at >= 0, `${name} missing from Rust PROVIDERS`);
    const block = lib.slice(at, at + 420);
    for (const needle of needles)
      assert.ok(block.includes(needle), `${name} spec missing ${needle}`);
    assert.ok(block.includes("verified: false"),
      `${name} rust spec must stay unverified`);
    assert.ok(block.includes("ProviderKind::Generic") || lib.slice(at - 60, at).includes("ProviderKind::Generic"),
      `${name} must use the generic adapter`);
  }
});

test("repository copies dedupe against the native table", () => {
  // engineExtensions excludes any plugin whose canonical internal
  // or display name matches a native provider, so the seeded
  // re-3arabi copies of these seven never run a second
  // guessed-domain hunt beside the curated provider.
  assert.ok(main.includes("const native = new Set(NATIVE_PROVIDERS.flatMap"));
  assert.ok(main.includes("if (native.has(canon(name)) || native.has(canon(pl.name))) continue;"));
  for (const name of [...NEW_ARABIC, ...NEW_ANIME])
    assert.ok(byInternal.has(name), `${name} exact repository internal name`);
});

test("version is 1.8.53 everywhere", () => {
  assert.strictEqual(JSON.parse(read("package.json")).version, "1.8.53");
  assert.ok(read("src-tauri/Cargo.toml").includes('version = "1.8.53"'));
  assert.strictEqual(
    JSON.parse(read("src-tauri/tauri.conf.json")).version, "1.8.53");
  assert.ok(read("src-tauri/Cargo.lock").includes(
    'name = "mivo-desktop"\nversion = "1.8.53"'));
  assert.ok(read("package.json").includes("tests/v1839.test.js"));
});
