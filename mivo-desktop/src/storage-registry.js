// Storage registry: every localStorage key has an owner and a contract.
//
// Stage 0 found keys that were declared in neither existing list. This pure
// registry is the audit surface for that gap: unknown keys are preserved and
// reported, never treated as disposable cache, and user data can never enter
// a cache-cleanup plan. It does not read or write storage by itself.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MivoStorageRegistry = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const KINDS = new Set(["user-data", "settings", "cache", "session", "diagnostic"]);
  const SYNC_POLICIES = new Set(["local", "library-sync", "never-sync", "local-until-declared"]);

  // [key, owner, kind, sync, retention]
  // Inventory pinned from source at 64970fe (v1.8.182): 68 storage keys,
  // 69 after mivo-companies-cache (production companies, catalog cache).
  // Filenames and postMessage ids that merely start with "mivo-" are excluded.
  const ROWS = [
    ["mivo-anime-discovery", "catalog", "cache", "never-sync", "disposable"],
    ["mivo-anime-library", "library", "user-data", "library-sync", "until-user-deletes"],
    ["mivo-anime-rows", "catalog", "cache", "never-sync", "disposable"],
    ["mivo-anime-seasonal", "catalog", "cache", "never-sync", "disposable"],
    ["mivo-anime-themes", "catalog", "cache", "never-sync", "disposable"],
    ["mivo-aniskip", "playback", "cache", "never-sync", "disposable"],
    ["mivo-art-ok", "artwork", "user-data", "local-until-declared", "until-user-deletes"],
    ["mivo-bookmarks", "library", "user-data", "library-sync", "until-user-deletes"],
    ["mivo-characters-cache", "catalog", "cache", "never-sync", "disposable"],
    ["mivo-companies-cache", "catalog", "cache", "never-sync", "disposable"],
    ["mivo-direct-mp4", "playback", "cache", "never-sync", "disposable"],
    ["mivo-dl-expected", "downloads", "session", "never-sync", "until-expired"],
    ["mivo-ep-seen", "library", "user-data", "library-sync", "until-user-deletes"],
    ["mivo-ep-watched", "library", "user-data", "library-sync", "until-user-deletes"],
    ["mivo-episode-art-cache", "artwork", "cache", "never-sync", "disposable"],
    ["mivo-ext-state", "sources", "settings", "local-until-declared", "until-user-deletes"],
    ["mivo-fav-characters", "library", "user-data", "library-sync", "until-user-deletes"],
    ["mivo-fav-episodes", "library", "user-data", "library-sync", "until-user-deletes"],
    ["mivo-favs", "library", "user-data", "library-sync", "until-user-deletes"],
    ["mivo-google", "sync", "settings", "never-sync", "until-user-deletes"],
    ["mivo-google-sync", "sync", "session", "never-sync", "until-expired"],
    ["mivo-history", "library", "user-data", "library-sync", "until-user-deletes"],
    ["mivo-home-cache", "catalog", "cache", "never-sync", "disposable"],
    ["mivo-imdb-art-v1", "artwork", "cache", "never-sync", "disposable"],
    ["mivo-library-anonymous-backup", "library", "user-data", "never-sync", "until-user-deletes"],
    ["mivo-library-namespaces", "library", "user-data", "never-sync", "until-user-deletes"],
    ["mivo-library-owner", "library", "user-data", "never-sync", "until-user-deletes"],
    ["mivo-list", "library", "user-data", "library-sync", "until-user-deletes"],
    ["mivo-mal-cache", "catalog", "cache", "never-sync", "disposable"],
    ["mivo-mylist", "library", "user-data", "library-sync", "until-user-deletes"],
    ["mivo-mega", "sources", "settings", "local-until-declared", "until-user-deletes"],
    ["mivo-not-interested", "library", "user-data", "library-sync", "until-user-deletes"],
    ["mivo-plugin-domains", "sources", "cache", "never-sync", "disposable"],
    ["mivo-plugin-specs", "sources", "cache", "never-sync", "disposable"],
    ["mivo-progress", "library", "user-data", "library-sync", "until-user-deletes"],
    ["mivo-providers", "sources", "settings", "local-until-declared", "until-user-deletes"],
    ["mivo-ratings", "library", "user-data", "library-sync", "until-user-deletes"],
    ["mivo-related-cache", "catalog", "cache", "never-sync", "disposable"],
    ["mivo-repos", "sources", "settings", "local-until-declared", "until-user-deletes"],
    ["mivo-repos-refreshed-at", "sources", "session", "never-sync", "until-expired"],
    ["mivo-repos-removed", "sources", "settings", "local-until-declared", "until-user-deletes"],
    ["mivo-season-index", "catalog", "cache", "never-sync", "disposable"],
    ["mivo-season-trailers", "catalog", "cache", "never-sync", "disposable"],
    ["mivo-settings", "settings", "settings", "local-until-declared", "until-user-deletes"],
    ["mivo-side-stories", "catalog", "cache", "never-sync", "disposable"],
    ["mivo-skip-intro", "playback", "user-data", "local-until-declared", "until-user-deletes"],
    ["mivo-sources", "sources", "settings", "local-until-declared", "until-user-deletes"],
    ["mivo-tmdb-ids", "catalog", "cache", "never-sync", "disposable"],
    ["mivo-tombstones", "library", "user-data", "library-sync", "until-user-deletes"],
    ["mivo-ttff", "diagnostics", "diagnostic", "never-sync", "bounded"],
    ["mivo-update-check", "updates", "cache", "never-sync", "disposable"],
    ["mivo-update-skip", "updates", "settings", "local", "until-user-deletes"],
    ["mivo-watched", "library", "user-data", "library-sync", "until-user-deletes"],
    ["mivo-watchlog", "library", "user-data", "library-sync", "until-user-deletes"],
    ["mivo-watching", "library", "user-data", "library-sync", "until-user-deletes"],
    ["mivo-work-status", "library", "user-data", "library-sync", "until-user-deletes"],
    ["mivo.brandMemory.v1", "playback", "cache", "never-sync", "disposable"],
    ["mivo.bw.v1", "diagnostics", "diagnostic", "never-sync", "bounded"],
    ["mivo.candidateCache.v5", "playback", "cache", "never-sync", "disposable"],
    ["mivo.candidateCache.v6", "playback", "cache", "never-sync", "disposable"],
    ["mivo.candidateCache.v7", "playback", "cache", "never-sync", "disposable"],
    ["mivo.candidateMeta.v1", "playback", "cache", "never-sync", "disposable"],
    ["mivo.cleanliness.v1", "playback", "user-data", "local-until-declared", "until-user-deletes"],
    ["mivo.domainHealth.v1", "diagnostics", "diagnostic", "never-sync", "bounded"],
    ["mivo.hardsubMemory.v1", "playback", "user-data", "local-until-declared", "until-user-deletes"],
    ["mivo.huntMemory.v1", "playback", "cache", "never-sync", "disposable"],
    ["mivo.playbackMetrics.v1", "diagnostics", "diagnostic", "never-sync", "bounded"],
    ["mivo.pulse.v1", "diagnostics", "diagnostic", "never-sync", "bounded"],
    ["mivo.seriesPin.v1", "playback", "user-data", "local-until-declared", "until-user-deletes"],
    ["mivo.serverMemory.v2", "playback", "cache", "never-sync", "disposable"],
    ["mivo.serverStats", "diagnostics", "diagnostic", "never-sync", "bounded"],
    ["mivo.workingSource.v2", "playback", "cache", "never-sync", "disposable"],
  ];

  const REGISTRY = Object.freeze(ROWS.map(([key, owner, kind, sync, retention]) => Object.freeze({
    key,
    owner,
    kind,
    sync,
    retention,
    schemaVersion: 1,
    deletableByCacheCleanup: kind === "cache" || kind === "diagnostic",
    migration: "read-only-alias-first",
    rollback: "keep-original-key",
  })));
  const BY_KEY = new Map(REGISTRY.map((entry) => [entry.key, entry]));

  function classifyKey(key) {
    return BY_KEY.get(String(key || "")) || null;
  }

  function validateRegistry(entries = REGISTRY) {
    const errors = [];
    const seen = new Set();
    for (const entry of entries) {
      if (!entry || !entry.key) { errors.push("missing-key"); continue; }
      if (seen.has(entry.key)) errors.push("duplicate:" + entry.key);
      seen.add(entry.key);
      if (!entry.owner) errors.push("missing-owner:" + entry.key);
      if (!KINDS.has(entry.kind)) errors.push("bad-kind:" + entry.key);
      if (!SYNC_POLICIES.has(entry.sync)) errors.push("bad-sync:" + entry.key);
      if (!entry.retention) errors.push("missing-retention:" + entry.key);
      if ((entry.kind === "user-data" || entry.kind === "settings")
          && entry.deletableByCacheCleanup) {
        errors.push("protected-key-deletable:" + entry.key);
      }
    }
    return { ok: errors.length === 0, errors, count: entries.length };
  }

  function auditKeys(keys) {
    const unique = [...new Set((keys || []).map(String))];
    const registered = [];
    const unregistered = [];
    const unowned = [];
    for (const key of unique) {
      const entry = classifyKey(key);
      if (!entry) unregistered.push(key);
      else {
        registered.push(key);
        if (!entry.owner) unowned.push(key);
      }
    }
    return {
      ok: unregistered.length === 0 && unowned.length === 0,
      total: unique.length,
      registered,
      unregistered,
      unowned,
    };
  }

  function planCacheCleanup(keys) {
    const deleteKeys = [];
    const preserveKeys = [];
    const unknownKeys = [];
    for (const key of [...new Set((keys || []).map(String))]) {
      const entry = classifyKey(key);
      if (!entry) {
        unknownKeys.push(key);
        preserveKeys.push(key); // Unknown is protected until classified.
      } else if (entry.deletableByCacheCleanup) deleteKeys.push(key);
      else preserveKeys.push(key);
    }
    return { deleteKeys, preserveKeys, unknownKeys };
  }

  function migrationPlan(fromKey, toKey) {
    const from = classifyKey(fromKey);
    const to = classifyKey(toKey);
    return {
      ok: Boolean(from && to && from.kind === to.kind),
      from: fromKey,
      to: toKey,
      steps: [
        "read-original-without-deleting",
        "write-new-key-only-after-validation",
        "keep-alias-for-rollback",
        "delete-original-only-in-a-later-owner-approved-release",
      ],
      deleteOriginalNow: false,
      reason: !from || !to
        ? "unregistered-key"
        : from.kind !== to.kind
          ? "kind-mismatch"
          : "read-only-alias-first",
    };
  }

  return {
    REGISTRY,
    classifyKey,
    validateRegistry,
    auditKeys,
    planCacheCleanup,
    migrationPlan,
  };
});
