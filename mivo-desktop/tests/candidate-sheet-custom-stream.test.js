// The candidate sheet is the sheet he lands on when a play is failing, and
// it was the one place the configured stream was missing: openCandidateSheet
// rendered no custom row in any state, so with every server dead the sheet
// offered nothing at all. The Sources modal had the row; the failure sheet
// did not.
//
// Two defects, both proven here by running the real source:
//   1. the sheet never rendered the row (customStreamGroupHtml + its call);
//   2. the stream-custom click handler read only sourcesCtx, which only
//      openSources sets, and returned early when it was null - so the row
//      would have been dead in the candidate sheet even once rendered.
//
// Nothing here runs a hunt. The sheet is driven with a playCtx built by the
// test, which is also what lets the no-Arabic probe measure this case.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const main = fs.readFileSync(path.join(__dirname, "..", "src", "main.js"), "utf8")
  .replace(/\r\n/g, "\n");

const HELPER = "function customStreamGroupHtml(";
const SHEET = "function openCandidateSheet() {";
const SHEET_END = "\nconst srtToVtt";
const HANDLER = '"stream-custom": () => {';
const HANDLER_END = 'source: t("customStreamRow") });';

function sliceBetween(startMarker, endMarker) {
  const a = main.indexOf(startMarker);
  assert.ok(a > 0, `gone from main.js: ${startMarker}`);
  const b = main.indexOf(endMarker, a);
  assert.ok(b > a, `gone from main.js: ${endMarker}`);
  return main.slice(a, b);
}

// Lazy, so a deleted row fails its own test instead of breaking the file.
const helperSrc = () => sliceBetween(HELPER, `\n${SHEET}`);
const sheetSrc = () => sliceBetween(SHEET, SHEET_END);

function handlerSrc() {
  const a = main.indexOf(HANDLER);
  assert.ok(a > 0, "the stream-custom handler is gone from main.js");
  const b = main.indexOf(HANDLER_END, a);
  assert.ok(b > a, "the stream-custom handler lost its play call");
  // Drop the leading key and close the arrow body the extraction cut off.
  return "(" + main.slice(a + HANDLER.length - "() => {".length, b + HANDLER_END.length)
    + "\n})";
}

// Installs the real handler source as a callable on a context the test owns.
function clickHandler(ctx) {
  vm.runInNewContext("__click = " + handlerSrc(), vm.createContext(ctx), { timeout: 2000 });
  ctx.__click();
}

// The sheet asks t() for labels and, for the summary lines, for a formatter.
function labeler(k) {
  if (k === "stFound") return (n) => `${n} found`;
  if (k === "server") return (n) => `Server ${n}`;
  if (k === "srcDead") return () => "";
  if (k === "srcSummary") return (a, b) => `${a}/${b} tried`;
  if (k === "diagAttempts") return (a, b) => `${a}/${b}`;
  return `[${k}]`;
}

// Renders the real openCandidateSheet with a playCtx the test owns, so the
// all-servers-failed shape (no candidates, no hunt entries) is reachable
// without a network hunt.
function renderSheet({ streamUrl = "", candidates = [], sourceRun = null } = {}) {
  const painted = [];
  const ctx = {
    playCtx: { item: { id: "tt1", title: "A Film" }, episode: null,
      candidates, idx: 0, session: null, sourceRun },
    lastSourceRun: null,
    settings: { streamUrl },
    allowedContent: () => true,
    allowedPlugin: () => true,
    visibleCandidates: (list) => list,
    qNum: () => 1080,
    audioKind: () => "stereo",
    ORCH: {},
    playerFailState: false,
    modal: (html) => painted.push(html),
    $: () => null,
    esc: (s) => String(s ?? ""),
    ic: (n) => `<svg>${n}</svg>`,
    t: labeler,
    Math, Number, String, JSON,
  };
  vm.runInNewContext(`${helperSrc()}\n${sheetSrc()}\nopenCandidateSheet();`,
    vm.createContext(ctx), { timeout: 2000 });
  assert.equal(painted.length, 1, "the sheet did not paint");
  return painted[0];
}

test("all servers failed: the sheet still offers the configured stream", () => {
  const url = "https://fixture.test/arabic.m3u8";
  const html = renderSheet({ streamUrl: url });
  assert.ok(html.includes('data-a="stream-custom"'),
    "the candidate sheet has no configured-stream row when nothing was found");
  assert.ok(html.includes('id="src-custom"'));
  assert.ok(html.includes(url), "the row does not carry the configured url");
  // No provider name or domain on the surface, same rule as the Sources modal.
  assert.ok(html.includes("[customStreamRow]"), "the row label is not the i18n one");
  // With a stream to offer, "no sources" is not the truth any more.
  assert.ok(!html.includes("[noSourcesBody]"),
    "the sheet still claims there are no sources while offering one");
});

test("no configured stream: no row, and the honest empty note stays", () => {
  const html = renderSheet({ streamUrl: "" });
  assert.ok(!html.includes('data-a="stream-custom"'));
  assert.ok(!html.includes('id="src-custom"'));
  assert.ok(html.includes("[noSourcesBody]"),
    "an empty sheet without a configured stream must still say so");
});

test("servers were found: the row is offered next to them, not instead", () => {
  const url = "https://fixture.test/english.m3u8";
  const html = renderSheet({
    streamUrl: url,
    candidates: [{ url: "https://cdn.test/a.m3u8", container: "hls", kind: "hls", height: 1080 }],
    sourceRun: { status: new Map([["p1", { name: "p1", state: "found", count: 2 }]]) },
  });
  assert.ok(html.includes('data-a="stream-custom"'));
  assert.ok(html.includes('data-a="cand"'), "the found candidate lost its row");
  assert.ok(html.includes("Server 1"));
});

test("the handler plays the row from the candidate sheet, not only the modal", () => {
  const plays = [];
  let closed = 0;
  const url = "https://fixture.test/arabic.m3u8";
  const item = { id: "tt1", title: "A Film" };
  const episode = { season: 2, episode: 5 };
  const ctx = {
    // The candidate sheet never sets sourcesCtx: this is the exact state the
    // row was dead in.
    sourcesCtx: null,
    playCtx: { item, episode, candidates: [], idx: 0, session: null },
    settings: { streamUrl: url },
    closeModal: () => { closed += 1; },
    playManualCandidate: (...args) => { plays.push(args); return true; },
    t: (k) => k,
    console,
  };
  clickHandler(ctx);
  assert.equal(closed, 1, "the sheet was not closed before playing");
  assert.equal(plays.length, 1, "the row did nothing in the candidate sheet");
  const [playedItem, playedEpisode, candidate] = plays[0];
  assert.equal(playedItem, item);
  assert.equal(playedEpisode, episode);
  assert.equal(candidate.url, url);
  assert.equal(candidate.kind, "direct");
  assert.equal(candidate.hls, true);
});

test("the Sources modal path still plays its own item", () => {
  const plays = [];
  const item = { id: "tt9", title: "Other" };
  const ctx = {
    sourcesCtx: { item, episode: null },
    playCtx: null,
    settings: { streamUrl: "https://fixture.test/a.m3u8" },
    closeModal: () => {},
    playManualCandidate: (...args) => { plays.push(args); return true; },
    t: (k) => k,
    console,
  };
  clickHandler(ctx);
  assert.equal(plays.length, 1);
  assert.equal(plays[0][0], item);
});

test("a stale modal context never wins over the sheet on screen", () => {
  const plays = [];
  const live = { id: "tt1", title: "On screen" };
  const ctx = {
    sourcesCtx: { item: { id: "tt404", title: "Stale" }, episode: null },
    playCtx: { item: live, episode: null, candidates: [], idx: 0, session: null },
    settings: { streamUrl: "https://fixture.test/a.m3u8" },
    closeModal: () => {},
    playManualCandidate: (...args) => { plays.push(args); return true; },
    t: (k) => k,
    console,
  };
  clickHandler(ctx);
  assert.equal(plays.length, 1);
  assert.equal(plays[0][0], live, "the row played the title from a closed sheet");
});

test("no context at all, or no configured stream, plays nothing", () => {
  for (const state of [
    { sourcesCtx: null, playCtx: null, streamUrl: "https://fixture.test/a.m3u8" },
    { sourcesCtx: null, playCtx: { item: { id: "tt1" }, candidates: [] }, streamUrl: "" },
  ]) {
    const plays = [];
    let closed = 0;
    const ctx = {
      sourcesCtx: state.sourcesCtx,
      playCtx: state.playCtx,
      settings: { streamUrl: state.streamUrl },
      closeModal: () => { closed += 1; },
      playManualCandidate: (...args) => { plays.push(args); return true; },
      t: (k) => k,
      console,
    };
    clickHandler(ctx);
    assert.equal(plays.length, 0, `played with ${JSON.stringify(state)}`);
    assert.equal(closed, 0);
  }
});
