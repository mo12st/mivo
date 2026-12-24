// PlaybackEngine: the seam between the player UI and whatever is
// actually decoding the picture.
//
// Stage 0, task 4. This file changes no behaviour: every method below
// is the exact call the player used to make on the video element or on
// the hls.js instance, in the same order, with the same guards. What
// it changes is who owns those calls. The player UI talks to an
// engine; implementation one is the current html5 element plus hls.js.
// A second engine (mpv, Stage 1 pilot) implements the same surface and
// the UI does not learn a new one.
//
// Deliberately NOT in this interface yet, because moving them is a
// behaviour change and Stage 0 forbids one:
//   - hls.js configuration and the ABR callbacks
//   - the player's own event subscriptions (they drive the timeline,
//     the stall watchdog and the failure screen; they move in stage 1)
//   - textTracks rendering for external subtitle files
// They are the remaining direct access, and they are counted in the
// Stage 0 report rather than described as done.
(function () {
  "use strict";

  // Element events the engine forwards. Kept to the ones the player
  // already listens to, so the seam cannot invent new traffic.
  const EVENTS = ["playing", "waiting", "error", "timeupdate",
    "durationchange", "seeked", "ended", "progress", "loadedmetadata",
    "canplay", "stalled", "volumechange"];

  function createHtml5Engine(host) {
    if (!host || !host.video) throw new Error("playback engine needs a video element");
    const video = host.video;
    // host.hls is the live hls.js instance, or null for a direct file.
    // The player owns that variable; the engine only reads it through
    // the host object, so there is exactly one source of truth.
    const getHls = () => host.hls || null;

    const handlers = new Map();
    const on = (event, fn) => {
      if (!EVENTS.includes(event) || typeof fn !== "function") return () => {};
      const h = (e) => { try { fn(e); } catch { /* one listener never breaks playback */ } };
      video.addEventListener(event, h);
      if (!handlers.has(fn)) handlers.set(fn, []);
      handlers.get(fn).push(h);
      return () => {
        try { video.removeEventListener(event, h); } catch { /* gone */ }
        const list = handlers.get(fn);
        if (list) {
          const i = list.indexOf(h);
          if (i >= 0) list.splice(i, 1);
        }
      };
    };

    return {
      kind: "html5-hls",
      // Read-only access for diagnostics that already reach for the
      // element (currentTime sampling, captureFrame). Not for control.
      element: video,

      play: () => { video.play().catch(() => {}); },
      pause: () => { try { video.pause(); } catch { /* gone */ } },
      paused: () => !!video.paused,

      seek: (t) => { video.currentTime = t; },
      position: () => video.currentTime,
      duration: () => video.duration,
      seekableRanges: () => {
        const out = [];
        try {
          for (let i = 0; i < video.seekable.length; i++)
            out.push({ start: video.seekable.start(i), end: video.seekable.end(i) });
        } catch { /* no seekable info yet */ }
        return out;
      },
      bufferedRanges: () => {
        const out = [];
        try {
          for (let i = 0; i < video.buffered.length; i++)
            out.push({ start: video.buffered.start(i), end: video.buffered.end(i) });
        } catch { /* none */ }
        return out;
      },

      setVolume: (v) => { video.volume = v; },
      volume: () => video.volume,
      setMuted: (m) => { video.muted = !!m; },
      muted: () => !!video.muted,
      setRate: (r) => { video.playbackRate = r; },
      rate: () => video.playbackRate,

      // Audio: for hls.js this is alternate audio renditions only. A
      // progressive MP4's tracks are not switchable through this
      // engine - that is the gap mpv exists to close.
      audioTracks: () => {
        const h = getHls();
        return (h && h.audioTracks ? h.audioTracks : []).map((t, i) => ({
          index: i, lang: t.lang || "", name: t.name || "",
          channels: t.channels || null }));
      },
      audioTrack: () => {
        const h = getHls();
        return h ? (h.audioTrack ?? -1) : -1;
      },
      selectAudio: (i) => {
        const h = getHls();
        if (!h || !(h.audioTracks || []).length) return false;
        if (i < 0 || i >= h.audioTracks.length) return false;
        if (h.audioTrack !== i) h.audioTrack = i;
        return true;
      },

      subtitleTracks: () => {
        const h = getHls();
        return (h && h.subtitleTracks ? h.subtitleTracks : []).map((t, i) => ({
          index: i, lang: t.lang || "", name: t.name || "" }));
      },
      selectSubtitle: (i) => {
        const h = getHls();
        if (!h) return false;
        try { h.subtitleTrack = i; } catch { return false; }
        return true;
      },

      levels: () => {
        const h = getHls();
        return (h && h.levels ? h.levels : []).map((l, i) => ({
          index: i, height: l.height || 0, bitrate: l.bitrate || 0 }));
      },
      currentLevel: () => {
        const h = getHls();
        return h ? (h.currentLevel ?? -1) : -1;
      },
      selectLevel: (i) => {
        const h = getHls();
        if (!h) return false;
        if (h.currentLevel !== i) h.currentLevel = i;
        return true;
      },

      // hls.js attach/load, so the UI never calls loadSource itself.
      attachHls: (url) => {
        const h = getHls();
        if (!h) return false;
        h.loadSource(url);
        h.attachMedia(video);
        return true;
      },
      loadDirect: (url) => { video.src = url; return true; },

      unload: () => {
        try { video.pause(); } catch { /* gone */ }
        video.removeAttribute("src");
        try { video.load(); } catch { /* gone */ }
      },
      destroy: () => {
        const h = getHls();
        if (h) { try { h.destroy(); } catch { /* gone */ } }
      },

      on,
    };
  }

  window.MivoPlayback = { EVENTS, createHtml5Engine };
})();
