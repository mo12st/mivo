"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { formatLogLine, classifyExtractFailure } = require("../src/orchestrator.js");
const fields = ["message=", "provider=", "host=", "status=", "code=", "reason=", "work=", "ep=", "ms="];

test("empty app_log line gains exact fields", () => {
  const line = formatLogLine("");
  for (const f of fields) assert.ok(line.includes(f), line);
  assert.match(line, /reason=empty-message/);
});

test("hunt failure carries provider host status code reason work ep timing, query stripped", () => {
  const line = formatLogLine("hunt-provider state=no-links", {
    provider: "SFlix", url: "https://sflix.example/watch/got?token=secret&x=1",
    error: new Error("HTTP 404"), reason: "no-links",
    work: "tt0944947", ep: "S1E1", ms: 8123,
  });
  for (const f of fields) assert.ok(line.includes(f), line);
  assert.match(line, /provider=SFlix/);
  assert.match(line, /host=sflix\.example\/watch\/got/);
  assert.match(line, /status=404 code=http-404 reason=no-links/);
  assert.ok(!line.includes("secret") && !line.includes("token="));
});

test("399 empty lines before, zero missing-field lines after", () => {
  const before = Array.from({ length: 399 }, () => "app_log");
  const after = before.map(() => formatLogLine(""));
  const missing = (lines) => lines.filter((l) => fields.some((f) => !l.includes(f))).length;
  assert.strictEqual(missing(before), 399);
  assert.strictEqual(missing(after), 0);
});

test("main and Rust route through field formatter", () => {
  const main = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8");
  const rust = fs.readFileSync(path.join(__dirname, "../src-tauri/src/lib.rs"), "utf8");
  assert.match(main, /formatLogLine\(msg, fields\)/);
  assert.match(main, /hunt-provider[\s\S]*provider: prov\.internalName/);
  assert.match(rust, /reason=empty-message/);
});

test("every extraction failure classifies status code reason", () => {
  assert.deepStrictEqual(
    classifyExtractFailure({ error: new Error("Server responded with 403") }),
    { status: "403", code: "http-403", reason: "http-403" });
  assert.deepStrictEqual(
    classifyExtractFailure({ error: "code=no-direct-stream reason=no-direct-stream No direct stream found on this server" }),
    { status: "-", code: "no-direct-stream", reason: "no-direct-stream" });
  assert.deepStrictEqual(
    classifyExtractFailure({ links: null, elapsedMs: 9000, budgetMs: 9000 }),
    { status: "-", code: "timeout", reason: "timeout" });
  assert.deepStrictEqual(
    classifyExtractFailure({ links: [{ kind: "embed" }] }),
    { status: "-", code: "embed-only", reason: "embed-only" });
  assert.deepStrictEqual(
    classifyExtractFailure({ links: [] }),
    { status: "-", code: "no-links", reason: "no-links" });
  assert.deepStrictEqual(
    classifyExtractFailure({ error: new Error("No player found on page") }),
    { status: "-", code: "no-player-on-page", reason: "no-player-on-page" });
});

test("extract-fail line carries all fields, query stripped, provider tokenized", () => {
  const c = classifyExtractFailure({ error: new Error("HTTP 404") });
  const line = formatLogLine("extract-fail provider=HiAnime", {
    provider: "Hi Anime", url: "https://hianime.example/watch/overgeared?token=secret&ep=1",
    ...c, work: "overgeared", ep: "S1E1", ms: 4321,
  });
  for (const f of fields) assert.ok(line.includes(f), line);
  assert.match(line, /provider=Hi-Anime host=hianime\.example\/watch\/overgeared status=404 code=http-404 reason=http-404 work=overgeared ep=S1E1 ms=4321/);
  assert.ok(!line.includes("secret") && !line.includes("token="));
});

test("all extraction paths in main.js log the failure, none swallow it", () => {
  const main = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8")
    .replace(/\r\n/g, "\n");
  const calls = main.match(/logExtractFail\(/g) || [];
  // helper definition + extractEmbed + embed servers + no-tmdb-id
  // + provider_links + provider_links_ext + dub collectLinks
  // + extractDirect
  assert.ok(calls.length >= 8, `logExtractFail calls=${calls.length}`);
  assert.ok(!/catch \{ \/\* extraction failed/.test(main));
  const rust = fs.readFileSync(path.join(__dirname, "../src-tauri/src/lib.rs"), "utf8");
  assert.match(rust, /code=no-direct-stream reason=no-direct-stream/);
});

test("extract lines mirror to crash.log phaseLog, not ring only", () => {
  const main = require("node:fs").readFileSync(
    require("node:path").join(__dirname, "..", "src", "main.js"), "utf8");
  assert.ok(main.includes("phaseLog(msg, fields)"));
  assert.ok(main.includes("function logExtractOk"));
  assert.ok(main.includes('phaseLog(`hunt-provider provider='));
  assert.ok(main.includes('recordPlaybackMetric("no-source")'));
});

test("diag-play mirrors to crash.log, not ring only", () => {
  const main = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8");
  assert.match(main, /const diagPlay = \(msg, fields\) => \{ logEvent\(msg, fields\); phaseLog\(msg, fields\); \}/);
  assert.match(main, /diagPlay\(`diag-play result=fail/);
  assert.match(main, /diagPlay\(`diag-play result=first-frame/);
  assert.ok(!main.includes("logEvent(`diag-play"));
});

test("proxy rejects non-media JSON instead of delivering 206", () => {
  const rust = fs.readFileSync(path.join(__dirname, "../src-tauri/src/lib.rs"), "utf8");
  assert.match(rust, /reason=non-media-body stage=proxy/);
  assert.match(rust, /content-type=\{\} bytes=\{\} code=\{cat\}/);
  assert.ok((rust.match(/return Ok\(\(502, headers, Vec::new\(\)\)\)/g) || []).length >= 3);
});
