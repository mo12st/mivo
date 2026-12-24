// v1.8.107 — self-audit batch while 1.8.107 is on his PC (branch).
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8").replace(/\r\n/g, "\n");
const ORCH = require(path.join(root, "src/orchestrator.js"));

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

test("welcome returns after cancelled sign-in, never nags old users", () => {
  const show = ORCH.shouldShowWelcome;
  assert.strictEqual(show({ hadSettings: false, onboarded: false }), true);
  assert.strictEqual(show({ hadSettings: true, onboarded: false,
    onboardedKnown: true }), true);
  assert.strictEqual(show({ hadSettings: true, onboarded: false }), false);
  assert.strictEqual(show({ hadSettings: true, onboarded: true,
    onboardedKnown: true }), false);
  const main = read("src/main.js");
  const signin = main.slice(main.indexOf("\"google-signin\": async"),
    main.indexOf('"google-sync": async'));
  // onboarded flips only after a stored session, not before invoke.
  assert.ok(signin.indexOf("settings.onboarded = true")
    > signin.indexOf('invoke("google_sign_in"'));
  assert.ok(signin.includes("if (!settings.onboarded) saveSettings();"));
  // Sign-in nodes scoped to the modal when one is open (duplicate
  // #g-signin over Settings search wired the hidden copy).
  assert.ok(signin.includes('const root = $("#modal") || document;'));
  assert.ok(signin.includes('$("#g-signin", root)'));
});

test("gamepad toggle starts polling, toggle copies stay in sync", () => {
  const main = read("src/main.js");
  assert.ok(main.includes('if (k === "gamepad" && settings[k]) startGamepadNav();'));
  assert.ok(main.includes('[data-a="set-toggle"][data-k="${k}"]'));
});

test("restore/reset sync the Rust GPU flag file", () => {
  const main = read("src/main.js");
  const hits = main.split('invoke?.("set_gpu_pref"').length - 1;
  assert.ok(hits >= 3, `set_gpu_pref sites: ${hits}`);
});

test("welcome cue is not swallowed, stale boot cues drop", () => {
  const main = read("src/main.js");
  assert.ok(main.includes('uiCue("confirm", true)'));
  assert.ok(main.includes("function uiCue(kind, force)"));
  const sounds = read("src/ui-sounds.js");
  assert.ok(sounds.includes("Date.now() - queuedAt < 800"));
  // downloadDone/error tracks are reachable from toasts.
  assert.ok(main.includes('icon === "download" ? "downloadDone"'));
  assert.ok(main.includes('icon === "alert" ? "error"'));
});

test("action dispatch failures surface instead of a dead button", () => {
  const main = read("src/main.js");
  assert.ok(main.includes('errorDiagnostic("action", err)'));
  const i18n = read("src/i18n.js");
  assert.ok(i18n.includes('actionFail:"Something went wrong'));
  assert.ok(i18n.includes('actionFail:"حصلت مشكلة'));
});

test("player audit: prefetch timing, switch state, terminal, scope", () => {
  const main = read("src/main.js");
  // 1. timing.marks crash on live-prefetch Play.
  const timing = ORCH.createPlaybackTiming(() => 1000);
  timing.mark("click", 1000);
  assert.strictEqual(timing.set("click", 400), true);
  assert.strictEqual(timing.get("click"), 400);
  assert.ok(!main.includes("timing.marks.click"));
  // 2. seamless switch state actually reaches openPlayer.
  assert.ok(main.includes("startAt: sw.startAt, paused: sw.paused"));
  assert.ok(main.includes("qualityUpgraded: sw.qualityUpgraded"));
  // 3+4. terminal recorded once, Retry clears the work gate.
  assert.ok(main.includes("playCtx.terminalLogged = true"));
  assert.ok(main.includes(
    "terminalWorks.delete(workKey(playCtx.item, playCtx.episode))"));
  // 5+6. no out-of-scope levels/failOnce references.
  assert.ok(main.includes("ORCH.climbLevel(opts.hlsLevels"));
  assert.ok(main.includes("window.__mivoFailOnce = failOnce"));
  assert.ok(!main.includes("failOnce({ fragment: true })")
    || main.includes("__mivoFailOnce({ fragment: true })"));
  // 7. background validator respects a closed session.
  assert.ok(main.includes("if (playCtx !== ctx || !playSessionCurrent(ctx.token)) return;"));
  // embed fail path uses opts.episode, not an undefined name.
  assert.ok(main.includes("openQuietFail(item, opts.episode, opts.mode)"));
});

test("player audit: failed candidates never offered as quality/dub", () => {
  const opts = ORCH.qualityOptions({ candidates: [
    { quality: "1080p", failureCategory: "wrong-work" },
    { quality: "720p" }], levels: [], currentHeight: 720 });
  assert.deepStrictEqual(opts.map((o) => o.quality), [720]);
  const RULES = require(path.join(root, "src/playback-rules.js"));
  const cands = [{ audio: "ar-dub", failureCategory: "wrong-work" },
    { audio: "ar-dub" }, { audio: "original" }];
  const kind = (c) => c.audio;
  assert.strictEqual(
    RULES.pickDubCandidate(cands, "ar-dub", kind, () => "unknown", 2), 1);
  assert.strictEqual(RULES.cleanUpgradeTarget(
    [{ audio: "original" },
     { audio: "original", failureCategory: "wrong-work" }],
    0, kind, (c) => c.failureCategory ? "clean" : "dirty"), -1);
});
