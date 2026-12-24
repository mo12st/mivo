// The film failure, in code. A walled host answers 403 and the hidden
// webview renders the challenge, but three things made that rescue a
// path wired to lose:
//
//   1. The webview may take 14s and the search budget was 3.5-8s, so the
//      provider was counted failed before the rescue could answer.
//   2. The host set remembered every host for the whole app run, so a
//      host that spent its one shot at 21:04 could not try again until
//      he restarted the app: the first film failed slowly, every film
//      after it failed instantly.
//   3. A cookie gate that still answered 403 after the cookie was sent
//      returned "HTTP 403" without trying the webview at all.
//
// 1 is JS (budget), 2 and 3 are Rust (lib.rs). The Rust half is asserted
// by reading the source here: this sandbox has no cargo, so those edits
// are not compiled by this suite.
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

test("the attempt that can enter the webview gets a budget past it", () => {
  // 14s webview + 4s margin, and it stays inside the 20s hard ceiling.
  const walled = ORCH.searchBudgetMs({ baseMs: 3500, ceilingMs: 8000,
    elapsedMs: 6000, found: 0, webview: true });
  assert.ok(walled >= ORCH.WEBVIEW_BUDGET_MS + ORCH.WEBVIEW_MARGIN_MS,
    `walled budget ${walled} must cover the webview`);
  assert.ok(walled <= 20000);
  // Without a webview the ceiling is exactly what it was.
  assert.equal(ORCH.searchBudgetMs({ baseMs: 3500, ceilingMs: 8000,
    elapsedMs: 6000, found: 0 }), 8000);
  // A fast host still answers in its own time: this is a ceiling.
  assert.equal(ORCH.searchBudgetMs({ baseMs: 3500, ceilingMs: 8000,
    elapsedMs: 0, found: 0, webview: true }), 3500);
  // Once something is found, the budget collapses to base either way.
  assert.equal(ORCH.searchBudgetMs({ baseMs: 3500, ceilingMs: 8000,
    elapsedMs: 6000, found: 3, webview: true }), 3500);
});

test("only the first search per provider pays for the webview", () => {
  // Curated providers: the flag starts true and is cleared after the
  // first call, so the second query does not hold the hunt open.
  assert.match(main, /let wallShot = true;/);
  assert.match(main, /searchBudget\(wallShot\)/);
  assert.match(main, /\n        wallShot = false;\n/);
  // Extension sources: same rule, per extension.
  assert.match(main, /let extWallShot = true;/);
  assert.match(main, /webview: extWallShot/);
  assert.match(main, /\n          extWallShot = false;\n/);
  // The webview budget is not a number invented in main.js: it comes
  // from the one place that also states the webview's own cost.
  assert.match(main, /webview: \!\!webview/);
});

test("a walled host gets its webview shot back after ten minutes", () => {
  assert.match(rust, /const BROWSER_FETCH_HOST_TTL: std::time::Duration =\s*\n\s*std::time::Duration::from_secs\(600\)/);
  assert.match(rust, /fn host_attempt_allowed\(/);
  assert.match(rust, /fn a_walled_host_gets_its_webview_shot_back_after_ten_minutes\(\)/);
  // The host memory is a map with a time per host, not a bare set that
  // lives for the whole app run.
  assert.doesNotMatch(rust, /BROWSER_FETCH_HOSTS: Mutex<Option<std::collections::HashSet<String>>>/);
  assert.match(rust, /HashMap<String, std::time::Instant>/);
  // One attempt per host per TTL, and the rule prunes as it checks.
  assert.match(rust, /if !host_attempt_allowed\(map, &host, std::time::Instant::now\(\)\)/);
  assert.match(rust, /map\.retain\(\|_, t\| now\.saturating_duration_since\(\*t\) < BROWSER_FETCH_HOST_TTL\)/);
});

test("a cookie gate that still answers 403 tries the webview", () => {
  // The second CookieGate arm is the one that used to return "HTTP 403"
  // outright; it must call browser_fetch_html first.
  const arm = rust.match(/Err\(FetchPageError::CookieGate\) => \{([\s\S]*?)\n            \}/);
  assert.ok(arm, "the final CookieGate arm exists");
  // The budget is the gate's own constant (8s since the queue landed),
  // not a number written into the call.
  assert.match(arm[1], /browser_fetch_html\(url, BROWSER_RENDER_BUDGET_MS\)/);
  assert.match(arm[1], /return Err\("HTTP 403"\.to_string\(\)\)/);
  // The first retry with the captured cookie is untouched.
  assert.match(rust, /Err\(FetchPageError::CookieGate\) if !cookie_retried => \{\s*\n\s*cookie_retried = true;/);
});
