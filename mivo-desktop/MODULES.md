# Splitting main.js

`src/main.js` is 14,294 lines, 322 top-level functions, 347 top-level
`const`s, 55 `invoke(...)` calls and 115 distinct DOM ids, all in one
scope. This is the extraction plan: what moves, in what order, and what
must not change while it moves.

It is not a rewrite. Every step below is a move, not a redesign: the
same function bodies, the same Tauri commands, the same storage keys,
the same event names, the same error handling. If a step needs to
change behaviour to make sense, it stops and becomes its own change.

## Rules every step follows

1. **Nothing new becomes global.** A module is either a UMD module
   (`orchestrator.js`, `i18n.js`) that exports an object, or it is not
   extracted yet.
2. **Script order is a contract.** `index.html` loads `boot-guard.js`,
   `catalog-snapshot.js`, `orchestrator.js`, `i18n.js`, `main.js`, in
   that order, no `defer`. A new module goes before `main.js`.
3. **Tauri stays untouched.** Command names, argument names and shapes,
   and event names are called exactly as before. No module owns IPC yet;
   the two modules extracted so far make no calls at all.
4. **Storage stays untouched.** Keys (`mivo-history`, `mivo-progress`,
   `mivo-list`, `mivo-ep-watched`, `mivo.playbackMetrics.v1`, …), their
   JSON shapes and their versioning are not renamed or migrated.
5. **Playback behaviour stays untouched.** Source ranking, failover,
   resume, audio selection and the player chrome are the paths people
   use every day; a move that touches them gets its own pull request and
   its own line in the report.
6. **Tests are behavioural.** A moved function gets tests that call it.
   Where a test only asserts that source text exists, it is rewritten to
   call the function, not re-pointed at the new file.
7. **Every step ends green.** `npm test` must pass before and after.

## Dependency map

Measured per section of `main.js`. "invoke" is Tauri IPC, "DOM" is
`$()` lookups, "ls" is `localStorage`.

| section | lines | invoke | DOM | ls |
| --- | --- | --- | --- | --- |
| back navigation | 1231 | 12 | 57 | 15 |
| player (design chrome, real playback) | 1744 | 3 | 81 | 1 |
| premium player stores: progress, skip points, bookmarks | 638 | 5 | 3 | 14 |
| instant content readiness (v1.3.1) | 1113 | 10 | 0 | 0 |
| episode opening behaviour | 785 | 1 | 23 | 0 |
| Google Drive sync (v1.8.0) | 611 | 4 | 0 | 9 |
| Anime home | 749 | 0 | 17 | 1 |
| boot | 236 | 2 | 6 | 4 |
| catalog via JS fetch | 327 | 4 | 0 | 0 |
| adult content filter (v1.5.2) | 365 | 0 | 0 | 12 |
| auto-play / ranking | 608 | 0 | 5 | 7 |
| seasons inside the work | 462 | 1 | 3 | 5 |
| download dialog | 380 | 2 | 5 | 0 |
| Smart Downloads | 254 | 3 | 1 | 0 |
| app updates (GitHub) | 126 | 3 | 4 | 3 |
| sources (addon protocol) | 188 | 3 | 1 | 0 |

Two clusters are already out: `orchestrator.js` (pure policy: identity,
dedupe, selection, recovery, failure classification, memory scoring) and
`i18n.js` (interface strings).

## Order

Leaf first: a section can move once nothing it needs is still a global
it cannot reach.

1. **Done - interface strings (`i18n.js`).** 368 lines, zero IPC, zero
   DOM, zero storage. `t()`, `railTitle()` and the view label stay in
   `main.js` as one-line wrappers over the module.
2. **Next - icons and chrome helpers.** `P`/`ic()` (5 lines) plus the
   pure markup helpers in "components". Still no state.
3. **Then - the pure domain maths that still lives in `main.js`:**
   personalization/affinity, viewing statistics, "More Like This"
   scoring. These read state but never write DOM or storage; the state
   they read becomes a parameter, the way `audioKindOf` now takes the
   language table.
4. **Then - feature modules that own their own DOM slice**, one per pull
   request, each calling the same Tauri commands as today: Google Drive
   sync, Smart Downloads, the download dialog, app updates, the addon
   source protocol.
5. **Last - the player and back navigation.** 2,975 lines together, 138
   DOM ids, 15 IPC calls. They are the paths with the most shipped
   behaviour, so they move only after the smaller modules have proven
   the pattern, and only in pieces.

## What this is not

- Not a framework, not a build step, not a bundler. Plain scripts, one
  object each, loaded in order.
- Not a state-management rewrite. `settings` stays the single settings
  copy in `localStorage`; that decision is deliberate (see
  `ARCHITECTURE.md`).
- Not a UI change. Nothing here may alter what any screen looks like.
