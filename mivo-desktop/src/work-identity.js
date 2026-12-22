// Canonical work identity: one owner for "which work/episode is this?".
//
// Provider records are evidence, not identity. A candidate is never stamped
// with the requested identity merely because search returned it: hard
// conflicts reject, missing evidence stays explicitly unknown/uncertain, and
// a derived work or independent season never inherits its parent's identity.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MivoWorkIdentity = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const UNKNOWN = "unknown";
  const EXTERNAL_ID_ORDER = ["tmdb", "anilist", "mal", "imdb", "kitsu", "tvdb"];

  const text = (v) => String(v == null ? "" : v).trim();
  const known = (v) => v !== undefined && v !== null && v !== "" && v !== UNKNOWN;

  function normalizeTitle(value) {
    return text(value)
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/&/g, " and ")
      .replace(/[^a-z0-9\u0600-\u06ff]+/g, " ")
      .replace(/\b(the|a|an)\b/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function intOrUnknown(value) {
    if (!known(value)) return UNKNOWN;
    const n = Number(value);
    return Number.isInteger(n) && n >= 0 ? n : UNKNOWN;
  }

  function yearOf(input) {
    const direct = intOrUnknown(input.year ?? input.releaseYear);
    if (direct !== UNKNOWN && direct >= 1800 && direct <= 2200) return direct;
    const date = text(input.releaseDate || input.firstAirDate || input.date);
    const match = date.match(/\b(18|19|20|21)\d{2}\b/);
    return match ? Number(match[0]) : UNKNOWN;
  }

  function typeOf(input) {
    const raw = text(input.type || input.kind || input.mediaType).toLowerCase();
    if (["movie", "film"].includes(raw)) return "movie";
    if (["tv", "series", "show", "anime"].includes(raw)) return raw === "anime" ? "anime" : "series";
    if (raw === "episode") return "episode";
    return UNKNOWN;
  }

  function partOf(input) {
    const direct = intOrUnknown(input.part ?? input.partNumber);
    if (direct !== UNKNOWN) return direct;
    const title = text(input.title || input.name);
    const match = title.match(/\bpart\s+(\d+|one|two|three|four|five)\b/i);
    if (!match) return UNKNOWN;
    const words = { one: 1, two: 2, three: 3, four: 4, five: 5 };
    return words[match[1].toLowerCase()] || Number(match[1]);
  }

  function externalIdsOf(input) {
    const raw = input.externalIds && typeof input.externalIds === "object" ? input.externalIds : {};
    const out = {};
    for (const key of EXTERNAL_ID_ORDER) {
      const value = raw[key] ?? input[key + "Id"] ?? input[key + "_id"];
      if (known(value)) out[key] = text(value);
    }
    return out;
  }

  function aliasesOf(input) {
    const values = [
      input.title, input.name, input.originalTitle, input.originalName,
      input.englishTitle, input.romajiTitle, input.nativeTitle,
      ...(Array.isArray(input.alternativeTitles) ? input.alternativeTitles : []),
      ...(Array.isArray(input.aliases) ? input.aliases : []),
    ];
    const seen = new Set();
    const aliases = [];
    for (const value of values) {
      const raw = text(value);
      const normalized = normalizeTitle(raw);
      if (!raw || !normalized || seen.has(normalized)) continue;
      seen.add(normalized);
      aliases.push(raw);
    }
    return aliases;
  }

  function field(value, source, confidence) {
    return {
      value: known(value) ? value : UNKNOWN,
      source: known(value) ? text(source) || UNKNOWN : UNKNOWN,
      confidence: known(value) ? Math.max(0, Math.min(1, Number(confidence) || 0)) : 0,
    };
  }

  function canonicalizeWork(input = {}, options = {}) {
    const source = text(options.source || input.source || input.provider) || UNKNOWN;
    const aliases = aliasesOf(input);
    const externalIds = externalIdsOf(input);
    const identity = {
      title: aliases[0] || UNKNOWN,
      normalizedTitle: aliases.length ? normalizeTitle(aliases[0]) : UNKNOWN,
      type: typeOf(input),
      year: yearOf(input),
      part: partOf(input),
      season: intOrUnknown(input.season ?? input.seasonNumber),
      episode: intOrUnknown(input.episode ?? input.episodeNumber),
      parentId: text(input.parentId || input.derivedFrom || input.parentCanonicalId) || UNKNOWN,
      runtimeMinutes: intOrUnknown(input.runtimeMinutes ?? input.runtime),
    };
    const evidence = {};
    for (const [key, value] of Object.entries(identity)) {
      evidence[key] = field(value, source, key === "title" || key === "normalizedTitle" ? 0.9 : 0.85);
    }
    evidence.externalIds = field(
      Object.keys(externalIds).length ? externalIds : UNKNOWN,
      source,
      Object.keys(externalIds).length ? 0.98 : 0,
    );

    const externalKey = EXTERNAL_ID_ORDER.find((key) => externalIds[key]);
    const workDiscriminator = [
      identity.type,
      identity.part !== UNKNOWN ? "part-" + identity.part : "part-unknown",
      identity.parentId !== UNKNOWN ? "parent-" + identity.parentId : "parent-unknown",
    ].join(":");
    const canonicalId = externalKey
      ? `work:${externalKey}:${externalIds[externalKey]}:${workDiscriminator}`
      : `work:title:${identity.normalizedTitle || UNKNOWN}:${identity.year}:${workDiscriminator}`;
    const episodeId = identity.season !== UNKNOWN || identity.episode !== UNKNOWN
      ? `${canonicalId}:s${identity.season}:e${identity.episode}`
      : UNKNOWN;

    const knownFields = Object.values(identity).filter(known).length;
    return {
      canonicalId,
      episodeId,
      identity,
      aliases,
      externalIds,
      evidence,
      confidence: Math.round((knownFields / Object.keys(identity).length) * 100) / 100,
      source,
    };
  }

  function asCanonical(value) {
    return value && value.identity && value.canonicalId ? value : canonicalizeWork(value || {});
  }

  function compareIdentity(requestedInput, candidateInput) {
    const requested = asCanonical(requestedInput);
    const candidate = asCanonical(candidateInput);
    const a = requested.identity;
    const b = candidate.identity;
    const conflicts = [];
    const missing = [];
    const reasons = [];

    for (const key of ["type", "year", "part", "season", "episode", "parentId"]) {
      if (known(a[key]) && known(b[key]) && a[key] !== b[key]) conflicts.push(key);
      else if (known(a[key]) && !known(b[key])) missing.push(key);
    }

    const requestedAliases = new Set(requested.aliases.map(normalizeTitle));
    const candidateAliases = new Set(candidate.aliases.map(normalizeTitle));
    const titleOverlap = [...requestedAliases].some((alias) => candidateAliases.has(alias));
    if (requestedAliases.size && candidateAliases.size && !titleOverlap) conflicts.push("title");
    if (requestedAliases.size && !candidateAliases.size) missing.push("title");

    const sharedExternal = EXTERNAL_ID_ORDER.filter(
      (key) => requested.externalIds[key] && requested.externalIds[key] === candidate.externalIds[key],
    );
    const conflictingExternal = EXTERNAL_ID_ORDER.filter(
      (key) => requested.externalIds[key] && candidate.externalIds[key]
        && requested.externalIds[key] !== candidate.externalIds[key],
    );
    if (conflictingExternal.length) conflicts.push("externalIds");
    if (sharedExternal.length) reasons.push("shared-external-id:" + sharedExternal.join(","));
    if (titleOverlap) reasons.push("title-alias-overlap");

    if (conflicts.length) {
      return { decision: "reject", confidence: 0, conflicts, missing, reasons, requested, candidate };
    }
    if (missing.length || (!sharedExternal.length && !titleOverlap)) {
      return {
        decision: "uncertain",
        confidence: sharedExternal.length || titleOverlap ? 0.55 : 0.25,
        conflicts,
        missing,
        reasons: [...reasons, "missing-evidence-never-silent-accept"],
        requested,
        candidate,
      };
    }
    return {
      decision: "match",
      confidence: sharedExternal.length ? 0.98 : 0.9,
      conflicts,
      missing,
      reasons,
      requested,
      candidate,
    };
  }

  function mergeIdentity(leftInput, rightInput) {
    const left = asCanonical(leftInput);
    const right = asCanonical(rightInput);
    const comparison = compareIdentity(left, right);
    if (comparison.decision === "reject") {
      return { merged: null, decision: "reject", conflicts: comparison.conflicts, comparison };
    }
    const identity = {};
    const evidence = {};
    for (const key of Object.keys(left.identity)) {
      const chosen = known(left.identity[key]) ? left : right;
      identity[key] = chosen.identity[key];
      evidence[key] = chosen.evidence[key];
    }
    const aliases = [...new Set([...left.aliases, ...right.aliases])];
    const externalIds = { ...right.externalIds, ...left.externalIds };
    const merged = canonicalizeWork({
      ...identity,
      title: identity.title,
      alternativeTitles: aliases,
      externalIds,
      parentId: identity.parentId === UNKNOWN ? undefined : identity.parentId,
      runtime: identity.runtimeMinutes === UNKNOWN ? undefined : identity.runtimeMinutes,
    }, { source: "merged" });
    merged.evidence = { ...merged.evidence, ...evidence };
    return { merged, decision: comparison.decision, conflicts: [], comparison };
  }

  return { UNKNOWN, normalizeTitle, canonicalizeWork, compareIdentity, mergeIdentity };
});
