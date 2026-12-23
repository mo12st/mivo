// akwam is the one host the v1.8.103 order excludes that his «ماشي»
// (2026-12-24) opened for the DUB path only. Three gates hold that
// narrow, and each is proven here by running the real source:
//
//   1. main.js asks for it from exactly one place, inside the dub pass,
//      and only when the dub language is Arabic;
//   2. the Rust command refuses every provider name but akwam, before
//      any fetch;
//   3. the stream it returns only passes the exclusion for the akwam
//      dub shape (akwam name, akwam CDN mp4, akwam watch page referer).
//
// The subtitle-default check is limited to the marked Akwam dub; other
// providers retain their existing automatic subtitle behavior.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const main = fs.readFileSync(path.join(root, "src", "main.js"), "utf8")
  .replace(/\r\n/g, "\n");
const rust = fs.readFileSync(path.join(root, "src-tauri", "src", "lib.rs"), "utf8")
  .replace(/\r\n/g, "\n");

const START = "    // akwam (his «ماشي», 2026-12-24)";
const END = "    // Arabic dubs mostly live in the repository plugins";

function akwamBlock() {
  const a = main.indexOf(START);
  assert.ok(a > 0, "the akwam dub job is gone from huntDubs");
  const b = main.indexOf(END, a);
  assert.ok(b > a, "the akwam job lost its end marker");
  return main.slice(a, b);
}

// The job runs against stubs: a fake invoke, a fake candidate builder and
// the same over()/out the real hunt uses, so what is asserted is the real
// source text executing, not a description of it.
async function runJob({ lang, invokeImpl, out = [] }) {
  const body = akwamBlock();
  const src = `(async function(ctx){
    const { invoke, withTimeout, settings, item, push, directCandidate,
      over, out, logEvent, lang } = ctx;
${body}
    return out;
  })`;
  const fn = new Function("return " + src)();
  return fn({
    lang,
    invoke: invokeImpl,
    withTimeout: (p) => p,
    settings: { sourceTimeoutSec: 5 },
    item: { title: "Hotel Transylvania 2" },
    push: (c) => { if (c && c.url) out.push(c); },
    directCandidate: (l, extra) => ({ url: l.url, kind: "direct", ...extra }),
    over: () => false,
    out,
    logEvent: () => {},
  });
}

const okStream = () => ({
  url: "https://s202d1.dl365s.com/download/1/ab/x.mp4",
  kind: "direct",
  provider: "Akwam",
  name: "Akwam · دبلجة",
  audioLang: "ar",
  dubOnly: true,
  referer: "https://akwam.ss/watch/1/2/x",
});

test("the dub pass is the only caller of dub_source_search, and it asks for akwam only", () => {
  const calls = main.split('invoke("dub_source_search"').length - 1;
  assert.equal(calls, 1, "dub_source_search must have exactly one call site");
  const block = akwamBlock();
  assert.match(block, /provider:\s*"akwam"/);
  // The call lives inside huntDubs, after the curated lanes.
  const dubStart = main.indexOf("function huntDubs(");
  const at = main.indexOf('invoke("dub_source_search"');
  assert.ok(at > dubStart, "the akwam call must sit inside the dub pass");
});

test("an Arabic dub request reaches akwam and tags the candidate as Arabic dub audio", async () => {
  const seen = [];
  const out = await runJob({
    lang: "ar",
    invokeImpl: async (cmd, args) => { seen.push({ cmd, args }); return [okStream()]; },
  });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].cmd, "dub_source_search");
  assert.deepEqual(seen[0].args, { provider: "akwam", query: "Hotel Transylvania 2" });
  assert.equal(out.length, 1);
  assert.equal(out[0].audioLang, "ar", "the dub must be tagged Arabic audio");
  assert.equal(out[0].dubOnly, true);
  assert.equal(out[0].label, "Akwam");
  assert.equal(out[0].sourceLang, "ar");
  // akwam's CDN omits the intermediate certificate, so this stream is
  // played straight from the CDN instead of through the strict proxy.
  assert.equal(out[0].noProxy, true);
  assert.match(out[0].url, /^https:\/\/s\d+d\d+\.dl365s\.com\/download\//);
});

test("akwam is asked by its Arabic name first, and stops at the first hit", async () => {
  const seen = [];
  const body = akwamBlock();
  const src = `(async function(ctx){
    const { invoke, withTimeout, settings, item, push, directCandidate,
      over, out, logEvent, lang } = ctx;
${body}
    return out;
  })`;
  const fn = new Function("return " + src)();
  const out = [];
  await fn({
    lang: "ar",
    invoke: async (cmd, args) => {
      seen.push(args.query);
      return args.query === "فندق ترانسلفانيا 2" ? [okStream()] : [];
    },
    withTimeout: (p) => p,
    settings: { sourceTimeoutSec: 5 },
    item: { title: "Hotel Transylvania 2", ar_title: "فندق ترانسلفانيا 2" },
    push: (c) => { if (c && c.url) out.push(c); },
    directCandidate: (l, extra) => ({ url: l.url, kind: "direct", ...extra }),
    over: () => false,
    out,
    logEvent: () => {},
  });
  assert.deepEqual(seen, ["فندق ترانسلفانيا 2"], "the Arabic name must be the first query");
  assert.equal(out.length, 1);
});

test("a non-Arabic dub request never touches akwam", async () => {
  let called = 0;
  const out = await runJob({
    lang: "en",
    invokeImpl: async () => { called += 1; return [okStream()]; },
  });
  assert.equal(called, 0, "akwam must not be asked for an English dub");
  assert.equal(out.length, 0);
});

test("akwam having no dub is a quiet miss, not a throw", async () => {
  const out = await runJob({
    lang: "ar",
    invokeImpl: async () => { throw new Error("no dub source for that provider"); },
  });
  assert.equal(out.length, 0);
});

test("the Rust gate refuses every provider but akwam, before any fetch", () => {
  const gate = rust.match(/fn dub_source_provider_ok\(provider: &str\) -> bool \{([\s\S]*?)\n\}/);
  assert.ok(gate, "dub_source_provider_ok is gone");
  assert.match(gate[1], /eq_ignore_ascii_case\("akwam"\)/);
  const cmd = rust.match(/async fn dub_source_search\([\s\S]*?\n\}/);
  assert.ok(cmd, "dub_source_search is gone");
  assert.match(cmd[0], /if !dub_source_provider_ok\(&provider\)/,
    "the command must run the gate before it fetches");
  assert.match(cmd[0], /akwam_dub_streams\(&query\)/);
  // And the exclusion itself still holds for everything else.
  assert.match(rust, /pub\(crate\) fn excluded_stream[\s\S]{0,400}excluded_source_name\(&st\.provider\)/);
});

test("only the akwam dub shape passes the exclusion, and the per-title gate is akwam's own name", () => {
  const shape = rust.match(/pub\(crate\) fn akwam_dub_shape[\s\S]*?\n\}/);
  assert.ok(shape, "akwam_dub_shape is gone");
  assert.match(shape[0], /st\.dub_only/);
  assert.match(shape[0], /eq_ignore_ascii_case\("akwam"\)/);
  assert.match(shape[0], /ends_with\("dl365s\.com"\)/);
  assert.match(shape[0], /contains\("akwam\."\)/);
  const name = rust.match(/fn akwam_dubbed_name[\s\S]*?\n\}/);
  assert.ok(name, "akwam_dubbed_name is gone");
  assert.match(name[0], /مدبلج/);
});

function runAutoSubtitleMaybe(candidate) {
  const probe = main.indexOf("async function probeSubs()");
  assert.ok(probe > 0);
  const start = main.indexOf("    const maybeAutoLoad = () => {", probe);
  const end = main.indexOf("    const entry = discoverSubtitles", start);
  assert.ok(start > probe && end > start, "probeSubs auto-load block is missing");
  const autoLoadSource = main.slice(start, end);
  const calls = { loaded: [], chosen: [], logs: [] };
  const maybeAutoLoad = new Function("ctx", `
    const { loadedSubLang, settings, currentAudioKind, currentCandidate,
      phaseLog, subOptionsNow, chooseSubOption, loadSub } = ctx;
    ${autoLoadSource}
    return maybeAutoLoad;
  `)({
    loadedSubLang: null,
    settings: { subLang: "ar" },
    currentAudioKind: () => "ar",
    currentCandidate: () => candidate,
    phaseLog: (message) => calls.logs.push(message),
    subOptionsNow: () => [{ lang: "ar", origin: "file" }],
    chooseSubOption: (option) => calls.chosen.push(option),
    loadSub: (lang) => calls.loaded.push(lang),
  });
  maybeAutoLoad();
  return calls;
}

test("only the marked Akwam dub skips same-language subtitle auto-load", () => {
  const akwamDub = runAutoSubtitleMaybe({ source: "Akwam", dubOnly: true });
  assert.deepEqual(akwamDub.loaded, []);
  assert.equal(akwamDub.logs.length, 1);

  const otherProvider = runAutoSubtitleMaybe({ source: "Other", dubOnly: true });
  assert.deepEqual(otherProvider.loaded, ["ar"]);
  assert.equal(otherProvider.logs.length, 0);

  const ordinaryAkwam = runAutoSubtitleMaybe({ source: "Akwam", dubOnly: false });
  assert.deepEqual(ordinaryAkwam.loaded, ["ar"]);
  assert.equal(ordinaryAkwam.logs.length, 0);

  // Manual picking remains unaffected.
  assert.ok(main.includes("function chooseSubOption("));
});
