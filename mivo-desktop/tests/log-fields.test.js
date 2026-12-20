"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { formatLogLine } = require("../src/orchestrator.js");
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
