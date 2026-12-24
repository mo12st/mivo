# MIVO Regression Testing Architecture

Required by `.agents/skills/mivo-engineering-guardian/SKILL.md`.
Built on the existing stack — no new framework. Desktop is Tauri 2 +
Rust core + vanilla JS; tests are Node's built-in runner for JS and
`cargo test` for Rust, already gated in CI.

## What exists today (verified at v1.8.109)

| Layer | Mechanism | Command |
|---|---|---|
| JS unit/behavioural | `node --test "tests/*.test.js"` (152 files) | `cd mivo-desktop && npm test` |
| Rust unit | `cargo test` | `cargo test --manifest-path mivo-desktop/src-tauri/Cargo.toml` |
| Build gate | `prebuild` script = `npm test && cargo test …` | runs inside Windows CI before packaging |
| CI | `.github/workflows/mivo-desktop-windows.yml` on `mivo-desktop/**` pushes | GitHub Actions |
| Android | emulator screens workflow + owner frame | `.github/workflows/mira-screens.yml` |

Honest limits: many JS tests are text/wiring assertions (weak proof);
there is no WebView2/UI smoke test in CI and no live-playback CI.
Playback/UI truth is the owner's PC log and mid-playback frame.
UNKNOWN is not PASS.

## Test layers and where new tests go

1. **Unit** — pure logic in `orchestrator.js`, `playback-rules.js`,
   `ranking.js`, `storage.js`, `library-sync.js`, `similar.js`,
   `artwork.js`. New pure logic must land in a testable module, not
   inline in `main.js`, with unit tests in `mivo-desktop/tests/`.
2. **Integration** — `tests/integration.test.js` style: hunt → ranking →
   candidate selection, subtitle merge, deadline/TTFF path, storage
   safe-write, sync tombstones.
3. **UI/wiring** — source-level assertions that controls exist, are
   wired, and obey product rules (no source names, one Back, quality
   picker visible). Keep CRLF-safe: normalize line endings when reading
   source files (Windows checkout).
4. **Critical workflow** — named regression tests per workflow below;
   each fixed bug adds a test that fails without the fix, named for the
   defect (existing pattern: `season-part-name.test.js`,
   `next-batch-medium-defects.test.js`, `v1.8.x` batch files).
5. **Build/type checks** — `prebuild` gate (JS + Rust) in CI; a red
   gate blocks packaging. Local Rust may be unavailable; then Rust is
   CI-verified only and the report must say so.

## Critical workflows (priority order)

Startup · Home · Search · Details · Seasons/episodes/derived works ·
Repository management · Source discovery · Stream extraction ·
Playback (six rules) · Audio/subtitles · History · Continue Watching ·
Favorites/library · Caching/storage · Settings/themes · Updates.

For each, `FEATURE_HEALTH_REGISTRY.md` names files, risks, coverage,
and the verification procedure. A change touching a workflow runs that
workflow's tests plus the full suite.

## Mandatory commands

```sh
# Baseline before changes, and full check after (JS):
cd mivo-desktop && npm test

# Rust (local if cargo exists; otherwise CI prebuild is the gate):
cargo test --manifest-path mivo-desktop/src-tauri/Cargo.toml

# One-command local regression check (JS suite + guardian doc checks):
scripts/regression-check.sh
```

## Rules

- Baseline first: record pass/fail counts before modifying; pre-existing
  failures are reported separately, never silently absorbed.
- Every fixed bug → regression test that fails on the old code.
- Never delete, skip, or weaken a test to go green. If a test is wrong,
  justify the change in the completion report.
- New version/batch tests must actually be picked up by the
  `tests/*.test.js` glob — verify the count changed.
- Tests must not require network, credentials, or signed URLs; live
  provider checks are manual evidence, labelled as such.
- A green suite is necessary, never sufficient: the completion report
  states what remains unproven (owner-PC proof, Rust-in-CI, UI smoke).

## Automated vs manual enforcement (honest)

Automated today: JS suite + Rust tests via `prebuild` inside the
Windows CI workflow; packaging cannot proceed on a red gate.
Not automated: branch protection / required checks, pre-commit hooks,
UI smoke, live playback, registry freshness. Those are manual protocol
steps until the owner approves CI/workflow changes (workflow files
cannot be snapshot-pushed; they are edited via the GitHub web editor).
Do not claim enforcement that is only documented.
