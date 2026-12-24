// The browser challenge gate, both properties at once.
//
// Two rewrites of this gate existed a week apart. One gave a host another
// chance after a ten-minute TTL but had no queue: a second caller found
// the single render slot busy and failed on the spot, losing its one
// attempt to whoever happened to be rendering. The other had a single
// slot and a queue but cut the render budget to 8s on a host set with no
// notion of time, so a host that failed never got another chance until
// the app restarted.
//
// Neither property may be bought by weakening the other:
//   * a host that failed gets another chance after the TTL, and
//   * only one browser renders at a time, with the others waiting for it
//     rather than failing.
//
// The budget is decided against his one-second start target, not against
// the queue: 8s to render, and the search budget must still cover a whole
// render plus a margin or the rescue lands after the provider was counted
// failed.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const ORCH = require(path.join(root, "src", "orchestrator.js"));
const main = fs.readFileSync(path.join(root, "src", "main.js"), "utf8")
  .replace(/\r\n/g, "\n");
const rust = fs.readFileSync(path.join(root, "src-tauri", "src", "lib.rs"),
  "utf8").replace(/\r\n/g, "\n");

test("only one render at a time, and a second caller waits for it", () => {
  // The old behaviour failed the second caller outright. That string is
  // gone from the gate: a caller now waits for the slot.
  assert.equal(/browser fetch busy/.test(rust), false,
    "the slot no longer fails a caller on the spot");
  assert.match(rust, /const BROWSER_SLOT_WAIT_MS: u64 = 12_000;/);
  assert.match(rust, /async fn acquire_browser_slot\(\) -> Option<BrowserSlot>/);
  assert.match(rust, /fn slot_decision\(busy: bool, waited_ms: u64\) -> SlotDecision/);
  // The slot is taken only when the decision says so, under one lock.
  assert.match(rust, /SlotDecision::Acquired => \{\s*\n\s*\*busy = Some\(true\);\s*\n\s*return Some\(BrowserSlot\);/);
});

test("the slot is given back on drop, so it cannot wedge the app", () => {
  assert.match(rust, /struct BrowserSlot;/);
  assert.match(rust, /impl Drop for BrowserSlot \{\s*\n\s*fn drop\(&mut self\) \{\s*\n\s*\*BROWSER_FETCH_BUSY\.lock\(\)\.unwrap\(\) = Some\(false\);/);
  // And the old explicit clear after the render is gone, so there is
  // exactly one place that releases it.
  assert.equal(/\*BROWSER_FETCH_BUSY\.lock\(\)\.unwrap\(\) = Some\(false\);\s*\n\s*match &out/
    .test(rust), false, "release happens in Drop, not after the await");
});

test("a host that failed still gets another chance after the TTL", () => {
  // The property the other rewrite lost. Both halves have to be present:
  // the TTL and the pruning check that uses it.
  assert.match(rust, /const BROWSER_FETCH_HOST_TTL: std::time::Duration =\s*\n\s*std::time::Duration::from_secs\(600\)/);
  assert.match(rust, /fn host_attempt_allowed\(/);
  assert.match(rust, /if !host_attempt_allowed\(map, &host, std::time::Instant::now\(\)\)/);
  // The host gate runs before the slot is taken, so a host that has
  // already spent its attempt never holds the slot away from another.
  const hostGate = rust.indexOf("if !host_attempt_allowed(map, &host");
  const slot = rust.indexOf("let _slot = match acquire_browser_slot()");
  assert.ok(hostGate > 0 && slot > hostGate,
    "the host gate must come first, the slot second");
});

test("the render budget is 8s and the search budget still covers it", () => {
  assert.match(rust, /const BROWSER_RENDER_BUDGET_MS: u64 = 8_000;/);
  assert.equal(/browser_fetch_html\(url, 14000\)/.test(rust), false,
    "no call site still asks for the old fourteen seconds");
  assert.equal((rust.match(/browser_fetch_html\(url, BROWSER_RENDER_BUDGET_MS\)/g) || []).length, 3,
    "every challenge call site uses the budget constant");
  // The rescue must fit inside the search budget or it lands too late.
  assert.equal(ORCH.WEBVIEW_BUDGET_MS, 8000);
  const ceiling = ORCH.searchBudgetMs({ baseMs: 3500, ceilingMs: 8000,
    elapsedMs: 6000, found: 0, webview: true });
  assert.ok(ceiling >= ORCH.WEBVIEW_BUDGET_MS + ORCH.WEBVIEW_MARGIN_MS,
    `search ceiling ${ceiling} must cover one render plus margin`);
  assert.ok(ceiling < 20000, "and stay inside the hard cap");
});
