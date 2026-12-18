// The embedded player is page content, not a fixed box dragged after the
// page (v1.8.75).
//
// His report: the backdrop under the player stays put while the player
// moves, so the two detach. The cause was structural. #player was
// position:fixed and syncWatchRect() re-pinned it from
// #watch-slot.getBoundingClientRect() on every #view scroll event. The
// page (and the still in the slot) is composited and moves at once; a
// fixed box can only move when JavaScript runs. Measured in the real
// renderer, watch mode: a 125px scroll with the main thread busy for
// 160ms moved the page 125px and the player 0px, and at rest the player
// sat 8px below its own slot.
//
// So: the player is a child of the watch slot, position:absolute, moved
// by the browser in the same frame as the still. No scroll handler, no
// clip-path, no wheel forwarding, no rect arithmetic.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const main = fs.readFileSync(path.join(__dirname, "..", "src", "main.js"), "utf8")
  .replace(/\r\n/g, "\n");
const css = fs.readFileSync(path.join(__dirname, "..", "src", "styles.css"), "utf8")
  .replace(/\r\n/g, "\n");

const fn = (name) => {
  const at = main.indexOf("function " + name + "(");
  assert.ok(at > 0, `${name} is not where it was`);
  const next = main.indexOf("\nfunction ", at + 10);
  return main.slice(at, next > 0 ? next : main.length);
};

test("the embedded player is absolutely positioned inside the slot", () => {
  const rule = /\.pl\.mode-watch\{([^}]*)\}/.exec(css);
  assert.ok(rule, ".pl.mode-watch is gone");
  assert.match(rule[1], /position:absolute/,
    "the embedded player is not laid out in the page");
  assert.match(rule[1], /inset:0/, "the embedded player does not fill its slot");
  assert.doesNotMatch(rule[1], /position:fixed/,
    "the embedded player is fixed again: it cannot follow the page");
});

test("nothing re-pins the player on scroll any more", () => {
  assert.doesNotMatch(main, /addEventListener\("scroll",\s*syncWatchRect/,
    "the scroll handler that dragged the fixed player is back");
  assert.doesNotMatch(main, /clipPath = /,
    "the player is being clipped per frame again");
});

test("the wheel over the embedded player is the page's wheel", () => {
  // It used to be forwarded by hand because a fixed player never sees
  // the page's scroll. A player in the page needs no forwarding.
  assert.doesNotMatch(main, /deltaY;\s*\n\}, \{ passive: true \}\);/,
    "wheel forwarding is back");
});

test("syncWatchRect keeps the player in the slot and clears old geometry", () => {
  const body = fn("syncWatchRect");
  assert.match(body, /slot\.appendChild\(el\)/,
    "syncWatchRect no longer owns the player's place in the slot");
  for (const p of ["left", "top", "width", "height", "clipPath"])
    assert.match(body, new RegExp(`"${p}"`),
      `inline ${p} left behind on the player`);
  assert.doesNotMatch(body, /getBoundingClientRect/,
    "syncWatchRect is measuring rects again");
});

test("a repaint of the watch page does not orphan the player", () => {
  const body = fn("paintWatchPage");
  const lift = body.indexOf("livePlayer.remove()");
  const write = body.indexOf('$("#view").innerHTML');
  const put = body.indexOf("slot.appendChild(livePlayer)");
  assert.ok(lift > 0, "the player is not lifted out before the page is rewritten");
  assert.ok(write > lift, "the page is rewritten before the player is lifted");
  assert.ok(put > write, "the player is never handed to the new slot");
  assert.match(body, /keepPlayer/);
});

test("closing the player hands the node back to the document", () => {
  const body = fn("closePlayer");
  assert.match(body, /document\.body\.appendChild\(el\)/,
    "a closed player can be destroyed with the watch page");
});

test("leaving watch mode puts the player back in the document", () => {
  const body = fn("preparePlayerMode");
  assert.match(body, /document\.body\.appendChild\(el\)/,
    "a cinematic player can be left inside the watch slot");
});

// ---------- one calm loading shape (v1.8.75) ----------
// His report: two loadings, and a dozen messages saying it is loading or
// fetching sources. What he gets instead: the film's own still, one
// hairline that creeps once and holds, one line only after three seconds,
// and the video cutting in on its first rendered frame. No spinner, no
// indeterminate bar, no counters, no numbers, no switching toast.

test("the player has no spinner and no indeterminate bar anywhere", () => {
  // The player's own surfaces: the shell helper and the video shell. (The
  // trailer modal keeps its small spinner; it is a different surface he
  // opens on purpose, not the wait before his film.)
  const shell = main.slice(main.indexOf("function playerShellHtml(item, episode)"),
    main.indexOf("function warmShell(item, episode, mode)"));
  const video = main.slice(main.indexOf("function renderVideoPlayer("),
    main.indexOf('const video = $("#p-video")'));
  for (const [name, src] of [["shell", shell], ["video shell", video]]) {
    assert.doesNotMatch(src, /class="spin"/, "the spinner is back in the " + name);
    assert.doesNotMatch(src, /class="ldb"/, "the indeterminate bar is back in the " + name);
  }
  assert.doesNotMatch(main, /el\.classList\.add\("loading"\)/,
    "the loading overlay class is back");
});

test("the wait says nothing before three seconds, then one line", () => {
  assert.match(main, /\(Number\(ms\) \|\| 0\) > 3000 && note\.hidden/);
  assert.match(main, /note\.textContent = t\("playerStillStarting"\)/);
  // One line, no numbers: no seconds, no source count, no percentage.
  const wait = main.slice(main.indexOf("const onProgress = (ms) =>"),
    main.indexOf("timing?.mark(\"discoveryStart\");\n  const hunt = invoke"));
  assert.doesNotMatch(wait, /findingProgress|sources? checked|\$\{n\}|\$\{sec\}/);
});

test("the hairline creeps on time alone and never completes", () => {
  assert.match(main, /const WARM_CAP = 0\.92;/);
  assert.match(main, /warmAt = Math\.max\(warmAt, Math\.min\(WARM_CAP, v\)\);/);
  assert.match(main, /warmTo\(0\.06 \+ \(Number\(ms\) \|\| 0\) \/ 12000\)/);
});

test("a source switch never resets the hairline", () => {
  const resets = main.match(/warmReset\(\)/g) || [];
  assert.equal(resets.length, 2, "warmReset moved: " + resets.length);
  const open = main.slice(main.indexOf("async function openPlayer("));
  assert.ok(open.indexOf("warmReset();") > 0, "a fresh open does not start the hairline");
  const shell = main.slice(main.indexOf("function renderVideoPlayer("));
  assert.ok(!/warmReset\(\)/.test(shell.slice(0, 4000)), "the video shell resets the hairline");
  assert.match(shell, /warmPaint\(\)/, "the video shell does not carry the hairline over");
});

test("the video cuts in on its first frame instead of fading", () => {
  assert.match(css, /\.pl \.vid video\{transition:none\}/);
  assert.match(main, /el\.classList\.remove\("warming"\)/);
});

test("the still is the film's own art, wide first", () => {
  assert.match(main, /const playerStill = \(item\) => item\?\.backdrop_url \|\| item\?\.poster/);
  assert.match(main, /el\.innerHTML = playerShellHtml\(item, episode\)/);
  assert.match(main, /el\.innerHTML = `<div class="pl-start"/);
});

test("failure is one line and two quiet actions, in the player", () => {
  const fail = main.slice(main.indexOf("function paintPlayerFail("),
    main.indexOf("function openQuietFail("));
  assert.match(fail, /t\("allSourcesFailed"\)/);
  assert.match(fail, /data-a="pretrial"|data-a="pretry"/);
  assert.match(fail, /data-a="psources"/);
  assert.ok(!/eic2/.test(fail), "the failure carries an alarm icon again");
  assert.doesNotMatch(main, /toast\(t\("allSourcesFailed"\), "alert"\)/);
  assert.doesNotMatch(main, /toast\(t\("switchingServer"\), "play"\)/);
});

test("the readiness strip stops narrating a hunt it is running", () => {
  const inner = main.slice(main.indexOf("function readinessInner("),
    main.indexOf("function readinessHtml("));
  assert.ok(!/readyChecking|readyVerifying/.test(inner),
    "the strip narrates the hunt again");
  assert.match(inner, /phase === "ready"/);
});

test("the launch splash speaks the same language as the player", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "src", "index.html"), "utf8");
  assert.match(html, /class="boot-hair"/);
  assert.ok(!/Loading…/.test(html), "the splash still says Loading…");
  assert.ok(!/boot-bar/.test(html), "the splash still has its own sliding bar");
});
