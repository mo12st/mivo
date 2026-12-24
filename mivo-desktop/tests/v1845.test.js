// v1.8.45: the player offers the dubs a title actually has.
//
// Up (2009) showed "Original audio" and nothing else while its subtitle
// list carried German and Italian. Mechanism: the Audio/Dubbing list is
// built from the candidates the hunt FOUND (availableAudioKinds over
// audioKindOf), and the dub queries used to ride at the end of each
// provider's background query list - behind `seenPages >= 5`, behind
// "only the top three providers once a stream exists", and never run at
// all for a provider that had already opened its pages. With the hunt
// stopping its foreground at the first stream, a dub was found by luck
// or not at all, and the panel's on-demand dub hunt could only be
// started by clicking a dub row that was already found.
//
// Fix: dub queries become their own list (huntQueryPlan().dub) and run
// in their own bounded pass (huntDubs) with their own budget, waiting
// for the same buffer cushion as the enrichment gate, publishing into
// the live candidate list so a late find appears without a restart; and
// the panel gets one honest action when the list has no dub.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const O = require("../src/orchestrator.js");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");
const i18n = read("src/i18n.js");

// ---------- the query list ----------
test("Arabic dub queries are the words Arabic sites actually use", () => {
  const q = O.dubQueries({ title: "Up", lang: "ar" });
  assert.deepEqual(q, ["Up مدبلج", "Up دبلجة", "Up مدبلجة"]);
});

test("another language gets its own dub word, an unknown one a plain one", () => {
  assert.deepEqual(O.dubQueries({ title: "Up", lang: "en" }), ["Up dubbed"]);
  assert.deepEqual(O.dubQueries({ title: "Up", lang: "tr" }), ["Up dublaj"]);
  assert.deepEqual(O.dubQueries({ title: "Up", lang: "xx" }), ["Up xx dub"]);
});

test("no title, no queries; never more than three", () => {
  assert.deepEqual(O.dubQueries({}), []);
  assert.deepEqual(O.dubQueries({ title: "   " }), []);
  assert.deepEqual(O.dubQueries({ title: "Up", lang: "ar", extra: true }).length, 3);
  // Whitespace in the title never produces a doubled space.
  assert.deepEqual(O.dubQueries({ title: " Up  ", lang: "en" }), ["Up dubbed"]);
});

// ---------- the hunt's query plan ----------
test("dub queries leave the background list and get their own field", () => {
  const plan = O.huntQueryPlan(["up", "up 2009"], ["up مدبلج"], null);
  assert.deepEqual(plan.foreground, ["up", "up 2009"]);
  assert.deepEqual(plan.background, []);
  assert.deepEqual(plan.dub, ["up مدبلج"]);
  // A provider's background work can no longer spend its budget on dubs.
  const plan2 = O.huntQueryPlan(["a", "b", "c"], ["a مدبلج"], null);
  assert.deepEqual(plan2.background, ["c"]);
  assert.deepEqual(plan2.dub, ["a مدبلج"]);
});

test("a dub chosen in settings still leads the foreground, as before", () => {
  const plan = O.huntQueryPlan(["up"], ["up مدبلج", "up دبلجة"], "ar");
  assert.equal(plan.foreground[0], "up مدبلج");
  assert.deepEqual(plan.dub, ["up مدبلج", "up دبلجة"]);
});

// ---------- the pass itself ----------
test("the dub pass has its own budget, its own queries and no page cap", () => {
  const at = main.indexOf("function huntDubs(item, episode, opts = {})");
  const pass = main.slice(at, main.indexOf("function publishDubs(item, episode, dubs)"));
  assert.ok(pass.length > 2000, "huntDubs slice failed");
  assert.ok(pass.includes("ORCH.dubQueries({ title: item.title, lang })"),
    "the pass does not use the shared query list");
  assert.ok(pass.includes("const cap = Math.max(15000, Math.min(45000,"),
    "the pass has no own deadline");
  // It must not inherit the main hunt's per-provider page budget.
  assert.ok(!pass.includes("seenPages"), "the pass is gated by the hunt's page count");
  // It must not compete with the stream that is playing.
  assert.ok(pass.includes("playbackBufferCushion()"),
    "the pass does not wait for the buffer cushion");
  assert.ok(pass.includes("await cushionWait()"),
    "the cushion is not actually awaited before requests");
});

test("a late dub find is published into the live list, not a second one", () => {
  const at = main.indexOf("function publishDubs(item, episode, dubs)");
  const pub = main.slice(at, at + 1200);
  assert.ok(pub.includes("candidateCache.set(key,"), "the find is not cached");
  assert.ok(pub.includes("persistCandidates(key, merged)"), "the find is not persisted");
  assert.ok(pub.includes("adoptCandidateList(merged)"),
    "the playing session never sees the new dub");
  assert.ok(pub.includes("refreshAudioPanel?.()"), "the panel is not repainted");
  // Only dubs are published: re-finding the original is not a dub
  // result. Behaviour, not the exact line: a candidate counts when the
  // label says dub OR the source itself names an audio language, which
  // is the source declaring a dub version.
  const dubFilter = (main.match(/const dubs = out\.filter\([\s\S]{0,240}?\);/)
    || [""])[0];
  assert.ok(dubFilter.includes("audioKind(c)"), "the label rule is gone");
  assert.ok(dubFilter.includes("audioLang"), "a declared audio language is ignored");
  assert.ok(!/out\.filter\(\(c\) => true\)/.test(main), "everything is not a dub");
  // Behaviour: hunting Arabic must not publish an English audio track,
  // and an unknown language is not a dub at all.
  const dubPick = new Function("audioKind", "dubMatch", "run", "out",
    "return " + (main.match(/const dubs = out\.filter\(\(c\) => \{[\s\S]*?\}\);/)
      || ["null"])[0].replace("const dubs = ", "").replace(/;$/, "") + ";");
  const en = { audioLang: "en", name: "Film English audio" };
  const none = { name: "Film" };
  const ar = { audioLang: "ar", name: "Film Arabic dub" };
  assert.deepEqual(dubPick(() => "original", () => false, { lang: "ar" }, [en]),
    [], "an English track is not an Arabic dub");
  assert.deepEqual(dubPick(() => "original", () => false, { lang: "ar" }, [none]),
    [], "an unknown language is not a dub");
  assert.deepEqual(dubPick(() => "original", () => false, { lang: "ar" }, [ar]),
    [ar], "an Arabic track is offered");
});

test("the panel offers one honest action, with a state and an empty line", () => {
  assert.ok(main.includes('data-a="dubsearch"'), "no dub-search action in the panel");
  assert.ok(main.includes("startDubPass(true)"), "the action is not wired");
  assert.ok(main.includes("dubPass?.running ? `<p class=\"src-note\">${t(\"dubSearching\")}"),
    "no running state");
  assert.ok(main.includes("!dubPass.found"), "no empty state");
  // The pass also runs by itself once per playback when nothing is on offer.
  assert.ok(main.includes("if (kinds.length === 1 && !hlsMulti && !dubAutoTried && !dubPass)"),
    "the pass does not start on its own");
  // Still delayed past the first frame, now through the player's
  // timer bag so closing within the window cancels the pass
  // instead of hunting dubs for a title nobody is watching.
  assert.ok(main.includes("after(2500, () => {"),
    "the auto start is not delayed past the first frame");
  assert.ok(main.includes("document.body.contains(video) && playCtx?.item && !dubPass"),
    "the auto start is not liveness-guarded");
});

test("every new panel string exists in both languages", () => {
  for (const key of ["dubSearch", "dubSearchHint", "dubSearching", "dubNone"]) {
    const hits = [...i18n.matchAll(new RegExp(`${key}:"`, "g"))];
    assert.ok(hits.length >= 2, `${key} missing from one language`);
  }
});

test("orchestrator exports the v1.8.63 helpers", () => {
  assert.equal(typeof O.dubQueries, "function");
});
