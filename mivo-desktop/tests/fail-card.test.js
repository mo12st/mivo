// The failure card: which sentence, and whether it can be seen.
//
// Two defects were measured on 1.8.184. The ring on the primary button was
// invisible (red on red) while the secondary actions had one, and the card
// collapsed every cause into two sentences while the log distinguished them
// all. These tests hold both: the mapping may only name causes the app
// genuinely records, and the ring has to be visible on the button it sits on.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const F = require("../src/fail-card.js");
const I18N = require("../src/i18n.js");

const main = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8");
const css = fs.readFileSync(path.join(__dirname, "../src/styles.css"), "utf8");
const html = fs.readFileSync(path.join(__dirname, "../src/index.html"), "utf8");

test("a cause the app cannot tell apart keeps the generic line", () => {
  // These all mean "this server did not give us a playable stream", which the
  // generic sentence already says. Naming them would be a diagnosis the app
  // does not have.
  for (const diag of [
    { origin: "cdn", code: "html-response" },
    { origin: "player", code: "manifest" },
    { origin: "player", code: "invalid-response" },
    { origin: "cdn", code: "http-500" },
    { origin: "player", code: "unknown" },
    { origin: "player", code: "" },
    null,
  ]) {
    assert.equal(F.reasonKeyFor(diag), "failReasonStream", JSON.stringify(diag));
  }
});

test("the causes the app does record get their own sentence", () => {
  assert.equal(F.reasonKeyFor({ origin: "proxy", code: "proxy-502" }), "failReasonProxy");
  assert.equal(F.reasonKeyFor({ origin: "proxy", code: "proxy-transport" }), "failReasonProxy");
  assert.equal(F.reasonKeyFor({ origin: "player", code: "offline" }), "failReasonOffline");
  assert.equal(F.reasonKeyFor({ origin: "player", code: "wrong-work" }), "failReasonWrongWork");
  for (const code of ["expired-url", "http-401", "http-403", "http-404", "http-410", "cdn-404"]) {
    assert.equal(F.reasonKeyFor({ origin: "cdn", code }), "failReasonLinkDead", code);
  }
  for (const code of ["unsupported-format", "unsupported-codec", "unsupported-container", "decode"]) {
    assert.equal(F.reasonKeyFor({ origin: "player", code }), "failReasonCodec", code);
  }
  for (const code of ["stall-timeout", "no-frames"]) {
    assert.equal(F.reasonKeyFor({ origin: "player", code }), "failReasonStalled", code);
  }
  assert.equal(F.reasonKeyFor({ origin: "player", code: "network" }), "failReasonNetwork");
});

test("every sentence exists in both languages", () => {
  for (const key of F.KEYS) {
    assert.ok(I18N.STR.en[key], `en: ${key}`);
    assert.ok(I18N.STR.ar[key], `ar: ${key}`);
    assert.notEqual(I18N.STR.en[key], I18N.STR.ar[key], `ar is not the English line: ${key}`);
  }
});

test("the card draws the sentence it was given, and the three actions", () => {
  const out = F.boxHtml({
    reasonKey: "failReasonCodec",
    t: (k) => I18N.STR.en[k] || k,
    esc: (s) => String(s),
  });
  assert.match(out, /This server's file uses a format the player cannot decode/);
  assert.match(out, /data-a="pretry"/);
  assert.match(out, /data-a="psources"/);
  assert.match(out, /data-a="pclose"/);
  assert.ok(!out.includes("failReasonCodec"), "the key must never reach the screen");
});

test("an unknown key falls back instead of printing itself on screen", () => {
  const out = F.boxHtml({
    reasonKey: "failReasonNotAThing",
    t: (k) => I18N.STR.en[k] || k,
    esc: (s) => String(s),
  });
  assert.match(out, /The stream that was found could not be played/);
  assert.ok(!out.includes("failReasonNotAThing"));
});

test("the settings test stream still offers settings, not a retry that cannot work", () => {
  const out = F.boxHtml({
    reasonKey: "failReasonStream",
    t: (k) => I18N.STR.en[k] || k,
    esc: (s) => String(s),
    testStream: true,
  });
  assert.match(out, /data-a="psettings"/);
  assert.ok(!out.includes('data-a="pretry"'));
});

test("the primary button's ring is visible on the red it sits on", () => {
  // The app's global ring is the brand red, which is red on red here.
  assert.match(css, /\.pl-fail-acts \.btn\.p:focus\{outline:2px solid #fff;outline-offset:2px;box-shadow:0 0 0 5px rgba\(8,8,10,\.9\)\}/);
  // The card focuses the button itself when it appears, and a programmatic
  // focus does not always match :focus-visible, so both selectors are needed.
  assert.match(css, /\.pl-fail-acts \.btn\.p:focus-visible\{/);
});

test("the app routes the card through the one template", () => {
  assert.match(main, /const card = \(typeof window !== "undefined" && window\.MivoFailCard\) \|\| null;/);
  assert.match(main, /reasonKey === "failReasonStream" && card/);
  assert.match(main, /\? card\.boxHtml\(\{/);
  assert.match(html, /<script src="fail-card\.js"><\/script>/);
});

// The card that never appeared: paintPlayerFail read `run?.filmStates`
// where no `run` exists in that scope, so a stream failure threw
// ReferenceError before the box was appended and he got a black window
// with no card and no reason (Pachat seq213-214). This runs the shipped
// function, not a grep of it: on the old code the failReasonStream call
// below throws and no box is ever appended.
function loadPaintPlayerFail(card) {
  const player = {
    classList: { _s: new Set(["show", "warming", "native-on"]),
      add(...c) { c.forEach((x) => this._s.add(x)); },
      remove(...c) { c.forEach((x) => this._s.delete(x)); },
      contains(c) { return this._s.has(c); } },
    children: [],
    prepend(x) { this.children.unshift(x); },
    appendChild(x) { this.children.push(x); },
    querySelector(sel) {
      return this.children.find((c) =>
        sel === ".pl-start" ? c.className === "pl-start"
        : c.id === "pl-fail") || null;
    },
  };
  const $ = (sel) => sel === "#player" ? player
    : sel === "#pl-fail" ? player.querySelector("#pl-fail")
    : sel === "#find-note" ? { setAttribute() {} } : null;
  const document = { createElement: () => ({
    id: "", className: "", innerHTML: "", style: {}, attrs: {},
    setAttribute(k, v) { this.attrs[k] = v; },
    querySelector: () => ({ focus() {} }),
  }) };
  globalThis.window = { MivoFailCard: card };
  const src = main.slice(main.indexOf("function paintPlayerFail("),
    main.indexOf("// A failure before the player"));
  const fn = new Function("$", "document", "diagPlay", "diagWork",
    "playerStill", "t", "esc", "ic", "playerFailState", "reportHuntGiveUp",
    `${src}\nreturn paintPlayerFail;`)(
    $, document, () => {}, () => "work", () => "",
    (k) => I18N.STR.en[k] || k, (s) => String(s), () => "", null, () => false);
  return { fn, player };
}

test("a stream failure paints a visible card carrying its reason", () => {
  const { fn, player } = loadPaintPlayerFail(F);
  assert.equal(fn({ id: "tt1", title: "Film" }, null, "failReasonStream",
    { origin: "cdn", code: "unknown",
      filmStates: { media: 0, empty: 0, wall: 6, dead: 1, unknown: 0 } }), true);
  const box = player.children.find((c) => c.id === "pl-fail");
  assert.ok(box, "the pl-fail box is appended, not thrown away");
  assert.match(box.innerHTML, /Could not play this title right now\./);
  assert.match(box.innerHTML,
    /The sites refused the request\. Mivo will try again in a few minutes\./,
    "the hunt's own counts name the reason on the card");
  assert.match(box.innerHTML, /data-a="pretry"/);
  assert.ok(player.classList.contains("error"));
  assert.ok(!player.classList.contains("native-on"),
    "the native picture must not cover the failure card");
});

test("a card-module failure still paints the generic card, never black", () => {
  const broken = { ...F,
    huntReasonKey() { throw new Error("boom"); },
    reasonKeyFor() { throw new Error("boom"); } };
  const { fn, player } = loadPaintPlayerFail(broken);
  assert.equal(fn({ id: "tt1", title: "Film" }, null, "failReasonStream",
    { origin: "cdn", code: "unknown" }), true);
  const box = player.children.find((c) => c.id === "pl-fail");
  assert.ok(box, "the pl-fail box is appended even when reason picking throws");
  assert.match(box.innerHTML,
    /The stream that was found could not be played\./);
});

test("the geometry dump carries node text and the gate asserts the card", () => {
  // Instinct seq214: a box that says nothing is barely better than
  // nothing, so the dump records text beside id/class/rect and the
  // native-live gate requires a pl-fail card with a non-zero rect and
  // non-empty text from a failure it forces itself. Seq222: the gate
  // searched dom.json for the node, but that walk stops at 120 nodes
  // and the card appended last fell past the cap while on screen; the
  // gate now reads the dump's fail field, which carried the text.
  const geometry = fs.readFileSync(
    path.join(__dirname, "../scripts/native-geometry.mjs"), "utf8");
  assert.match(geometry, /text: String\(el\.textContent \|\| ""\)/);
  assert.match(geometry, /fail: \(\(\) => \{ const b = document\.querySelector\('#pl-fail'\)/);
  const proof = fs.readFileSync(
    path.join(__dirname, "../scripts/native-live-proof.ps1"), "utf8");
  assert.match(proof, /fail-card: pl-fail rect=/);
  assert.match(proof, /\$failNode\.w -le 0 -or \$failNode\.h -le 0/);
  assert.match(proof, /\[string\]::IsNullOrWhiteSpace\(\[string\]\$failNode\.text\)/);
  assert.match(proof, /missing\.m3u8/);
  assert.match(proof, /\$failNode = \$failGeo\.fail/);
  assert.doesNotMatch(proof, /Where-Object \{ \$_\.id -eq "pl-fail" \}/,
    "the gate must not search the capped dom walk for the card");
  assert.doesNotMatch(main, /huntReasonKey\?\.\(run\?\.filmStates\)/,
    "the undefined-run expression must not come back");
});
