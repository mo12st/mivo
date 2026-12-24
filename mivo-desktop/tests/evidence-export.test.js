// v1.8.75 — the evidence export.
//
// One on-demand action that carries the proof off the machine: the
// crops the watermark check wrote, plus the wait-time report. The rules
// that matter: it is on demand only, it reads what already exists, and
// it changes nothing about playback.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const O = require("../src/orchestrator.js");
const I18N = require("../src/i18n.js");
const main = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8");
const rust = fs.readFileSync(path.join(__dirname, "../src-tauri/src/lib.rs"), "utf8");

const records = [
  { verdict: "branded", stream: "Akwam", audio: "original", height: 720,
    crop: "data:image/png;base64,AAAA", corner: "TR", cluster: 9 },
  { verdict: "clean", stream: "HiAnime", audio: "original", height: 1080, crop: null },
];

test("the summary carries the wait numbers and the verdicts, not the crop bytes", () => {
  const out = O.evidenceExportSummary({ brandRecords: records,
    ttffSamples: [{ total: 2500 }, { total: 9000 }, { total: 12000 }], now: 7 });
  assert.equal(out.ttff.count, 3);
  assert.equal(out.ttff.underTarget, 1);
  assert.equal(out.ttff.overCeiling, 1);
  assert.equal(out.brand.judged, 2);
  assert.equal(out.brand.branded, 1);
  assert.equal(out.brand.clean, 1);
  assert.equal(out.brand.records[0].hasCrop, true);
  assert.equal(out.brand.records[0].crop, undefined, "crop bytes must not ride the summary");
});

test("an empty machine exports an empty summary, not a crash", () => {
  const out = O.evidenceExportSummary({});
  assert.equal(out.brand.judged, 0);
  assert.equal(out.ttff.count, 0);
});

test("the action exists in Settings and is the only caller", () => {
  assert.ok(main.includes('sBtn("set-export-evidence"'));
  assert.equal((main.match(/"set-export-evidence": async \(\) => \{/g) || []).length, 1);
  assert.equal((main.match(/invoke\("export_brand_evidence"/g) || []).length, 1);
});

test("it is on demand: nothing in the play path calls it", () => {
  const at = main.indexOf('invoke("export_brand_evidence"');
  const before = main.slice(Math.max(0, at - 4000), at);
  assert.ok(!/video\.addEventListener\("playing"/.test(before),
    "the export must not be reachable from the playing handler");
  assert.ok(!main.includes("setTimeout(() => invoke(\"export_brand_evidence\""));
});

test("the Rust side copies and writes a self-describing summary", () => {
  assert.ok(rust.includes("async fn export_brand_evidence(app: tauri::AppHandle, dest: String,"));
  assert.ok(rust.includes('join(format!("mivo-evidence-{stamp}"))'));
  assert.ok(rust.includes('out.join("summary.json")'));
  assert.ok(rust.includes('obj.insert("filesCopied"'));
  assert.ok(rust.includes("export_brand_evidence, render_heartbeat"),
    "the command is not registered in the invoke handler");
});

test("both languages have the row, the button and the outcome line", () => {
  for (const lang of ["en", "ar"]) {
    for (const key of ["exportEvidence", "exportEvidenceBody", "exportEvidenceFail"])
      assert.notEqual(I18N.t(lang, key), key, `${lang} is missing ${key}`);
    assert.equal(typeof I18N.t(lang, "exportEvidenceDone"), "function",
      `${lang} is missing exportEvidenceDone`);
  }
});
