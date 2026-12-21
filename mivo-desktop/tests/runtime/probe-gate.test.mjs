// Runtime harness for the playback entry path.
//
// The suite in tests/*.test.js asserts on source text, so a line that throws at
// runtime passes every test in it. This file loads the real renderer in
// index.html order (dom-stub.mjs) and calls the real play entry with a stubbed
// bridge, so an undeclared identifier or a missing catch is visible as a
// failure instead of as an "Opening…" screen.
//
// Run: node --test tests/runtime/
// (kept out of the default `tests/*.test.js` glob on purpose: it exercises
// src/main.js and is expected to fail while the play path is broken.)
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadApp } from './dom-stub.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const SRC = process.env.MIVO_SRC || path.join(here, '..', '..', 'src');

const ITEM = {
    id: 'tt0000001',
    media_type: 'movie',
    title: 'Harness Title',
    year: 2020,
    genres: ['Drama'],
    overview: 'A title that exists only for this harness.',
};

const EPISODE = null;

// One candidate, and a probe that answers nothing conclusive. This is the shape
// the v1.8.153 commit was written for: a lone candidate the probe could not
// judge, which must still be tried rather than refused.
const CANDIDATE = {
    kind: 'direct',
    url: 'https://cdn.example.invalid/stream.mp4',
    source: 'Harness',
    label: 'Harness',
    quality: '720p',
};

const INCONCLUSIVE_PROBE = { category: '', variants: [], duration: 0, bytes: 0 };

function driveLoneInconclusiveCandidate() {
    const rejections = [];
    const onRejection = (reason) => { rejections.push(reason); };
    process.on('unhandledRejection', onRejection);
    const { context, calls } = loadApp({
        srcDir: SRC,
        probe: INCONCLUSIVE_PROBE,
        // Every deferred action runs immediately, so the harness does not wait
        // nine real seconds for a watchdog and cannot pass by timing out.
        onTimer: (ms, fn) => { if (typeof fn === 'function') setImmediate(fn); },
    });

    // Count the re-entry that carries probePassed: on the fixed path the gate
    // hands the candidate to the player, and that call is the proof it did.
    const reentries = [];
    const realPlayCandidate = context.playCandidate;
    context.playCandidate = function wrapped(idx, extra = {}) {
        if (extra && extra.probePassed) reentries.push({ idx, extra });
        return realPlayCandidate(idx, extra);
    };

    const accepted = context.playManualCandidate(ITEM, EPISODE, CANDIDATE, {});
    return { accepted, reentries, calls, rejections, context, cleanup: () => process.off('unhandledRejection', onRejection) };
}

const settle = () => new Promise((r) => setTimeout(r, 250));

test('the renderer loads the way the page loads it', () => {
    const { context } = loadApp({ srcDir: SRC });
    assert.equal(context.__mivoMainParsed, true, 'main.js evaluated to the end');
    assert.equal(typeof context.playCandidate, 'function', 'playCandidate is reachable');
    assert.equal(typeof context.playManualCandidate, 'function', 'the play entry is reachable');
    assert.ok(context.MivoOrchestrator || context.ORCH, 'the orchestrator module loaded');
});

test('a lone inconclusive candidate is tried instead of refused', async () => {
    const run = driveLoneInconclusiveCandidate();
    try {
        await settle();
        assert.equal(run.accepted, true, 'the play entry accepted the candidate');
        assert.ok(run.calls.probes.length > 0,
            'the probe gate ran at all (invoke was reachable and the gate was entered)');
        assert.equal(run.reentries.length, 1,
            'the probe gate handed the candidate to the player exactly once '
            + `(saw ${run.reentries.length})`);
    } finally {
        run.cleanup();
    }
});

test('the play path raises no unhandled rejection', async () => {
    const run = driveLoneInconclusiveCandidate();
    try {
        await settle();
        const messages = run.rejections.map((r) => (r && r.message) || String(r));
        assert.deepEqual(messages, [],
            `the play path threw: ${messages.join(' | ')}`);
    } finally {
        run.cleanup();
    }
});
