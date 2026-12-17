// localStorage access with one rule: a cache may be dropped to save space,
// user data may not.
//
// The rule is structural, not a comment. Only keys declared in CACHE_CAPS can
// ever be deleted by store(); a user-data key with a cap (by mistake or by a
// future edit) is read and returned like any other key, because deleting it to
// make room is how a size problem turns into lost watchlists and history.
//
// The architecture stays localStorage-only on purpose (see ARCHITECTURE.md):
// syncing settings through Rust was the startup crash this replaced.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MivoStorage = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // Disposable caches: size-capped, and the only keys store() may drop.
  const CACHE_CAPS = {
    "mivo-home-cache": 600000, "mivo-anime-rows": 600000,
    "mivo.candidateCache.v7": 512000, "mivo.candidateMeta.v1": 262144,
    "mivo.workingSource.v2": 65536, "mivo.serverStats": 131072,
    "mivo.serverMemory.v2": 262144,
    "mivo-update-check": 65536,
  };

  // User-owned keys, listed so the separation can be asserted instead of
  // assumed: none of these may ever appear in CACHE_CAPS.
  const USER_DATA_KEYS = [
    "mivo-list", "mivo-favs", "mivo-watched", "mivo-history", "mivo-progress",
    "mivo-fav-episodes", "mivo-fav-characters", "mivo-not-interested",
    "mivo-bookmarks", "mivo-ep-watched", "mivo-watchlog", "mivo-tombstones",
    "mivo-repos", "mivo-art-ok", "mivo-settings",
  ];

  const isCacheKey = (k) => Object.prototype.hasOwnProperty.call(CACHE_CAPS, k);

  /**
   * io: { getItem, setItem, removeItem, now, log }
   * store(key, fallback)  read + parse, cached by the raw string
   * safeSet(key, value)   write, reporting failure instead of throwing
   */
  function createStore(io) {
    const cache = new Map();

    function store(k, d) {
      let raw = null;
      try { raw = io.getItem(k); } catch { return d; }
      if (raw == null) { cache.delete(k); return d; }
      const hit = cache.get(k);
      if (hit && hit.raw === raw) return hit.value;
      // The cap applies to cache keys only. Anything else is user data and is
      // read even when it is large.
      const cap = isCacheKey(k) ? CACHE_CAPS[k] : 0;
      if (cap && raw.length > cap) {
        io.log(`store ${k} oversized ${raw.length}B > cap ${cap}B, dropped`);
        try { io.removeItem(k); } catch { /* ignore */ }
        cache.delete(k);
        return d;
      }
      const t0 = io.now();
      try {
        const value = JSON.parse(raw);
        // Wrong-shape corruption (or a bad import) must not crash renders:
        // an array store that parsed to an object (or vice versa) is junk.
        if (Array.isArray(d) && !Array.isArray(value)) return d;
        if (d && typeof d === "object" && !Array.isArray(d)
            && (!value || typeof value !== "object" || Array.isArray(value))) return d;
        cache.set(k, { raw, value });
        const ms = Math.round(io.now() - t0);
        if (raw.length > 20000 || ms >= 5)
          io.log(`store parse ${k} ${raw.length}B ${ms}ms`);
        return value;
      } catch { return d; }
    }

    // Disposable caches, largest first, so a full disk costs the least
    // valuable space first. Only CACHE_CAPS keys are ever listed: a full
    // disk is a reason to lose a poster cache, never a watchlist.
    function cachesLargestFirst() {
      const sizes = [];
      for (const k of Object.keys(CACHE_CAPS)) {
        let raw = null;
        try { raw = io.getItem(k); } catch { continue; }
        if (raw != null) sizes.push([k, raw.length]);
      }
      return sizes.sort((a, b) => b[1] - a[1]);
    }

    // Quota-safe write for user data: returns false (and tells the user)
    // instead of throwing mid-toggle and stranding half-applied state.
    // A full disk is the one failure a user-data write can survive: the
    // disposable caches are dropped one at a time, largest first, and the
    // write is retried after each, so a toggle that would have been lost
    // to a poster cache still lands and no more cache is lost than needed.
    function safeSet(key, value) {
      let raw;
      try { raw = JSON.stringify(value); }
      catch {
        io.onWriteFailed(key);
        return false;
      }
      try { io.setItem(key, raw); return true; }
      catch { /* no room: make some, if any is disposable */ }
      for (const [k, len] of cachesLargestFirst()) {
        try { io.removeItem(k); } catch { continue; }
        cache.delete(k);
        try {
          io.setItem(key, raw);
          io.log(`safeSet ${key} recovered by dropping ${len}B of ${k}`);
          return true;
        } catch { /* still no room: drop the next cache */ }
      }
      io.onWriteFailed(key);
      return false;
    }

    return { store, safeSet };
  }

  return { CACHE_CAPS, USER_DATA_KEYS, isCacheKey, createStore };
});
