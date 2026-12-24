// A browser-shaped global object for running main.js under node:test.
//
// Why this exists: the suite asserts on source text, so a line that throws at
// runtime passes every test. This stub lets the real main.js be *evaluated* and
// its real functions be *called*, with only the DOM, storage and Tauri bridge
// replaced. Unknown globals are deliberately NOT provided: in a browser an
// undeclared identifier throws ReferenceError, and that is exactly the class of
// defect this harness has to be able to see. Anything the script reaches for
// that a browser would provide has to be listed here explicitly.
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';

// A value that absorbs any use: property get/set, call, construct, iteration,
// string coercion. Used for DOM nodes and interfaces the code only touches.
export function anyValue(name = 'stub') {
    const target = function stub() {};
    const cache = new Map();
    const proxy = new Proxy(target, {
        get(_t, key) {
            if (key === Symbol.toPrimitive) return () => '';
            if (key === Symbol.iterator) return function* empty() {};
            if (key === Symbol.asyncIterator) return function* empty() {};
            if (key === 'then' || key === 'catch' || key === 'finally') return undefined;
            if (key === 'toString') return () => '';
            if (key === 'valueOf') return () => 0;
            if (key === 'length') return 0;
            if (key === 'nodeType') return 1;
            if (key === 'parentNode' || key === 'parentElement') return null;
            if (key === 'dataset' || key === 'style') {
                if (!cache.has(key)) cache.set(key, anyValue(`${name}.${String(key)}`));
                return cache.get(key);
            }
            if (!cache.has(key)) cache.set(key, anyValue(`${name}.${String(key)}`));
            return cache.get(key);
        },
        set() { return true; },
        has() { return true; },
        apply() { return anyValue(`${name}()`); },
        construct() { return anyValue(`new ${name}`); },
    });
    return proxy;
}

function makeStorage() {
    const map = new Map();
    return {
        getItem: (k) => (map.has(String(k)) ? map.get(String(k)) : null),
        setItem: (k, v) => { map.set(String(k), String(v)); },
        removeItem: (k) => { map.delete(String(k)); },
        clear: () => map.clear(),
        key: (i) => [...map.keys()][i] ?? null,
        get length() { return map.size; },
        _map: map,
    };
}

/**
 * Build the sandbox.
 *   invoke  async (command, args) => any   — the Tauri bridge
 *   onTimer (ms, fn) => void               — optional timer hook
 */
export function createSandbox({ invoke, probe, onTimer } = {}) {
    const calls = { invoke: [], timers: [], listeners: [], probes: [] };
    const document = anyValue('document');
    const element = anyValue('element');

    // querySelector must return something stable and truthy: the code guards
    // with `if (!el) return` in places and dereferences it in others.
    const query = (sel) => {
        if (String(sel).includes('p-video')) return element;
        return element;
    };
    document.querySelector = query;
    document.querySelectorAll = () => [];
    document.getElementById = () => element;
    document.createElement = () => anyValue('created');
    document.createDocumentFragment = () => anyValue('fragment');
    document.documentElement = anyValue('html');
    document.body = anyValue('body');
    document.head = anyValue('head');
    document.cookie = '';
    document.title = 'mivo';
    document.hidden = false;
    document.visibilityState = 'visible';
    document.readyState = 'complete';
    document.addEventListener = (type, fn) => { calls.listeners.push(type); };
    document.removeEventListener = () => {};
    document.dispatchEvent = () => true;

    const timers = new Map();
    let timerId = 1;
    const setTimeoutStub = (fn, ms = 0) => {
        const id = timerId++;
        calls.timers.push({ id, ms, fn: typeof fn === 'function' ? 'fn' : String(fn) });
        if (onTimer) onTimer(ms, fn, id);
        else timers.set(id, { fn, ms });
        return id;
    };
    const clearTimeoutStub = (id) => { timers.delete(id); };
    const setIntervalStub = (fn, ms = 0) => setTimeoutStub(fn, ms);

    const localStorage = makeStorage();
    const sessionStorage = makeStorage();

    const invokeImpl = invoke || (async (command, args) => {
        calls.invoke.push({ command, args });
        if (command === 'probe_stream_size') {
            calls.probes.push(args);
            return probe === undefined ? { category: '', variants: [], duration: 0, bytes: 0 } : probe;
        }
        return null;
    });

    const win = {
        // --- bridge the app reads at load ---
        __TAURI__: { core: { invoke: invokeImpl } },
        // --- timers ---
        setTimeout: setTimeoutStub,
        clearTimeout: clearTimeoutStub,
        setInterval: setIntervalStub,
        clearInterval: clearTimeoutStub,
        requestAnimationFrame: (fn) => { if (typeof fn === 'function') setTimeoutStub(fn, 16); return timerId; },
        cancelAnimationFrame: () => {},
        requestIdleCallback: (fn) => { if (typeof fn === 'function') setTimeoutStub(() => fn({ timeRemaining: () => 8, didTimeout: false }), 1); return timerId; },
        cancelIdleCallback: () => {},
        queueMicrotask: (fn) => queueMicrotask(fn),
        // --- storage ---
        localStorage,
        sessionStorage,
        // --- document / dom ---
        document,
        location: { href: 'http://localhost/', origin: 'http://localhost', hash: '', search: '', pathname: '/', reload: () => {}, assign: () => {} },
        history: { pushState: () => {}, replaceState: () => {}, back: () => {}, state: null, length: 1 },
        navigator: {
            userAgent: 'node-test', language: 'en', languages: ['en'],
            onLine: true, platform: 'Win32', hardwareConcurrency: 4,
            connection: { downlink: 10, effectiveType: '4g', rtt: 50, saveData: false },
            clipboard: anyValue('clipboard'), mediaDevices: anyValue('mediaDevices'),
        },
        screen: { width: 1280, height: 800, availWidth: 1280, availHeight: 800 },
        innerWidth: 1280, innerHeight: 800, outerWidth: 1280, outerHeight: 800,
        devicePixelRatio: 1,
        scrollX: 0, scrollY: 0,
        // --- events ---
        addEventListener: (type, fn) => { calls.listeners.push(type); },
        removeEventListener: () => {},
        dispatchEvent: () => true,
        postMessage: () => {},
        // --- perf / crypto / encoding ---
        performance: { now: () => Number(process.hrtime.bigint() / 1000n) / 1000, mark: () => {}, measure: () => {} },
        crypto: { randomUUID: () => 'uuid', getRandomValues: (a) => a },
        atob: (s) => Buffer.from(String(s), 'base64').toString('binary'),
        btoa: (s) => Buffer.from(String(s), 'binary').toString('base64'),
        TextEncoder, TextDecoder, URL, URLSearchParams, AbortController, Blob, File,
        // --- media ---
        fetch: () => Promise.reject(new Error('network disabled in the harness')),
        Image: function Image() { return anyValue('img'); },
        Audio: function Audio() { return anyValue('audio'); },
        AudioContext: function AudioContext() { return anyValue('audioctx'); },
        // --- observers and measurement ---
        IntersectionObserver: function IntersectionObserver(cb) {
            this.observe = () => {}; this.unobserve = () => {}; this.disconnect = () => {};
            this.takeRecords = () => [];
        },
        ResizeObserver: function ResizeObserver() { this.observe = () => {}; this.disconnect = () => {}; },
        MutationObserver: function MutationObserver() { this.observe = () => {}; this.disconnect = () => {}; this.takeRecords = () => []; },
        matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, media: '' }),
        getComputedStyle: () => anyValue('style'),
        getSelection: () => null,
        scrollTo: () => {},
        // --- constructors the code may reference ---
        Event: function Event() { return anyValue('event'); },
        CustomEvent: function CustomEvent() { return anyValue('event'); },
        MouseEvent: function MouseEvent() { return anyValue('event'); },
        KeyboardEvent: function KeyboardEvent() { return anyValue('event'); },
        PointerEvent: function PointerEvent() { return anyValue('event'); },
        HTMLElement: function HTMLElement() { return anyValue('el'); },
        Node: function Node() { return anyValue('node'); },
        XMLHttpRequest: function XMLHttpRequest() { return anyValue('xhr'); },
        WebSocket: function WebSocket() { return anyValue('ws'); },
        Notification: function Notification() { return anyValue('note'); },
        Worker: function Worker() { return anyValue('worker'); },
        console,
    };
    win.window = win;
    win.self = win;
    win.globalThis = win;
    win.top = win;
    win.parent = win;

    return { win, calls };
}

const SCRIPTS = [
    'catalog-snapshot.js',
    'orchestrator.js',
    'ranking.js',
    'playback-rules.js',
    'pulse.js',
    'library-sync.js',
    'i18n.js',
    'artwork.js',
    'similar.js',
    'storage.js',
    'catalog-normalize.js',
    'player-proof.js',
    'main.js',
];

/**
 * Evaluate the app's scripts in index.html order, exactly as the page does.
 * Returns the vm context (whose top-level function declarations are readable
 * as properties, the way a browser script's globals are).
 */
export function loadApp({ srcDir, invoke, probe, onTimer, only = SCRIPTS } = {}) {
    const { win, calls } = createSandbox({ invoke, probe, onTimer });
    const context = vm.createContext(win, { name: 'mivo-renderer' });
    for (const file of only) {
        const p = path.join(srcDir, file);
        const code = fs.readFileSync(p, 'utf8');
        // A classic script, not a module: same semantics as the <script> tag.
        new vm.Script(code, { filename: p }).runInContext(context);
    }
    return { context, win, calls };
}
