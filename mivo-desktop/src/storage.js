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
    "mivo.domainHealth.v1": 131072, "mivo.huntMemory.v1": 131072,
    "mivo.seriesPin.v1": 65536, "mivo.cleanliness.v1": 65536,
    "mivo.candidateCache.v6": 512000, "mivo.candidateCache.v5": 512000,
    "mivo-companies-cache": 262144,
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

  // v1.8.183: a write that fails because there is no room is a different
  // fact from a write that failed for any other reason, and the user is
  // told which. Quota errors are how localStorage reports a full profile;
  // the message text catches the WebView2 variants that carry no code.
  const QUOTA_CODES = new Set([22, 1014]); // QUOTA_EXCEEDED_ERR, NS_ERROR_DOM_QUOTA_REACHED
  function isStorageFull(err) {
    if (!err) return false;
    const name = String(err.name || "");
    const code = Number(err.code);
    if (QUOTA_CODES.has(code)) return true;
    return /quota/i.test(name) || /quota|disk is full|no space|not enough space/i
      .test(String(err.message || ""));
  }

  /**
   * io: { getItem, setItem, removeItem, now, log }
   * store(key, fallback)  read + parse, cached by the raw string
   * safeSet(key, value)   write, reporting failure instead of throwing
   */
  function createStore(io) {
    const cache = new Map();
    // Writes that could not land yet (quota). Declared before
    // store() so reads see them: a queued toggle that reads back
    // as the old value looks un-applied and gets toggled again.
    const pending = new Map();

    function store(k, d) {
      let raw = pending.has(k) ? pending.get(k) : null;
      if (raw == null) {
        try { raw = io.getItem(k); } catch { return d; }
      }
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

    // Quota-safe write for user data: returns false (and tells the user)
    // instead of throwing mid-toggle and stranding half-applied state.
    // Quota recovery (his log: "storage write failed: mivo-settings"
    // + Storage-full toast repeatedly): disposable caches are
    // pruned and the write retried once, so settings/user data
    // save instead of failing while megabytes of cache sit there.
    // User-data keys are never pruned.
    function pruneCaches(exceptKey) {
      let freed = 0;
      for (const k of Object.keys(CACHE_CAPS)) {
        if (k === exceptKey) continue;
        try {
          const raw = io.getItem(k);
          if (raw != null) { freed += raw.length; io.removeItem(k); }
        } catch { /* ignore */ }
        cache.delete(k);
      }
      if (freed) io.log(`storage prune freed ${freed}B of disposable cache`);
      return freed;
    }
    // A write that could not be stored stays in pending, retried
    // by flushPending() and visible to store() until it lands.
    function safeSet(key, value) {
      let raw;
      try { raw = JSON.stringify(value); }
      catch { io.onWriteFailed(key, { reason: "unserializable" }); return false; }
      if (raw == null) { io.onWriteFailed(key, { reason: "unserializable" }); return false; }
      // A disposable cache larger than its cap is dropped, never
      // allowed to evict user data by filling the quota.
      if (isCacheKey(key) && raw.length > CACHE_CAPS[key]) {
        io.log(`store ${key} write ${raw.length}B > cap, skipped`);
        return false;
      }
      try { io.setItem(key, raw); pending.delete(key); return true; }
      catch (err) {
        pruneCaches(key);
        try { io.setItem(key, raw); pending.delete(key); return true; }
        catch (err2) {
          const full = isStorageFull(err2) || isStorageFull(err);
          pending.set(key, raw);
          io.onWriteFailed(key, { reason: full ? "disk-full" : "write-failed" });
          return false;
        }
      }
    }
    // Retry every write that failed, oldest first. Called on a timer while
    // anything is pending and after any successful write.
    function flushPending() {
      if (!pending.size) return 0;
      let landed = 0;
      for (const [key, raw] of [...pending]) {
        try { io.setItem(key, raw); pending.delete(key); landed++; }
        catch (err) {
          if (isStorageFull(err)) break; // still full: keep the rest queued
        }
      }
      if (landed) io.log(`storage retry landed ${landed}/${pending.size + landed}`);
      return landed;
    }
    const pendingWrites = () => pending.size;

    return { store, safeSet, pruneCaches, flushPending, pendingWrites };
  }

  return { CACHE_CAPS, USER_DATA_KEYS, isCacheKey, isStorageFull, createStore };
});
