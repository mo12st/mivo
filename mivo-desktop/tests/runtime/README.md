# Runtime harnesses

The suite in `tests/*.test.js` asserts on source text. That is useful, but it
cannot fail when a line throws, because no test runs the line. These harnesses
load the real renderer instead.

## probe-gate.test.mjs

Loads `src/*.js` in `index.html` order inside a `node:vm` context with a
browser-shaped global (`dom-stub.mjs`): DOM, storage, timers and the Tauri
bridge are stubbed, everything else is the real code. It then calls the real
play entry (`playManualCandidate`) with one candidate and a probe that answers
nothing conclusive — the shape the v1.8.153 "bounded attempt" was written for —
and asserts that:

1. the renderer evaluates to the end and the play entry is reachable;
2. validation does not gate the start: the lone candidate is tried with no probe of itself and no probe re-entry;
3. the play path raises no unhandled rejection.

Run it with the file path (a directory argument is treated as a module by
`node --test`):

    node --test tests/runtime/probe-gate.test.mjs

Against a build with a scheduler in scope for the probe gate, all three pass.
Against one where the gate calls a helper it cannot see, it fails with the
throwing line and the message, which is the point.

`MIVO_SRC` overrides the source directory, so a candidate fix can be checked
without touching the tree:

    MIVO_SRC=/path/to/fixed/src node --test tests/runtime/probe-gate.test.mjs

## Adding a case

`dom-stub.mjs` deliberately does not answer for globals a browser would not
have: an undeclared identifier must throw here exactly as it does in WebView2.
When a new case needs a browser API, add it to the sandbox explicitly rather
than making the sandbox permissive.
