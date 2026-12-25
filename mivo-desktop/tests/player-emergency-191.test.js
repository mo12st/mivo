// 1.8.191 player emergency: the paths that left a black window.
// Behavioral: the shipped functions are extracted and executed.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const I18N = require("../src/i18n.js");
const main = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8")
  .replace(/\r\n/g, "\n");
const extract = (start, end) => {
  const a = main.indexOf(start);
  assert.ok(a >= 0, "missing marker: " + start);
  const b = main.indexOf(end, a);
  assert.ok(b > a, "missing end marker: " + end);
  return main.slice(a, b);
};
const esc = (v) => String(v ?? "");
const ic = (n) => `<svg data-ic="${n}"></svg>`;

function loadFail() {
  const player = {
    classList: { _s: new Set(["show", "native-on"]),
      add(...c) { c.forEach((x) => this._s.add(x)); },
      remove(...c) { c.forEach((x) => this._s.delete(x)); },
      contains(c) { return this._s.has(c); } },
    children: [],
    prepend(x) { this.children.unshift(x); },
    appendChild(x) { this.children.push(x); },
    querySelector(sel) {
      return this.children.find((c) => sel === ".pl-start"
        ? c.className === "pl-start" : c.id === "pl-fail") || null;
    },
  };
  const $ = (sel) => sel === "#player" ? player
    : sel === "#pl-fail" ? player.querySelector("#pl-fail")
    : sel === "#find-note" ? { setAttribute() {} } : null;
  const document = { createElement: () => ({ id: "", className: "",
    innerHTML: "", style: {}, setAttribute() {},
    querySelector: () => ({ focus() {} }) }) };
  let stopped = 0;
  globalThis.window = { MivoFailCard: require("../src/fail-card.js") };
  const fn = new Function("$", "document", "diagPlay", "diagWork",
    "playerStill", "t", "esc", "ic", "playerFailState", "reportHuntGiveUp",
    "stopNativePlayback", "playCtx",
    extract("function paintPlayerFail(", "// A failure before the player")
    + "; return paintPlayerFail;")(
    $, document, () => {}, () => "work", () => "https://x/back.jpg",
    (k) => I18N.t("en", k), esc, ic, null, () => false,
    () => { stopped += 1; },
    null);
  return { fn, player, stopped: () => stopped };
}

test("stream failure paints the card instead of throwing on an undeclared run", () => {
  const { fn, player, stopped } = loadFail();
  assert.equal(fn({ id: "tt1", title: "Film" }, null, "failReasonStream",
    { origin: "cdn", code: "http-403",
      filmStates: { media: 0, empty: 0, wall: 3, dead: 0, unknown: 0 } }), true);
  const box = player.children.find((c) => c.id === "pl-fail");
  assert.ok(box, "failure card exists");
  assert.match(box.innerHTML, /data-a="pretry"/);
  assert.ok(box.innerHTML.length > 100, "card has a reason and actions");
  assert.equal(stopped(), 1, "dead native picture is stopped before painting");
});

test("native progress confirms playback and native error fails over", () => {
  const calls = [];
  const el = { classList: { toggle() {} } };
  const sinkSrc = extract("nativeSink = (state) => {", "let lastPlayPos");
  const factory = new Function(
    "logEvent", "playBtn", "ic", "el", "seekTarget", "fill", "kn", "timeEl",
    "fmtTime", "ep", "noteEpPlayed", "item", "saveProgress", "hasPlayed",
    "stallTimer", "stallDeadline", "firstFrameGateUntil", "setState",
    "playRecorded", "opts", "attemptIsLive", "rememberSource", "url",
    "candidateRaw", "clearSourceRejection", "recordExtensionWin", "playCtx",
    "recordPlaybackMetric", "diagPlay", "diagWork", "cleanlinessOfCand",
    "audioKind", "recordServer", "playT0", "wrongWorkCheck",
    "stopNativePlayback", "failOnce", "onPlaybackEnded", "nativeSink",
    "nativePos", "nativeDur", "nativeSavedAt", "nativePaused",
    "premiumTick", "premiumEnded", "syncVol", "vol", "document", "window",
    "noteClockAdvance", "stallDiag",
    `let lastNativeStateAt = 0, lastNativeBuffering = false;
     let _hasPlayed = hasPlayed, _stallTimer = stallTimer,
       _stallDeadline = stallDeadline, _gate = firstFrameGateUntil,
       _recorded = playRecorded, _sink = nativeSink,
       _pos = nativePos, _dur = nativeDur, _saved = nativeSavedAt,
       _paused = nativePaused;
     ${sinkSrc.replace("nativeSink =", "_sink =")
       .replaceAll("hasPlayed", "_hasPlayed")
       .replaceAll("stallTimer", "_stallTimer")
       .replaceAll("stallDeadline", "_stallDeadline")
       .replaceAll("firstFrameGateUntil", "_gate")
       .replaceAll("playRecorded", "_recorded")
       .replaceAll("nativeSink", "_sink")
       .replaceAll("nativePos", "_pos")
       .replaceAll("nativeDur", "_dur")
       .replaceAll("nativeSavedAt", "_saved")
       .replaceAll("nativePaused", "_paused")}
     return { sink: _sink, state: () => ({ hasPlayed: _hasPlayed,
       stallDeadline: _stallDeadline, recorded: _recorded }) };`);
  const win = { source: "src", label: "src", url: "https://cdn/x.m3u8",
    quality: "1080p" };
  const made = factory(
    (m) => calls.push(["log", m]), { innerHTML: "" }, ic, el, null,
    { style: {} }, { style: {} }, { textContent: "" },
    (s) => String(Math.round(s)), null, () => {}, { id: "tt1" }, () => {},
    false, null, 123, 456, (s) => calls.push(["state", s]),
    false, { candidates: [win], candIdx: 0, token: "t", attemptId: 1,
      episode: null, timing: null },
    () => true, () => calls.push(["remember"]), win.url,
    (c) => c, () => {}, () => {},
    { item: { id: "tt1" }, episode: null, token: "t",
      session: { failovers: 0, confirmPlaying: () => calls.push(["confirm"]) } },
    () => {}, (m) => calls.push(["diag", m]), () => "work",
    () => "clean", () => "original", () => calls.push(["record"]),
    Date.now(), () => {}, () => calls.push(["stop"]),
    (r) => { calls.push(["failOnce", r]); return false; },
    () => {}, null, 0, 0, -1, false,
    () => {}, () => false, () => {}, { value: 100 },
    { activeElement: null }, {}, () => {}, () => "input=test");
  made.sink({ time: 2, dur: 3600, paused: false });
  assert.equal(made.state().hasPlayed, true);
  assert.equal(made.state().stallDeadline, 0,
    "native progress disarms the HTML5 stall watchdog");
  assert.ok(calls.some((c) => c[0] === "diag"
    && /result=first-frame/.test(c[1]) && /engine=native/.test(c[1])),
    "native first frame is recorded");
  made.sink({ time: 3, dur: 3600, paused: false,
    error: "mpv stopped on error -13" });
  assert.ok(calls.some((c) => c[0] === "failOnce"),
    "native error enters failover, not a toast");
  assert.ok(calls.some((c) => c[0] === "state" && c[1] === "error"),
    "no candidate left paints the error state");
});

test("main hunt run records film source states", () => {
  const collect = extract("function collectCandidates(", "const noteFilmSource");
  assert.match(collect, /filmStates: \{ media: 0, empty: 0, wall: 0, dead: 0, unknown: 0 \}/);
});

test("picture pointer messages reach a JS handler", () => {
  const rust = fs.readFileSync(path.join(__dirname,
    "../src-tauri/src/mpv_window.rs"), "utf8");
  assert.match(rust, /forward_pointer/);
  assert.match(main, /ev\.listen\("mivo:\/\/mpv-pointer"/);
  assert.match(main, /nativePointerHandler = \(p\) => \{/);
  assert.ok(!/0x0000_0020/.test(rust),
    "WS_EX_TRANSPARENT would stop pointer messages arriving");
});
