// Library merge rules.
//
// The two pure halves of an import or a Google Drive sync: a union merge for
// lists (never duplicate, never overwrite what is already here) and a
// newest-wins merge for the keyed stores (progress points, per-episode watched
// state). Both decide what survives a merge, which is the difference between
// keeping a user's lists and quietly losing some of them.
//
// Deletion is deliberately not here: tombstones are applied before either of
// these runs, in main.js, so a deleted item can never come back through a merge.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MivoLibrarySync = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  /**
   * Union merge: keep the current list, append incoming entries whose key is not
   * already present. An entry with no key is skipped rather than added blind.
   * Returns applied=false when the incoming side is not a list, so the caller
   * knows not to rewrite the store.
   */
  function mergeNew(current, incoming, keyOf) {
    const cur = Array.isArray(current) ? [...current] : [];
    if (!Array.isArray(incoming)) return { list: cur, added: 0, applied: false };
    const seen = new Set(cur.map(keyOf));
    let added = 0;
    for (const item of incoming) {
      const k = keyOf(item);
      if (k && !seen.has(k)) { cur.push(item); seen.add(k); added++; }
    }
    return { list: cur, added, applied: true };
  }

  /**
   * Newest-wins merge for keyed objects: an incoming entry replaces the stored
   * one only when it is newer, so a stale copy from an old export cannot undo
   * progress made since. Entries without a timestamp count as oldest.
   */
  function mergeNewest(current, incoming) {
    const cur = { ...(current || {}) };
    if (!incoming || typeof incoming !== "object") return { store: cur, added: 0 };
    let added = 0;
    for (const [k, v] of Object.entries(incoming)) {
      if (v && (!cur[k] || (v.at || 0) > (cur[k].at || 0))) { cur[k] = v; added++; }
    }
    return { store: cur, added };
  }

  return { mergeNew, mergeNewest };
});
