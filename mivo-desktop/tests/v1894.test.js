// v1.8.107 audit-fix batch: behavioral where the policy is pure,
// CRLF-safe wiring assertions for the DOM/Rust sides.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");
const i18n = read("src/i18n.js");
const lib = read("src-tauri/src/lib.rs");
const downloads = read("src-tauri/src/downloads.rs");
const RULES = require("../src/playback-rules.js");
const R = require("../src/ranking.js");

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

test("manual candidate choice is never silently overridden", () => {
  assert.ok(main.includes(
    "if (others === 0 && !extra.probePassed && !extra.manual) {"));
  assert.ok(main.includes(
    "} else if (!extra.manual && !extra.probePassed && providerRejected(stamped)) {"));
  assert.ok(main.includes(
    "} else if (!extra.manual && !extra.probePassed && playCtx.triedProviders?.has(provKey)) {"));
});

test("hunt-tail publish keeps idx on the playing candidate", () => {
  assert.ok(main.includes("function adoptCandidateList(list)"));
  assert.ok(main.includes("adoptCandidateList(late);"));
  assert.ok(main.includes("adoptCandidateList(merged);"));
  // tail publishes do not refresh the cache timestamp
  assert.ok(main.includes(
    "{ persist: true, at: candidateCache.get(run.key)?.at }"));
});

test("double subtitles: one owner, HLS deselected for file tracks", () => {
  assert.ok(main.includes(
    'try { if (hls) hls.subtitleTrack = -1; } catch { /* engine gone */ }'));
  const hls = { subtitleTrack: 2 };
  const track = { mode: "disabled" };
  RULES.applySubtitleSelection({ hls, textTracks: [track] },
    { kind: "external", track });
  assert.equal(hls.subtitleTrack, -1);
  assert.equal(track.mode, "showing");
});

test("second same-language subtitle pick supersedes the loading one", () => {
  assert.ok(main.includes("let subLoadingKey = null;"));
  assert.ok(main.includes(
    "if (subLoadingLang === lang && subLoadingKey === firstKey) return;"));
  assert.ok(main.includes("subLoadGen++; subLoadingLang = null; subLoadingKey = null;"));
});

test("dub panel: no invented Original, failed dubs hidden", () => {
  const kinds = RULES.dubOptions([
    { audio: "original", url: "a" },
    { audio: "ar", url: "b", failureCategory: "dead" },
    { audio: "ar", url: "c" },
  ], (c) => c.audio, () => "clean");
  assert.deepEqual(kinds.map((k) => k.kind), ["original", "ar"]);
  assert.ok(!main.includes(
    'const kinds = RULES?.dubOptions ? RULES.dubOptions(all)\n      : ["original"];'));
  assert.ok(main.includes("c.failureCategory"));
});

test("stall watchdog respects paused intent and caps seek extension", () => {
  assert.ok(main.includes("|| opts.paused)) return;"));
  assert.ok(main.includes("seekExtensionMs < 15000"));
  assert.ok(main.includes('if (!failOnce({ stall: true,'));
});

test("retry warms the shell and earns one identity retry", () => {
  assert.ok(main.includes("playCtx.identityRetry = true;"));
  assert.ok(main.includes("warmShell(playCtx.item, playCtx.episode, playCtx.mode);"));
  assert.ok(main.includes("const allowIdentityRetry = !!ctx.identityRetry;"));
});

test("sources sheet uses neutral labels, no names or domains", () => {
  assert.ok(main.includes('esc(t("server")(i + 1))'));
  assert.ok(!main.includes("esc(e.domain)"));
  const sheet = main.slice(main.indexOf("function openCandidateSheet()"),
    main.indexOf("function openCandidateSheet()") + 6000);
  assert.ok(!sheet.includes("c.source || c.label"));
});

test("TTFF progress updates on every provider response", () => {
  assert.ok(main.includes("run.lastProgressAt = Date.now();"));
  assert.ok(!main.includes("if (!run.lastProgressAt)"));
});

test("timers are cleaned up and closePlayer clears the session", () => {
  assert.ok(main.includes("clearTimeout(cleanTimer);"));
  assert.ok(main.includes("clearTimeout(switchTimer); switchGen++;"));
  assert.ok(main.includes("playCtx = null;"));
});

test("seamless switch has a generation counter", () => {
  assert.ok(main.includes("let switchGen = 0, switchTimer = null;"));
  assert.ok(main.includes("gen !== switchGen"));
});

test("ranking interleave tier includes the source group", () => {
  const ranker = R.createRanking({
    visible: (l) => l, isNonTransientFailure: () => false,
    qScore: (c) => c.q || 0, qNum: () => 0, bwBps: () => 0,
    serverScore: () => 0, dubMatch: () => false,
    formatPenalty: () => 0, interleaveByHost: null,
    hostOf: (c) => c.host || "",
    groupRank: (name) => (name === "Foreign" ? 0 : 1),
  });
  const out = ranker.rankCandidates([
    { id: "a", q: 1080, source: "Foreign", audio: "original" },
    { id: "b", q: 1080, source: "Local", audio: "original" },
  ], "", null, "");
  assert.equal(out.length, 2);
  assert.ok(read("src/ranking.js").includes("groupOf(c.source || c.label)"));
});

test("rust proxy: bounded 206, playlist by path, host strips port", () => {
  assert.ok(lib.includes('format!("bytes {start}-{end}/*")'));
  assert.ok(lib.includes("let stream_path = stream.split(['?', '#'])"));
  assert.ok(lib.includes("rsplit('@')"));
  assert.ok(lib.includes(
    'excluded_source_url("https://anime3rb.com:443/watch")'));
});

test("library namespace swap is all-or-nothing", () => {
  assert.ok(main.includes("function applyLibrarySnapshot(snap)"));
  assert.ok(main.includes("if (!restoreLibrary(target)) return false;"));
  assert.ok(main.includes("applyLibrarySnapshot(prevSnap)"));
  assert.ok(main.includes(
    "if (!activateGoogleLibrary(account)) {\n      logEvent"));
});

test("sign-in failure cleans token; sign-out swaps before delete", () => {
  const signIn = main.slice(main.indexOf('"google-signin": async'),
    main.indexOf('"google-signin": async') + 2000);
  assert.ok(signIn.includes('invoke("google_token_delete")'));
  const signOut = main.slice(main.indexOf('"google-signout": async'),
    main.indexOf('"google-signout": async') + 1500);
  assert.ok(signOut.indexOf('activateLibraryNamespace("anonymous")')
    < signOut.indexOf('invoke?.("google_token_delete")'));
});

test("clear library/history is complete and tombstoned", () => {
  assert.ok(main.includes("function tombstoneSyncIds("));
  assert.ok(main.includes("for (const k of LIBRARY_KEYS) {"));
  assert.ok(main.includes('tomb["library:cleared"]'));
  assert.ok(main.includes('"mivo-ep-watched", "mivo-skip-intro"'));
});

test("downloads: resume flag, signed-url strip, pausing state", () => {
  assert.ok(downloads.includes("set_control(&id, CTRL_RUN);"));
  assert.ok(downloads.includes("fn public_record("));
  assert.ok(downloads.includes('let next = if worker_active(&id) { "pausing" }'));
  assert.ok(main.includes('pausing: ["dlPausingSt", "wn"]'));
  assert.ok(main.includes('toast(t("dlFailedBody"), "alert")'));
  assert.ok(i18n.includes("dlFailedBody"));
});

test("storage writes surface failure instead of throwing/silence", () => {
  // v1.8.183: the line now names the reason, so a full disk is not read as
  // a generic failure
  assert.ok(main.includes('logEvent(`storage write failed: mivo-settings reason='));
  assert.ok(main.includes(
    'const saveFavChars = (a) => safeSet("mivo-fav-characters"'));
  assert.ok(main.includes(
    'const saveSources = (a) => safeSet("mivo-sources", a);'));
  assert.ok(main.includes('if (!safeSet("mivo-providers", st)) return;'));
});

test("update prompt defers, single-flight, stale badge dropped", () => {
  assert.ok(main.includes("let updateCheckFlight = null;"));
  assert.ok(main.includes("let updateDownloadBusy = false;"));
  assert.ok(main.includes("async function validateUpdateCache()"));
  assert.ok(main.includes("clearTimeout(updateRecheckTimer);"));
  assert.ok(main.includes("versionNewerThan(info.latest_version"));
});

test("google sync backoff, busy toast, newest duplicate, profile gate", () => {
  assert.ok(main.includes("nextRetryAt"));
  assert.ok(main.includes('if (manual) toast(t("syncing"));'));
  assert.ok(lib.includes("orderBy=modifiedTime%20desc"));
  assert.ok(lib.includes('s(&info, "sub").is_none()'));
});

test("renderTop preserves search focus and Back state", () => {
  assert.ok(main.includes("const searchKeep = oldInp"));
  assert.ok(main.includes("navStack.length || view !== \"home\""));
});

test("gamepad works in modals, chrome and form controls", () => {
  assert.ok(main.includes('const roots = modalEl ? [modalEl]'));
  assert.ok(main.includes('else if ($("#modal")) closeModal();'));
  assert.ok(main.includes("prev.clear(); // held state"));
});

test("details race and season leak are guarded", () => {
  assert.ok(main.includes("let selSeasonFor = null;"));
  assert.ok(main.includes("if (selSeasonFor !== id)"));
  assert.ok(main.includes("async function vDetails(id, mediaType, gen = null)"));
});

test("library counts filtered; rmhist normalized; search bypass", () => {
  assert.ok(main.includes("watchlist: filterContent(list).length"));
  assert.ok(main.includes("const key = histKeyOf(id, ep);"));
  assert.ok(main.includes("(searching || D.cat !== \"anime\""));
});

test("adult filter closes content modals and drops empty repos", () => {
  assert.ok(main.includes("if (modalItem && !allowedContent(modalItem)) closeModal();"));
  assert.ok(main.includes("(!contentFilterOn() && allowedPlugin(r))"));
});

test("sound cue after flip; open/close exempt from throttle", () => {
  assert.ok(main.includes('uiCue(settings[k] ? "toggle" : "toggleOff");'));
  assert.ok(main.includes('!["warning", "error", "open", "close"].includes(kind)'));
});

test("lazy rails single observer; episode rows uncapped; reduced motion", () => {
  assert.ok(main.includes("lazyRailsIO?.disconnect();"));
  assert.ok(!main.includes("EP_ROW_CAP"));
  assert.ok(!main.includes('behavior: "smooth"'));
  assert.ok(read("src/styles.css").includes("content-visibility:auto"));
});
