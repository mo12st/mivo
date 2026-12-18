/* Mivo play-path harness — page-side stub.
 *
 * Loaded before any of the app's scripts. It provides the Tauri surface the
 * frontend expects (window.__TAURI__), answers the provider/stream commands
 * from the scenario fixture instead of the Rust engine, and records what the
 * real app did: every invoke with its time, the app's own phase log lines, the
 * <video> element's events and presented frames, and the moment the player's
 * fail box appears.
 *
 * Nothing here decides pass or fail. It only measures; run.mjs asserts.
 */
(() => {
  const cfg = window.__HARNESS_CFG__ || {};
  const now = () => performance.now();
  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const tpl = (u) => (typeof u === "string" ? u.split("{BASE}").join(location.origin) : u);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const H = (window.__HARNESS__ = {
    startedAt: now(),
    cfgId: cfg.id || "",
    calls: [],
    logs: [],
    events: [],
    frames: [],
    videos: [],
    mediaErrors: [],
    pageErrors: [],
    unstubbed: [],
    pressAt: 0,
    shellAt: 0,
    failAt: 0,
    failPlay: 0,
    failNode: null,
    play: 1,
    extracts: [],
    notes: [],
    inflight: 0,
    inflightPeak: 0,
    callsByKey: {},
  });

  /* ---------- localStorage seed (settings the scenario needs) ---------- */
  try {
    for (const [k, v] of Object.entries(cfg.localStorage || {}))
      localStorage.setItem(k, typeof v === "string" ? v : JSON.stringify(v));
  } catch { /* a blocked origin has no storage; the app copes */ }

  /* ---------- fixture plumbing ---------- */
  const counts = {};
  function entryFor(map, key) {
    if (!map) return null;
    const k = String(key || "");
    return map[k] || map[k.toLowerCase()] || map.default || null;
  }
  function queueFor(e, key) {
    if (!e) return null;
    if (Array.isArray(e.queue)) {
      const n = counts[key] || 0;
      counts[key] = n + 1;
      return e.queue[Math.min(n, e.queue.length - 1)] || null;
    }
    counts[key] = (counts[key] || 0) + 1;
    return e;
  }
  async function serve(e, field, fallback) {
    if (!e) return clone(fallback);
    if (e.delay) await sleep(e.delay);
    if (e.error) throw new Error(String(e.error));
    const v = e[field];
    if (v === undefined) return clone(fallback);
    const out = clone(v);
    // {BASE} lets a fixture point at the harness's own media server.
    const walk = (x) => {
      if (typeof x === "string") return tpl(x);
      if (Array.isArray(x)) return x.map(walk);
      if (x && typeof x === "object") {
        for (const k of Object.keys(x)) x[k] = walk(x[k]);
        return x;
      }
      return x;
    };
    return walk(out);
  }

  /* ---------- the Tauri surface ---------- */
  const noop = async () => {};
  const winObj = {
    label: "main",
    setFullscreen: noop, isFullscreen: async () => false,
    setTitle: noop, setResizable: noop, setSize: noop, setPosition: noop,
    maximize: noop, unmaximize: noop, isMaximized: async () => false,
    show: noop, hide: noop, close: noop, destroy: noop, setFocus: noop,
    setTheme: noop, theme: async () => "dark",
    scaleFactor: async () => 1,
    innerSize: async () => ({ width: 1600, height: 900 }),
    outerSize: async () => ({ width: 1600, height: 900 }),
    onResized: async () => () => {},
    onCloseRequested: async () => () => {},
    onFocusChanged: async () => () => {},
    onScaleChanged: async () => () => {},
    onMoved: async () => () => {},
  };
  const webviewObj = {
    setZoom: noop, getZoom: async () => 1,
    onDragDropEvent: async () => () => {},
  };

  async function invoke(cmd, args) {
    const t = now();
    const rec = { t, cmd, args: args || {}, play: H.play };
    H.calls.push(rec);
    H.inflight += 1;
    if (H.inflight > H.inflightPeak) H.inflightPeak = H.inflight;
    try {
      const out = await respond(cmd, rec.args);
      rec.doneAt = now();
      rec.ok = true;
      rec.n = Array.isArray(out) ? out.length : (out && typeof out === "object" ? 1 : 0);
      return out;
    } catch (err) {
      rec.doneAt = now();
      rec.ok = false;
      rec.error = String((err && err.message) || err);
      throw err;
    } finally {
      H.inflight -= 1;
    }
  }

  async function respond(cmd, a) {
    switch (cmd) {
      case "app_log":
        H.logs.push({ t: now(), play: H.play, level: a.level || "", message: String(a.message || "") });
        return null;
      case "provider_specs":
        return {
          providers: (cfg.providers || []).map((p) => ({
            internal: p.internal,
            base: p.base || "https://" + String(p.internal).toLowerCase() + ".test",
            mirrors: p.mirrors || [],
            kind: p.kind || "native",
            verified: !!p.verified,
          })),
        };
      case "provider_search":
        return serve(queueFor(entryFor(cfg.search, a.provider), "search:" + a.provider), "results", []);
      case "provider_links":
        return serve(queueFor(entryFor(cfg.links, a.url), "links:" + a.url), "links", []);
      case "extract_stream": {
        const e = queueFor(entryFor(cfg.extract, a.url), "extract:" + a.url);
        const out = await serve(e, "links", []);
        H.extracts.push({ t: now(), play: H.play, page: a.url,
          urls: (out || []).map((x) => tpl(x && x.url)).filter(Boolean) });
        return out;
      }
      case "probe_stream_size":
        return serve(queueFor(entryFor(cfg.probe, a.url), "probe:" + a.url), "value", {});
      case "provider_search_ext":
        return serve(entryFor(cfg.searchExt, a.internal), "results", []);
      case "provider_links_ext":
        return serve(entryFor(cfg.linksExt, a.url), "links", []);
      case "get_details":
        return clone(cfg.details || null);
      case "get_home":
        return clone(cfg.home || null);
      case "get_catalog_page":
        return { items: [], hasMore: false };
      case "search_titles":
        return [];
      case "get_streams":
        return { streams: [] };
      case "download_list":
        return [];
      case "app_info":
        return { version: cfg.appVersion || "harness", name: "Mivo" };
      case "check_update":
      case "install_update":
      case "download_update":
        return null;
      case "register_stream_session":
        return { id: "harness-session" };
      case "fetch_mega_repositories":
        return { repositories: [] };
      case "fetch_repository":
        return { plugins: [] };
      default:
        if (H.unstubbed.indexOf(cmd) < 0) H.unstubbed.push(cmd);
        return null;
    }
  }

  window.__TAURI__ = {
    core: { invoke, convertFileSrc: (p) => p, transformCallback: (cb) => cb },
    event: { listen: async () => () => {}, emit: async () => {}, once: async () => () => {} },
    window: { getCurrentWindow: () => winObj, getAllWindows: async () => [winObj] },
    webview: { getCurrentWebview: () => webviewObj },
    image: { Image: class { static fromBytes() { return {}; } static fromPath() { return {}; } } },
    path: {
      appDataDir: async () => "/tmp/mivo-harness",
      appConfigDir: async () => "/tmp/mivo-harness",
      join: async (...p) => p.join("/"),
      sep: () => "/",
    },
    dpi: { LogicalSize: class {}, PhysicalSize: class {} },
    tauri: { version: "2.0.0" },
  };

  /* ---------- console capture (the app's own diagnostic prints) ---------- */
  H.console = [];
  for (const level of ["log", "warn", "error"]) {
    const orig = console[level].bind(console);
    console[level] = (...a) => {
      try { H.console.push({ t: now(), level, text: a.map((x) => typeof x === "string" ? x : (() => { try { return JSON.stringify(x); } catch { return String(x); } })()).join(" ").slice(0, 400) }); } catch { /* never break the app */ }
      orig(...a);
    };
  }

  /* ---------- observation: clicks, the shell, the fail box, the video ---------- */
  const pressSel = cfg.pressSelector || '[data-a="watch"]';
  document.addEventListener(
    "click",
    (e) => {
      const hit = e.target && e.target.closest ? e.target.closest(pressSel) : null;
      if (!hit) return;
      H.events.push({ t: now(), kind: "press", id: hit.getAttribute("data-id") || "" });
      if (!H.pressAt) H.pressAt = now();
    },
    true
  );

  const seenVideos = new WeakSet();
  function watchVideo(v) {
    if (seenVideos.has(v)) return;
    seenVideos.add(v);
    const rec = { created: now(), srcs: [], frames: 0, firstFrame: 0, firstSize: null, events: [] };
    H.videos.push(rec);
    const note = (name, extra) => {
      const e = {
        t: now(), kind: "video", name,
        src: v.currentSrc || v.src || "",
        readyState: v.readyState,
        w: v.videoWidth || 0,
        h: v.videoHeight || 0,
        ...(extra || {}),
      };
      rec.events.push(e);
      H.events.push(e);
      if (name === "error") H.mediaErrors.push(e);
      if (name === "loadedmetadata") rec.srcs.push(e.src);
    };
    for (const n of ["loadstart", "loadedmetadata", "loadeddata", "canplay", "canplaythrough",
      "playing", "waiting", "stalled", "suspend", "error", "ended", "emptied", "abort"])
      v.addEventListener(n, () => note(n));
    if (v.requestVideoFrameCallback) {
      const onFrame = (_ts, meta) => {
        rec.frames += 1;
        const e = {
          t: now(), kind: "frame", name: "frame",
          src: v.currentSrc || v.src || "",
          mediaTime: meta && meta.mediaTime,
          w: (meta && meta.width) || v.videoWidth || 0,
          h: (meta && meta.height) || v.videoHeight || 0,
        };
        if (!rec.firstFrame) {
          rec.firstFrame = e.t;
          rec.firstSize = { w: e.w, h: e.h };
          H.frames.push(e);
          H.events.push(e);
        }
        if (rec.frames < 30) v.requestVideoFrameCallback(onFrame);
      };
      v.requestVideoFrameCallback(onFrame);
    } else {
      v.addEventListener("playing", () => {
        if (rec.firstFrame) return;
        rec.firstFrame = now();
        rec.firstSize = { w: v.videoWidth, h: v.videoHeight };
        H.frames.push({ t: rec.firstFrame, kind: "frame", name: "playing-fallback", src: v.currentSrc, w: v.videoWidth, h: v.videoHeight });
      }, { once: true });
    }
  }

  function scan() {
    for (const v of document.querySelectorAll("video")) watchVideo(v);
    const shell = document.querySelector("#player.show");
    if (shell && !H.shellAt) H.shellAt = now();
    const note = document.querySelector("#find-note");
    if (note && !note.hidden) {
      const text = String(note.textContent || "").trim();
      const last = H.notes[H.notes.length - 1];
      if (text && (!last || last.text !== text)) H.notes.push({ t: now(), text, play: H.play });
    }
    const fail = document.querySelector("#pl-fail");
    // A fail box left over from an earlier play is not this play's failure.
    if (fail && fail !== H.failNode) {
      H.failNode = fail;
      H.failAt = now();
      H.failPlay = H.play;
      H.events.push({ t: H.failAt, kind: "fail-box", text: String(fail.textContent || "").slice(0, 160) });
    }
  }
  const mo = new MutationObserver(scan);
  const root = document.documentElement || document;
  mo.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["src", "class", "id"] });
  document.addEventListener("DOMContentLoaded", scan);

  window.addEventListener("error", (e) => H.pageErrors.push({ t: now(), message: String(e.message || "") }));
  window.addEventListener("unhandledrejection", (e) => H.pageErrors.push({ t: now(), message: String((e.reason && e.reason.message) || e.reason || "") }));

  /* ---------- harness controls ---------- */
  H.setPhase = (n, patch) => {
    H.phase = n;
    if (patch) Object.assign(cfg, patch);
    return true;
  };
  H.reset = () => {
    H.play += 1;
    H.pressAt = 0;
    H.shellAt = 0;
    H.failAt = 0;
    H.failPlay = 0;
    H.frames = [];
    H.videos = [];
    H.notes = [];
    H.events.push({ t: now(), kind: "reset", play: H.play });
    return H.play;
  };

  /* ---------- a snapshot the harness reads without touching the app ---------- */
  window.__harnessState = () => ({
    observedAt: now(),
    play: H.play,
    extracts: H.extracts.slice(0, 200),
    pressAt: H.pressAt,
    shellAt: H.shellAt,
    failAt: H.failAt,
    failPlay: H.failPlay,
    inflight: H.inflight,
    inflightPeak: H.inflightPeak,
    frames: H.frames.slice(0, 5),
    videos: H.videos.map((v) => ({ created: v.created, frames: v.frames, firstFrame: v.firstFrame, firstSize: v.firstSize, srcs: v.srcs.slice(0, 6) })),
    logs: H.logs.map((l) => ({ t: l.t, play: l.play, level: l.level, message: l.message })),
    calls: H.calls.map((c) => ({ t: c.t, doneAt: c.doneAt, cmd: c.cmd, ok: c.ok, n: c.n, error: c.error, play: c.play,
      provider: c.args && c.args.provider, url: c.args && c.args.url })),
    events: H.events.slice(0, 400),
    mediaErrors: H.mediaErrors,
    pageErrors: H.pageErrors,
    console: H.console.slice(-200),
    notes: H.notes.slice(0, 20),
    appLogRing: (() => { try { return (typeof mivoLog !== "undefined" ? mivoLog : []).slice(-200); } catch { return []; } })(),
    unstubbed: H.unstubbed,
  });
})();
