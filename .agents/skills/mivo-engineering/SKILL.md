---
name: mivo-engineering
description: Mivo Desktop engineering conventions — Tauri 2 + Rust core + vanilla JS, provider/extractor model, own-player-only playback, low-end hardware budget, testing and release rules.
---

# Mivo engineering

- Desktop: `mivo-desktop/` (Tauri 2, Rust `src-tauri/src/lib.rs`,
  vanilla JS `src/main.js`, pure logic in `src/orchestrator.js`).
  Pure, testable logic belongs in orchestrator.js (UMD, Node-tested);
  main.js wires DOM/Tauri invokes. Do not rewrite main.js wholesale.
- Playback: Mivo's own player only. Provider -> extractor -> direct
  link, or fail honestly. Never an embed/server player. Trailers are
  the one exception: normal YouTube player in its own window.
- CloudStream .cs3 plugins are Android DEX and never execute on
  desktop. Integration = native adapters + generic PC engine +
  extractor registry, with honest per-extension compatibility
  classes. Never count metadata-only extensions as working.
- Hardware: Core 2 Duo, 8 GB RAM. Transform/opacity animation only,
  no blur/glass, bounded concurrency, progressive discovery —
  playback never waits for unrelated providers.
- Settings are localStorage-only by design (Rust settings sync
  caused the startup-crash saga; do not reintroduce). Google
  refresh token lives in Windows Credential Manager via Rust;
  tokens never reach the frontend or logs. Never log signed URLs,
  cookies, or credentials (host-only diagnostics).
- Security: SSRF/redirect guards on every reqwest client, updater
  host allowlist + artifact SHA-256, settings import type-validated
  and credential-stripped. Do not weaken for provider coverage.
- No fake data: no invented ratings/cast/dubbings/match, no dead
  controls, honest empty states. No source names on ordinary
  surfaces. No mini player (removed at the owner's request).
- Every desktop release bumps version in package.json,
  src-tauri/Cargo.toml, src-tauri/tauri.conf.json. `prebuild` gates
  packaging on `npm test && cargo test`. Tests must normalize CRLF
  when reading source files (Windows checkout).
- Verify before claiming: JS tests locally, Rust via CI prebuild,
  playback/UI only proven on the owner's PC. State limits plainly.
