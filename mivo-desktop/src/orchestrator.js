// Mivo unified streaming architecture (v0.9.1).
//
// One provider-adapter boundary + one playback orchestrator, as a
// pure dependency-free module: it runs in the WebView (window.
// MivoOrchestrator) and under `node --test` (module.exports), so the
// selection/recovery policy is unit-tested without a UI.
//
// What lives here: canonical media identity, catalog deduplication,
// the normalized MediaSource model, the adapter registry with
// bounded-concurrency discovery + per-adapter timeouts + structured
// errors, and the PlaybackSession state machine (bounded retries,
// quality-downgrade policy, position-preserving recovery).
// What does NOT live here: any provider-specific API, URL shape, or
// UI. Adapters (in main.js) translate their provider into
// MediaSource objects; the UI only ever sees the unified model.
// Only sources the user has enabled are ever queried; nothing here
// bypasses DRM, authentication, or provider restrictions.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MivoOrchestrator = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // ---------- canonical media identity ----------
  const normTitle = (s) => String(s || "").toLowerCase()
    .replace(/½/g, " 1/2 ").replace(/¼/g, " 1/4 ").replace(/¾/g, " 3/4 ")
    .normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\u0600-\u06FF ]/g, " ").replace(/\s+/g, " ").trim();
  // IMDb ids are the strongest identity Mivo has; AniList/MAL ids are
  // kept in their own namespaces so an anime found via AniList never
  // collides with an unrelated IMDb entry. Title+year+type is the
  // last-resort key for entries with no external id at all.
  // A derived season/part is its own work: Season 3 of a parent
  // must never canonicalise to the parent, or dedupe eats it and
  // playback resolves the wrong season (Apothecary S3 -> S1).
  const seasonQualifier = (item) => {
    const fromEntry = item?._seasonEntry?.season;
    if (fromEntry > 1) return ":s" + fromEntry;
    const m = String(item?.title || "").match(/\bseason\s*(\d+)\b/i);
    return m && +m[1] > 1 ? ":s" + m[1] : "";
  };
  function canonicalMediaId(item) {
    if (!item) return "";
    const id = String(item.id || "");
    // v1.8.124: identity fields carried on the record outrank the
    // namespace of its id — an AniList copy with a resolved
    // imdb_id is the same work as the Cinemeta tt copy.
    const imdb = String(item.imdb_id || item.canonicalId || id)
      .match(/tt\d{5,}/);
    if (imdb) return "imdb:" + imdb[0] + seasonQualifier(item);
    if (/^(anilist|mal):\d+$/.test(id)) return id + seasonQualifier(item);
    if (item.mal_id) return "mal:" + item.mal_id + seasonQualifier(item);
    const title = normTitle(item.title);
    if (!title) return id ? "raw:" + id : "";
    const year = String(item.year || "").slice(0, 4);
    return `title:${item.media_type || "movie"}:${title}:${year}`
      + seasonQualifier(item);
  }
  // Every name one work answers to, for cross-feed dedupe: the
  // same title arrives as tt…, anilist:…, mal:… and tmdb-keyed
  // copies, and one key per copy meant duplicates on screen.
  function mediaAliases(item) {
    const out = new Set([canonicalMediaId(item)]);
    const q = seasonQualifier(item);
    const imdb = String(item?.imdb_id || item?.canonicalId || item?.id || "")
      .match(/tt\d{5,}/);
    if (imdb) out.add("imdb:" + imdb[0] + q);
    if (/^(anilist|mal):\d+$/.test(String(item?.id || "")))
      out.add(String(item.id) + q);
    if (item?.mal_id) out.add("mal:" + item.mal_id + q);
    if (item?.anilist_id) out.add("anilist:" + item.anilist_id + q);
    const tmdb = String(item?.tmdb_id || item?.moviedb_id || "");
    if (/^\d+$/.test(tmdb))
      out.add(`tmdb:${item.media_type || "movie"}:${tmdb}` + q);
    // Exact title+year+type is a last alias: it merges the tt and
    // AniList copies of one anime (Ranma 1/2 2024) while a
    // different year (Ranma 1989) stays its own work.
    const title = normTitle(item?.title);
    const year = String(item?.year || "").slice(0, 4);
    if (title && year)
      out.add(`title:${item.media_type || "movie"}:${title}:${year}` + q);
    return [...out].filter(Boolean);
  }
  function canonicalEpisodeId(item, episode) {
    const base = canonicalMediaId(item);
    if (!episode) return base;
    const s = String(episode.season ?? 0).padStart(2, "0");
    const e = String(episode.episode ?? 0).padStart(2, "0");
    return `${base}:S${s}E${e}`;
  }

  // ---------- one work under two names, in search ----------
  // The same work arrives from two sources under different titles:
  // Cinemeta lists the Chainsmoker Cat entry while AniList lists that
  // same series as Yani Neko. A search that adds both makes a duplicate;
  // a search that keeps only the catalogue row loses the name the person
  // typed. So the names merge onto the row that already exists.
  function workTitles(item) {
    const out = [item?.title, item?.romajiTitle, item?.nativeTitle]
      .concat(item?.alt_titles || [], item?.synonyms || []);
    return [...new Set(out.map((t) => normTitle(t)).filter(Boolean))];
  }

  function sameSearchWork(a, b) {
    if (!a || !b) return false;
    if ((a.media_type || "") !== (b.media_type || "")) return false;
    const ya = String(a.year || "").slice(0, 4);
    const yb = String(b.year || "").slice(0, 4);
    if (ya && yb && ya !== yb) return false;
    const ta = new Set(workTitles(a));
    return workTitles(b).some((t) => ta.has(t));
  }

  // Attach the names this row was missing, keeping the title it shows.
  // The card he clicked is the label the work answers to in the
  // catalogue; the details payload carries the provider's own meta name
  // and used to overwrite it, so a work read one way in the list and
  // another way on its own page (Cinemeta's search index says "Yani
  // Neko Mini-Anime", its meta record says "Chainsmoker Cat Mini
  // Anime"). The page reads the label that was clicked, and the meta
  // name stays as an alternate so nothing is lost.
  function preferCatalogueLabel(item, card) {
    const want = String(card?.title || "").trim();
    const have = String(item?.title || "").trim();
    if (!item || !want || !have) return item;
    if (want.toLowerCase() === have.toLowerCase()) return item;
    item.alt_titles = [...new Set([...(Array.isArray(item.alt_titles) ? item.alt_titles : []),
      have].map((n) => String(n || "").trim())
      .filter((n) => n && n.toLowerCase() !== want.toLowerCase()))];
    item.title = want;
    return item;
  }
  function withAltTitles(item, names) {
    if (!item) return item;
    const have = new Set(workTitles(item));
    const add = (names || []).map((n) => (typeof n === "string" ? n.trim() : ""))
      .filter((n) => n && !have.has(normTitle(n)));
    if (!add.length) return item;
    item.alt_titles = [...new Set([...(item.alt_titles || []), ...add])];
    return item;
  }

  // ---------- unified catalog: dedupe + metadata merge ----------
  const richness = (i) => ["poster", "backdrop", "overview", "rating",
    "year", "runtime", "genres", "cast", "episodes"]
    .reduce((n, k) => n + (i?.[k] && (!Array.isArray(i[k]) || i[k].length) ? 1 : 0), 0);
  // Identical movies/episodes from different catalog feeds collapse
  // to one entry; the richer record wins and missing fields are
  // filled from the duplicate. Order of first appearance is kept.
  function dedupeMedia(items) {
    const byKey = new Map();
    const aliasToKey = new Map();
    for (const item of items || []) {
      if (!item?.id && !item?.title) continue;
      const aliases = mediaAliases(item);
      const key = aliases.find((a) => aliasToKey.has(a))
        ? aliasToKey.get(aliases.find((a) => aliasToKey.has(a)))
        : canonicalMediaId(item);
      if (!key) continue;
      for (const a of aliases) aliasToKey.set(a, key);
      const prev = byKey.get(key);
      if (!prev) { byKey.set(key, item); continue; }
      const [rich, poor] = richness(item) > richness(prev) ? [item, prev] : [prev, item];
      const merged = { ...poor, ...rich };
      for (const k of Object.keys(poor))
        if (merged[k] == null || merged[k] === "" ||
            (Array.isArray(merged[k]) && !merged[k].length)) merged[k] = poor[k];
      // Adult classification is sticky across duplicate copies: if
      // any feed calls the work adult, a poorer copy without that
      // metadata must not resurrect it under the content filter.
      merged.adult = !!(prev.adult || item.adult
        || isAdultContent(prev) || isAdultContent(item));
      merged.isAdult = !!(prev.isAdult || item.isAdult || merged.adult);
      for (const k of ["genres", "tags", "keywords", "categories", "companies"]) {
        const vals = [...(prev[k] || []), ...(item[k] || [])]
          .filter((x) => typeof x === "string" && x.trim());
        if (vals.length) merged[k] = [...new Set(vals)];
      }
      // Identity survives the merge: prefer the tt id as the
      // record id and keep every external id either copy carried.
      const ttCopy = [prev, item].find((x) => /^tt\d+$/.test(String(x.id || "")));
      if (ttCopy) merged.id = ttCopy.id;
      for (const k of ["imdb_id", "mal_id", "anilist_id", "tmdb_id", "moviedb_id"])
        if (merged[k] == null) merged[k] = prev[k] ?? item[k] ?? merged[k];
      merged.canonicalId = canonicalMediaId(merged);
      byKey.set(key, merged);
    }
    return [...byKey.values()];
  }

  // ---------- adult content filter ----------
  // Strong metadata signals only. Ordinary R / TV-MA / 18+ works,
  // erotic thrillers without an explicit adult category, and films
  // whose overview merely discusses the porn industry stay visible.
  // Exact provider categories such as IMDb genre "Adult", AniList
  // isAdult, Jikan "Rx - Hentai"/explicit genres, and CloudStream
  // tvTypes ["NSFW"] are definitive.
  const ADULT_LABELS = new Set([
    "adult", "adults only", "porn", "porno", "pornographic",
    "pornography", "hentai", "erotica", "erotic", "nsfw", "xxx",
    "x rated", "nc 17", "rx hentai", "r18", "r 18",
  ]);
  const normAdultLabel = (v) => String(v || "").toLowerCase()
    .normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[_+\-/]+/g, " ").replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ").trim();
  const adultLabelValues = (v) => {
    if (Array.isArray(v)) return v.flatMap(adultLabelValues);
    if (v && typeof v === "object")
      return adultLabelValues(v.name || v.label || v.title || "");
    return typeof v === "string" && v.trim() ? [v] : [];
  };
  const adultTokens = (v) => String(v || "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  function adultContentReason(item) {
    if (!item || typeof item !== "object") return null;
    if (item.adult === true || item.isAdult === true
        || item.is_adult === true || item.adultContent === true
        || item.adult_content === true || item.nsfw === true
        || item.behaviorHints?.adult === true
        || item.behavior_hints?.adult === true)
      return "explicit-flag";
    for (const field of ["genres", "genre", "tags", "keywords",
        "categories", "category", "explicit_genres", "explicitGenres",
        "themes", "tvTypes", "tv_types"]) {
      for (const label of adultLabelValues(item[field]))
        if (ADULT_LABELS.has(normAdultLabel(label)))
          return `label:${normAdultLabel(label)}`;
    }
    for (const field of ["age_rating", "ageRating", "certification",
        "content_rating", "contentRating", "mal_rating", "malRating"]) {
      const label = normAdultLabel(item[field]);
      if (["nc 17", "x", "xxx", "rx hentai", "r18", "r 18",
          "adults only"].includes(label))
        return `rating:${label}`;
    }
    // Explicit title words only; "xxx" is deliberately excluded so
    // the ordinary xXx action franchise is not a false positive.
    const titleTokens = new Set(adultTokens(
      item.title || item.name || ""));
    for (const tok of ["porn", "porno", "hentai", "nsfw"])
      if (titleTokens.has(tok)) return `title:${tok}`;
    return null;
  }
  const isAdultContent = (item) => !!adultContentReason(item);
  const filterAdultContent = (items, enabled = true) => enabled
    ? (items || []).filter((i) => !isAdultContent(i))
    : [...(items || [])];
  function isAdultPlugin(plugin) {
    if (!plugin || typeof plugin !== "object") return false;
    if (adultContentReason({ genres: plugin.tvTypes || plugin.tv_types,
        tags: plugin.tags, adult: plugin.adult,
        isAdult: plugin.isAdult })) return true;
    const name = `${plugin.name || ""} ${plugin.internalName || ""}`;
    const nameTokens = adultTokens(name);
    if (nameTokens.some((x) => ["porn", "porno", "hentai", "nsfw",
        "xxx"].includes(x))) return true;
    if (nameTokens[0] === "adult" && (nameTokens.length === 1
        || ["movie", "movies", "video", "videos", "anime", "content",
          "provider", "plugin", "stream", "streams"].includes(nameTokens[1])))
      return true;
    const desc = ` ${normAdultLabel(plugin.description || "")} `;
    if ([" porn ", " porno ", " hentai ", " nsfw ", " xxx ",
        " adult content ", " adult movie ", " adult movies ",
        " adult video ", " adult videos ", " adult anime "]
        .some((x) => desc.includes(x))) return true;
    const urlTokens = adultTokens(
      `${plugin.baseUrl || ""} ${plugin.url || ""}`);
    return urlTokens.some((x) => ["porn", "porno", "hentai", "nsfw",
      "xxx"].includes(x));
  }
  function isAdultCandidate(candidate) {
    if (!candidate || typeof candidate !== "object") return false;
    if (isAdultContent(candidate)) return true;
    if (isAdultPlugin({ name: candidate.source || candidate.label
        || candidate.adapterId || "", internalName: candidate.internalName,
        description: candidate.description, tvTypes: candidate.tvTypes }))
      return true;
    let raw = String(candidate.rawUrl || candidate.url || "");
    try {
      const u = new URL(raw);
      if (/mivo-stream\.localhost$/i.test(u.hostname)
          && u.searchParams.get("u")) raw = u.searchParams.get("u");
    } catch { /* token check below still works on the raw string */ }
    return adultTokens(raw).some((x) => ["porn", "porno", "hentai",
      "nsfw", "xxx", "adult"].includes(x));
  }

  // ---------- normalized media source model ----------
  // Every adapter result becomes this shape. `label`/`source` are
  // internal diagnostics only; normal UI must not render them.
  // Track lists arrive as strings, {lang}, {language}, {code} or
  // {name} depending on the provider; one normalized form out:
  // lowercase language codes/names, deduped, never invented.
  function normalizeTrackLanguages(tracks) {
    const out = [];
    for (const tr of tracks || []) {
      const v = typeof tr === "string" ? tr
        : tr?.lang || tr?.language || tr?.code || tr?.name || "";
      const code = String(v).trim().toLowerCase();
      if (code && !out.includes(code)) out.push(code);
    }
    return out;
  }
  // Canonical per-stream request context (v1.8.10): only an
  // explicit allowlist of non-sensitive headers may travel with a
  // candidate into the Rust proxy. Cookie/Authorization/Host and
  // friends are dropped here AND in Rust, so a provider can never
  // smuggle credentials into a proxy URL, a log line or the cache.
  const STREAM_HEADER_ALLOWLIST = { origin: "Origin",
    "user-agent": "User-Agent", "accept-language": "Accept-Language",
    "x-requested-with": "X-Requested-With" };
  function sanitizeStreamHeaders(raw) {
    const out = {};
    if (!raw || typeof raw !== "object") return out;
    for (const [k, v] of Object.entries(raw)) {
      const name = STREAM_HEADER_ALLOWLIST[String(k).toLowerCase()];
      if (!name || typeof v !== "string") continue;
      const value = v.replace(/[\r\n\0]/g, "").trim().slice(0, 512);
      if (!value) continue;
      if (name === "Origin") {
        try {
          const u = new URL(value);
          if (!/^https?:$/.test(u.protocol) || u.username || u.password)
            continue;
          out[name] = u.origin;
        } catch { /* not an origin: dropped, never guessed */ }
      } else out[name] = value;
    }
    return out;
  }
  // Header context is part of source identity: the same path
  // behind a different Origin is a different operational source,
  // while identical context collapses. Only the origin HOST and
  // header names enter the identity -- never header values.
  function headerContextKey(headers) {
    const h = sanitizeStreamHeaders(headers);
    const names = Object.keys(h).sort();
    if (!names.length) return "";
    let originHost = "";
    try { originHost = new URL(h.Origin || "").hostname; } catch {}
    return names.map((n) => n === "Origin" ? `Origin@${originHost}` : n)
      .join("+");
  }
  const SESSION_ID_RE = /^[a-f0-9]{32}$/i;
  function validSessionId(v) {
    return typeof v === "string" && SESSION_ID_RE.test(v) ? v : null;
  }
  // Strip credential-shaped fields from a candidate object.
  // Cookie/Authorization belong in the Rust session jar only;
  // a raw adapter object must never carry them into ranking,
  // the candidate cache, logs or the player (v1.8.16).
  function stripCandidateSecrets(c) {
    if (!c || typeof c !== "object") return c;
    const out = { ...c };
    for (const k of Object.keys(out)) {
      if (/^(cookie|authorization|sessionsecrets|proxyheaders)$/i.test(k))
        delete out[k];
    }
    if (out.headers && typeof out.headers === "object")
      out.headers = sanitizeStreamHeaders(out.headers);
    if (out.behaviorHints && typeof out.behaviorHints === "object") {
      const hints = { ...out.behaviorHints };
      delete hints.proxyHeaders;
      out.behaviorHints = hints;
    }
    return out;
  }
  // Persistent cache form: no session id either. Sessions are
  // process-local in Rust; a persisted id would be dead weight
  // after restart and must never be replayed as if still valid.
  function sanitizeCandidateForCache(c) {
    const out = stripCandidateSecrets(c);
    if (out && typeof out === "object") delete out.sessionId;
    return out;
  }
  function normalizeSource(raw, adapterId) {
    if (!raw || typeof raw.url !== "string" || !/^https?:\/\//i.test(raw.url))
      return null;
    // CloudStream model: an embed page is an extractor input, not
    // a playable source. It never enters the source model; only
    // the direct stream extraction resolves from it does.
    if (raw.kind === "embed") return null;
    const kind = "direct";
    const url = raw.url;
    const hls = !!raw.hls || /\.m3u8(\?|$)/i.test(raw.rawUrl || url);
    const container = hls ? "hls"
      : /\.mpd(\?|$)/i.test(raw.rawUrl || url) ? "dash"
      : /\.mp4(\?|$)/i.test(raw.rawUrl || url) ? "mp4"
      : /\.webm(\?|$)/i.test(raw.rawUrl || url) ? "webm" : "stream";
    const providerId = adapterId || raw.adapterId || raw.providerId
      || raw.source || raw.label || "unknown";
    const audioLanguages = normalizeTrackLanguages(
      raw.audioLanguages || raw.audioTracks || raw.audio);
    const subtitleLanguages = normalizeTrackLanguages(
      raw.subtitleLanguages || raw.subtitleTracks || raw.subtitles);
    const audioLang = raw.audioLang || audioLanguages[0] || "original";
    if (!audioLanguages.includes(audioLang)) audioLanguages.unshift(audioLang);
    return {
      ...stripCandidateSecrets(raw),
      id: `${providerId}|${url}`,
      sourceId: raw.sourceId || `${providerId}|${url}`,
      adapterId: providerId,
      providerId,
      providerName: raw.providerName || raw.source || raw.label || providerId,
      contentId: raw.contentId || null,
      kind, url, hls, container,
      protocol: container === "hls" ? "hls" : container === "dash" ? "dash" : "http",
      formats: [container],
      // Seekability is only known once media metadata loads; do
      // not claim every direct URL supports range seeking.
      seekable: raw.seekable ?? null,
      quality: Number(raw.verifiedQuality) || Number(raw.qualityNum) || 0,
      qualityVerified: !!Number(raw.verifiedQuality),
      audioLang, audioLanguages, subtitleLanguages,
      extractedAt: Number(raw.extractedAt) || Number(raw.foundAt) || null,
      expiresAt: Number(raw.expiresAt) || null,
      lastSuccessfulAt: Number(raw.lastSuccessfulAt) || null,
      reliability: Number.isFinite(Number(raw.reliability))
        ? Number(raw.reliability) : null,
      startupLatencyMs: Number(raw.startupLatencyMs) || null,
      failureCategory: raw.failureCategory || null,
      headers: sanitizeStreamHeaders(raw.headers
        || raw.behaviorHints?.proxyHeaders?.request),
      sessionId: validSessionId(raw.sessionId),
      referer: raw.referer || null,
      extractorId: raw.extractorId || raw.extractor || null,
      validationState: raw.validationState || "discovered",
      order: raw.order ?? 99,
      native: !!raw.native,
    };
  }
  // Canonical stream identity: the same media file reached via
  // two providers (different proxy referer / signed query) is ONE
  // source. Identity is host + path + audio kind; volatile query
  // tokens do not fragment it, while a different dub rendition
  // (different audio) stays distinct. The mivo-stream proxy
  // wrapper is unwrapped to the real stream URL first.
  function sourceIdentity(source) {
    if (!source) return "";
    let raw = String(source.rawUrl || source.url || "");
    try {
      const u = new URL(raw);
      if (/mivo-stream\.localhost$/i.test(u.hostname) && u.searchParams.get("u"))
        raw = u.searchParams.get("u");
    } catch { /* fall through with raw */ }
    try {
      const u = new URL(raw);
      const host = u.hostname.toLowerCase().replace(/^www\./, "");
      const path = decodeURIComponent(u.pathname).replace(/\/+$/, "");
      // Meaningful query variants (quality/lang/id selectors) are
      // different renditions on one path and must not collapse;
      // volatile signature/session params are the same media
      // re-signed and must. Values of volatile params never enter
      // the identity, so it stays safe to log/compare.
      const volatile = /^(token|sig|signature|exp|expires?|expiry|ttl|validto|key|auth|session|policy|hmac|hdnea|awsaccesskeyid|x-amz-.*|x-goog-.*|googleaccessid|cf-.*)$/i;
      const variant = [...u.searchParams.entries()]
        .filter(([k]) => !volatile.test(k))
        .sort(([a],[b]) => a.localeCompare(b))
        .map(([k,v]) => `${k}=${v}`).join("&");
      const ctx = headerContextKey(source.headers);
      // Session-bound and anonymous copies of one path are
      // operationally different; the id value itself never
      // enters identity/logs.
      const sess = validSessionId(source.sessionId) ? "|session" : "";
      return `${host}${path}${variant ? "?" + variant : ""}|${source.audioLang || "original"}${ctx ? "|" + ctx : ""}${sess}`;
    } catch {
      return raw.split(/[?#]/)[0] + "|" + (source.audioLang || "original");
    }
  }
  // Same playable stream from two adapters is one source; keep the
  // richer copy (verified quality, native, better order) and
  // remember the rest. This also stops failover retrying the
  // identical file under another provider's label.
  function dedupeSources(sources) {
    const seen = new Map();
    const richnessOf = (x) => (x.qualityVerified ? 4 : 0)
      + (x.native ? 2 : 0) + (x.quality ? 1 : 0) - (x.order ?? 99) / 1000;
    for (const s of sources || []) {
      if (!s?.url) continue;
      const key = sourceIdentity(s) || s.url;
      const prev = seen.get(key);
      if (!prev) { seen.set(key, s); continue; }
      const [keep, drop] = richnessOf(s) > richnessOf(prev) ? [s, prev] : [prev, s];
      keep.alsoFrom = [...new Set([...(keep.alsoFrom || []),
        ...(drop.alsoFrom || []), drop.adapterId].filter(Boolean))];
      seen.set(key, keep);
    }
    return [...seen.values()];
  }

  // ---------- provider adapter registry + discovery ----------
  // Adapter: { id, discover(ctx) -> Promise<rawSource[]> }.
  // ctx is opaque to the registry (media, episode, preferences).
  // Discovery never throws: a failing/hanging adapter yields a
  // structured error and the others still deliver. Concurrency is
  // bounded so hundreds of enabled sources cannot flood the network.
  function createRegistry() {
    const adapters = new Map();
    const inFlight = new Map(); // dedupeKey -> Promise (same content)
    const registry = {
      register(adapter) {
        if (!adapter?.id || typeof adapter.discover !== "function")
          throw new TypeError("adapter needs {id, discover(ctx)}");
        adapters.set(adapter.id, adapter);
        return this;
      },
      ids: () => [...adapters.keys()],
      // opts: { timeoutMs, concurrency, signal, dedupeKey }.
      // Every adapter gets ctx.signal (an AbortSignal): the timeout
      // and an external abort actually cancel cooperative adapters
      // instead of abandoning their requests to burn network. An
      // adapter that ignores the signal is still cut off by the
      // race, and its late result is discarded.
      discoverAll(ctx, opts = {}) {
        const key = opts.dedupeKey || null;
        if (key && inFlight.has(key)) return inFlight.get(key);
        const run = registry._discover(ctx, opts);
        if (key) {
          inFlight.set(key, run);
          run.finally(() => {
            if (inFlight.get(key) === run) inFlight.delete(key);
          });
        }
        return run;
      },
      async _discover(ctx, opts = {}) {
        const timeoutMs = opts.timeoutMs ?? 8000;
        const concurrency = Math.max(1, opts.concurrency ?? 8);
        const queue = [...adapters.values()];
        const sources = [], errors = [];
        const runOne = async (adapter) => {
          if (opts.signal?.aborted) {
            errors.push({ adapterId: adapter.id, code: "aborted",
              message: "aborted" });
            return;
          }
          const ctrl = new AbortController();
          const onExternalAbort = () => ctrl.abort();
          opts.signal?.addEventListener?.("abort", onExternalAbort,
            { once: true });
          let timer, timedOut = false;
          try {
            const actx = ctx && typeof ctx === "object"
              ? { ...ctx, signal: ctrl.signal }
              : { value: ctx, signal: ctrl.signal };
            const raw = await Promise.race([
              Promise.resolve().then(() => adapter.discover(actx)),
              new Promise((_, reject) => {
                timer = setTimeout(() => {
                  timedOut = true;
                  ctrl.abort(); // cancel the real request, not just the wait
                  reject(Object.assign(new Error("timeout"),
                    { code: "timeout" }));
                }, timeoutMs);
                ctrl.signal.addEventListener("abort", () => {
                  if (!timedOut)
                    reject(Object.assign(new Error("aborted"),
                      { code: "aborted" }));
                }, { once: true });
              }),
            ]);
            for (const r of raw || []) {
              const src = normalizeSource(r, adapter.id);
              if (src) sources.push(src);
            }
          } catch (err) {
            errors.push({ adapterId: adapter.id,
              code: timedOut ? "timeout" : (err?.code || "error"),
              message: String(err?.message || err).slice(0, 200) });
          } finally {
            clearTimeout(timer);
            opts.signal?.removeEventListener?.("abort", onExternalAbort);
          }
        };
        const workers = Array.from(
          { length: Math.min(concurrency, queue.length) }, async () => {
            while (queue.length) await runOne(queue.shift());
          });
        await Promise.all(workers);
        return { sources: dedupeSources(sources), errors };
      },
    };
    return registry;
  }

  // Serializes async window-fullscreen transitions. Rapid
  // open/close/source-switch requests used to race: a slow
  // setFullscreen(true) could land after the close's
  // setFullscreen(false) and leave the window fullscreen with no
  // player. Here operations run in order, an operation superseded
  // before it starts is skipped, and desired() always reflects the
  // newest request synchronously (close paths read it).
  function createFullscreenSequencer(apply) {
    let seq = 0, desiredState = false, pending = 0;
    let chain = Promise.resolve();
    return {
      desired: () => desiredState,
      // True while a transition is queued or applying. Toggle
      // paths read desired() only then; with nothing pending, the
      // landed state is the truth and desired may be stale (an
      // opening requestFullscreen rejected for lack of a gesture
      // left desired=true over a windowed player, and the first
      // double-click then "exited" instead of entering).
      pending: () => pending > 0,
      // Reconcile desired with the landed state after a failed
      // apply, without queueing a new transition.
      sync(actual) { desiredState = !!actual; },
      set(on, opts) {
        desiredState = !!on;
        const want = !!on;
        const my = ++seq;
        pending++;
        chain = chain.then(async () => {
          try {
            if (my !== seq) return; // superseded before starting
            // Apply THIS request, not whatever desiredState has
            // become since: reading it late logged on=false for a
            // transition that entered fullscreen.
            await apply(want, opts);
          } catch { /* apply reconciles desired itself */ }
          // A newer request arrived while applying: its queued op
          // runs next and wins; nothing stale is re-applied here.
        }).finally(() => { pending--; });
        return chain;
      },
    };
  }

  // Playback session generations. Every Play (movie, episode, or
  // the same episode again) begins a new session token carrying
  // the FULL work identity (canonical id + season/episode). Async
  // work started for a session — a fresh-source retry hunt, late
  // discovery results — must check isCurrent(token) before it may
  // touch the player: checking only the series id let an episode-1
  // hunt overwrite episode 2 after the viewer moved on, and a
  // same-episode replay could be overwritten by the previous
  // session's stale signed URLs. Closing/manual opens invalidate.
  function createPlaybackSessions() {
    let gen = 0, current = null;
    return {
      begin(item, episode) {
        current = { gen: ++gen, identity: canonicalEpisodeId(item, episode) };
        return current;
      },
      invalidate() { gen++; current = null; },
      isCurrent(token) {
        return !!token && !!current
          && token.gen === current.gen
          && token.identity === current.identity;
      },
      current: () => current,
    };
  }

  // Lazy script loader with safe timeout/retry (hls.js). The old
  // loader raced one shared promise against a timeout: if the
  // script neither loaded nor errored, that promise stayed pending
  // forever and every later call re-raced the same dead attempt —
  // HLS could never recover without restarting the app. Here each
  // attempt is scoped: a timeout tears the attempt down (script
  // removed, handlers detached) so the next call injects afresh;
  // concurrent callers share the in-flight attempt (one injection,
  // deadline = the longest wait anyone asked for); a stale
  // attempt's late load/error can never settle or clear a newer
  // attempt. deps: { isReady(), inject(onload, onerror) -> {remove()} }.
  function createLazyScriptLoader(deps) {
    let attempt = null; // { id, promise, settle, handle, timer, deadline }
    let seq = 0;
    const finish = (att, ok) => {
      if (attempt !== att) return; // stale attempt: ignore entirely
      attempt = null;
      clearTimeout(att.timer);
      att.settle(ok || !!deps.isReady());
    };
    return {
      ensure(timeoutMs = 8000) {
        if (deps.isReady()) return Promise.resolve(true);
        if (!attempt) {
          const att = { id: ++seq, handle: null, timer: null,
            deadline: 0, settle: null, promise: null };
          att.promise = new Promise((resolve) => { att.settle = resolve; });
          attempt = att;
          try {
            att.handle = deps.inject(
              () => finish(att, true),
              () => finish(att, false));
          } catch { finish(att, false); }
          if (deps.isReady()) finish(att, true);
        }
        const att = attempt;
        if (!att) return Promise.resolve(!!deps.isReady());
        // One shared deadline per attempt: a caller willing to wait
        // longer extends it; nobody's shorter timeout kills the
        // attempt out from under the others.
        const want = Date.now() + Math.max(0, timeoutMs);
        if (want > att.deadline) {
          att.deadline = want;
          clearTimeout(att.timer);
          att.timer = setTimeout(() => {
            if (attempt !== att) return;
            attempt = null; // next ensure() retries with a fresh script
            try { att.handle?.remove?.(); } catch { /* already gone */ }
            att.settle(!!deps.isReady());
          }, Math.max(0, want - Date.now()));
        }
        return att.promise;
      },
      pending: () => !!attempt,
    };
  }

  // ---------- playback orchestrator ----------
  // Policy is explicit: bounded attempts (never an infinite retry
  // loop), a quality cap the user chose, a preferred audio language,
  // and a downgrade floor — a source below `minQuality` is only used
  // when nothing better exists, and the session flags it instead of
  // silently downgrading. `score(source)` is injected by the app
  // (reputation/health live there); selection itself is pure.
  const DEFAULT_POLICY = {
    maxAttempts: 20,
    qualityCap: 9999,
    preferredAudio: "original",
    minQuality: 0,
    allowEmbedFallback: false,
  };
  function selectSource(sources, policy = {}, score = () => 0, triedIds = new Set()) {
    const p = { ...DEFAULT_POLICY, ...policy };
    // Hard rule, not a policy knob: embed pages never play. Even
    // a caller passing allowEmbedFallback:true cannot revive them.
    const pool = (sources || []).filter((s) => s?.url
      && !triedIds.has(sourceIdentity(s)) && !triedIds.has(s.id ?? s.url)
      && s.kind !== "embed");
    if (!pool.length) return null;
    const audioRank = (s) => p.preferredAudio !== "original"
      && s.audioLang === p.preferredAudio ? 1 : 0;
    const qScore = (s) => {
      const q = s.quality || 480;
      return q <= p.qualityCap ? q : p.qualityCap - (q - p.qualityCap) / 4;
    };
    const ranked = [...pool].sort((a, b) =>
      (audioRank(b) - audioRank(a)) ||
      // Health is a tie-breaker dimension, bounded so reputation
      // can never bury a clearly higher quality stream.
      ((qScore(b) + Math.max(-180, Math.min(180, score(b))) + (b.kind === "direct" ? 90 : b.native ? 35 : 0))
        - (qScore(a) + Math.max(-180, Math.min(180, score(a))) + (a.kind === "direct" ? 90 : a.native ? 35 : 0))) ||
      ((a.order ?? 99) - (b.order ?? 99)));
    const best = ranked[0];
    const effQ = best.quality || 480;
    return { source: best, downgraded: effQ < p.minQuality, alternatives: ranked.length - 1 };
  }

  // One consistent playback session across source failures: position
  // is carried by the session, attempts are counted and bounded,
  // and every transition is recorded for Advanced diagnostics.
  class PlaybackSession {
    constructor(mediaId, policy = {}, score = () => 0) {
      this.mediaId = mediaId;
      this.policy = { ...DEFAULT_POLICY, ...policy };
      this.score = score;
      this.tried = new Set();
      this.attempts = 0;
      this.positionSec = 0;
      this.state = {}; // paused/volume/muted/rate/audio/subtitle
      this.generation = 0; // bumped on fresh hunt (expired URLs)
      this.current = null;
      this.downgraded = false;
      this.history = [];
      // Unified failover state machine (v1.6.5): one explicit
      // phase per session (this.state stays the player-state
      // object fail() carries across switches), so diagnostics and metrics never have
      // to infer "playing" from a URL merely existing. A source
      // is only confirmed when confirmPlaying() fires (real
      // `playing` event), never at extraction/selection time.
      this.phase = "discovering";
      this.confirmed = false;
      this.failovers = 0;
      this.failureCategories = {};
      this.startedAt = Date.now();
      this.firstFrameMs = null;
      // v1.8.4: every session/attempt is identifiable in the log
      // without exposing any URL; failed provider+host+container
      // combos with a non-transient category are not retried.
      this.sessionId = "s" + Date.now().toString(36)
        + Math.random().toString(36).slice(2, 8);
      this.attemptSeq = 0;
      this.currentAttemptId = null;
      this.exhausted = false; // one atomic exhaustion decision
      this.failedCombos = new Set();
    }
    transition(state, meta = {}) {
      const STATES = ["discovering", "preparing", "validating",
        "starting", "playing", "recovering", "completed", "failed"];
      if (!STATES.includes(state) || this.phase === state) return this.phase;
      // Terminal states are sticky: a late event from a dead
      // attempt must not resurrect a finished/failed session.
      if (this.phase === "completed" || this.phase === "failed")
        return this.phase;
      this.phase = state;
      this.history.push({ event: "state", state, ...meta });
      return this.phase;
    }
    // Attempt ownership (v1.8.17): an event only counts for the
    // attempt that is live right now. A late `playing` from a
    // replaced/exhausted attempt must not confirm, resurrect, or
    // feed reliability for a dead source.
    isCurrentAttempt(attemptId) {
      return !!attemptId && attemptId === this.currentAttemptId
        && this.phase !== "failed" && this.phase !== "completed";
    }
    invalidateAttempt(attemptId) {
      if (attemptId && attemptId !== this.currentAttemptId) return false;
      const had = this.currentAttemptId;
      this.currentAttemptId = null;
      return !!had;
    }
    // Authoritative exhaustion: never while an attempt can still
    // reach first frame, never over confirmed playback, and only
    // once — UI and session derive from this single decision.
    exhaust(reason = "all-sources-failed") {
      if (this.exhausted || this.currentAttemptId) return false;
      if (this.confirmed && this.phase === "playing") return false;
      this.exhausted = true;
      this.history.push({ event: "exhausted", reason });
      this.transition("failed", { reason });
      return true;
    }
    confirmPlaying(positionSec, ttffMs, attemptId) {
      if (this.phase === "failed" || this.phase === "completed")
        return this.phase; // stale success cannot resurrect
      if (attemptId && !this.isCurrentAttempt(attemptId))
        return this.phase; // belongs to a replaced attempt
      this.confirmed = true;
      if (Number.isFinite(positionSec) && positionSec > 0)
        this.positionSec = positionSec;
      if (this.firstFrameMs == null && Number.isFinite(ttffMs))
        this.firstFrameMs = Math.max(0, Math.round(ttffMs));
      this.transition("playing");
      return this.phase;
    }
    complete(reason = "ended") {
      this.currentAttemptId = null;
      this.transition("completed", { reason });
      return this.phase;
    }
    // Pick the next source to try, or null when exhausted/bounded.
    next(sources) {
      if (this.attempts >= this.policy.maxAttempts) {
        this.history.push({ event: "exhausted", reason: "max-attempts" });
        this.transition("failed", { reason: "max-attempts" });
        return null;
      }
      const pick = selectSource(sources, this.policy, this.score, this.tried);
      if (!pick) {
        this.history.push({ event: "exhausted", reason: "no-sources" });
        this.transition("failed", { reason: "no-sources" });
        return null;
      }
      this.attempts++;
      this.tried.add(sourceIdentity(pick.source));
      this.current = pick.source;
      this.downgraded = pick.downgraded;
      this.history.push({ event: "select", adapterId: pick.source.adapterId,
        kind: pick.source.kind, quality: pick.source.quality,
        attempt: this.attempts, downgraded: pick.downgraded });
      this.transition(this.attempts > 1 ? "recovering" : "starting");
      return pick;
    }
    // The single authority for attempts in the real playCandidate
    // path: claim() refuses duplicates (same stream identity,
    // whatever provider label it arrived under) and enforces the
    // same bounded limit failover uses. A fresh hunt after every
    // cached candidate failed bumps the generation: the same
    // stream identity may be claimed once more with its new signed
    // URL, but the attempt budget is NOT reset.
    claim(source, opts = {}) {
      if (!source?.url) return { ok: false, reason: "no-source" };
      // An explicit user pick (quality/dub/server sheet) may revisit
      // a tried stream; automatic failover may not.
      if (!opts.force && this.attempts >= this.policy.maxAttempts)
        return { ok: false, reason: "max-attempts" };
      const id = sourceIdentity(source);
      const key = id + "@" + this.generation;
      if (!opts.force && (this.tried.has(key)
          || this.tried.has(id) && this.generation === 0))
        return { ok: false, reason: "duplicate" };
      if (!opts.force && this.failedCombos.has(
          PlaybackSession.comboKey(source)))
        return { ok: false, reason: "duplicate-provider-failure" };
      this.attempts++;
      this.currentAttemptId = this.sessionId + "-a" + (++this.attemptSeq);
      this.tried.add(key);
      this.tried.add(id);
      this.current = source;
      this.history.push({ event: "select", adapterId: source.adapterId,
        kind: source.kind, quality: source.quality,
        attempt: this.attempts, generation: this.generation });
      this.transition(this.attempts > 1 && !opts.force
        ? "recovering" : "starting");
      return { ok: true, attempt: this.attempts,
        attemptId: this.currentAttemptId, sessionId: this.sessionId };
    }
    static comboKey(source) {
      let host = "";
      try {
        const raw = String(source?.rawUrl || source?.url || "");
        const u = new URL(raw);
        host = /mivo-stream\.localhost$/i.test(u.hostname)
          && u.searchParams.get("u")
          ? new URL(u.searchParams.get("u")).hostname : u.hostname;
      } catch { host = ""; }
      const path = String(source?.url || "").split(/[?#]/)[0].toLowerCase();
      const ext = (path.match(/\.([a-z0-9]{2,5})$/) || [])[1]
        || (source?.hls ? "m3u8" : "direct");
      return [String(source?.source || source?.label || "?").toLowerCase(),
        host.toLowerCase(), ext].join("|");
    }
    // Record a failure against provider+host+container only (never
    // a permanent provider blacklist): non-transient categories
    // exclude that combo for the rest of this session.
    noteFailure(source, category) {
      // wrong-work/trailer judge ONE stream, never its host
      // siblings (Made in Abyss mass-skip): stream-scoped only.
      if (source && isNonTransientFailure(category)
          && category !== "wrong-work" && category !== "trailer")
        this.failedCombos.add(PlaybackSession.comboKey(source));
      return this.failedCombos.size;
    }
    freshHunt() {
      this.generation++;
      this.history.push({ event: "fresh-hunt", generation: this.generation });
      return this.generation;
    }
    // A source failed mid-playback: remember where we were so the
    // replacement resumes at the same position with the same
    // pause/volume/rate/audio/subtitle state.
    fail(positionSec, state = {}, category = "unknown", attemptId) {
      // A stale failure must never punish the live attempt.
      if (attemptId && attemptId !== this.currentAttemptId)
        return false;
      this.currentAttemptId = null; // dead attempt owns nothing
      if (Number.isFinite(positionSec) && positionSec > 0)
        this.positionSec = positionSec;
      if (state && typeof state === "object")
        this.state = { ...this.state, ...state };
      const cat = String(category || "unknown").slice(0, 40);
      this.failureCategories[cat] = (this.failureCategories[cat] || 0) + 1;
      this.failovers++;
      this.history.push({ event: "fail", adapterId: this.current?.adapterId,
        category: cat, atSec: Math.round(this.positionSec) });
      this.current = null;
      this.transition(this.attempts >= this.policy.maxAttempts
        ? "failed" : "recovering", { category: cat });
      return true;
    }
    diagnostics() {
      return { mediaId: this.mediaId, phase: this.phase,
        confirmed: this.confirmed, failovers: this.failovers,
        failureCategories: { ...this.failureCategories },
        firstFrameMs: this.firstFrameMs,
        attempts: this.attempts,
        maxAttempts: this.policy.maxAttempts,
        current: this.current ? { adapterId: this.current.adapterId,
          kind: this.current.kind, container: this.current.container,
          quality: this.current.quality, audioLang: this.current.audioLang } : null,
        downgraded: this.downgraded, history: [...this.history] };
    }
  }


  // ---------- seasons vs derived part-entries ----------
  // No user option (user correction, v1.1.8): an ordinary season
  // always lives inside its series page. Only a season/part that
  // was released with its own identity package — its own title
  // (e.g. JoJo's "Stone Ocean", "Steel Ball Run"), its own poster,
  // and its own banner/trailer — also appears as a derived entry
  // beside the parent work, labelled as the sequel of the season
  // before it. A sequel/spin-off/derived work from relations data
  // is an independent work and is never classified as a season.
  function seasonsOf(episodes) {
    return [...new Set((episodes || []).map((e) => e.season))]
      .filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  }
  // watchedLabels: Set of "S<season> E<episode>" for the parent series.
  function seasonSummary(episodes, season, watchedLabels) {
    const eps = (episodes || []).filter((e) => e.season === season)
      .sort((a, b) => a.episode - b.episode);
    const watched = eps.filter((e) =>
      watchedLabels?.has(`S${e.season} E${e.episode}`)).length;
    return { season, total: eps.length, watched,
      complete: eps.length > 0 && watched === eps.length,
      next: eps.find((e) => !watchedLabels?.has(`S${e.season} E${e.episode}`)) || null };
  }
  // AniList MediaRelation -> Mivo relation kind. Unknown/other
  // relations stay "other" (related work), never a season.
  const RELATION_KINDS = { SEQUEL: "sequel", PREQUEL: "prequel",
    // Wikidata P155/P156: the related work this one follows came
    // before it (prequel); the work that follows this one is its
    // sequel. CamelCase spellings from that path normalize too.
    FOLLOWS: "prequel", FOLLOWED_BY: "sequel", FOLLOWEDBY: "sequel",
    PART_OF: "partOf", PARTOF: "partOf", BASED_ON: "basedOn",
    BASEDON: "basedOn", INSPIRED_BY: "inspiredBy", INSPIREDBY: "inspiredBy",
    SPINOFF: "spinOff", DERIVATIVE: "derivative", SIDE_STORY: "sideStory", SIDESTORY: "sideStory",
    SPIN_OFF: "spinOff", SIDE_STORY: "sideStory", PARENT: "parent",
    ALTERNATIVE: "alternative", SUMMARY: "summary", COMPILATION: "summary",
    ADAPTATION: "adaptation", SOURCE: "source", CHARACTER: "character",
    CONTAINS: "other", OTHER: "other" };
  function relationKind(raw) {
    return RELATION_KINDS[String(raw || "").toUpperCase()] || "other";
  }
  const isSeasonRelation = () => false; // relations are works, not seasons
  // Season structure learned from details fetches. Derived
  // part-entries are presentation clones: same parent id, so
  // lists, favorites and watch progress stay canonical.
  function seasonIndexEntry(episodes) {
    const bySeason = new Map();
    for (const e of episodes || []) {
      if (!Number.isFinite(e?.season)) continue;
      if (!bySeason.has(e.season)) bySeason.set(e.season, []);
      bySeason.get(e.season).push(e);
    }
    return [...bySeason.entries()].sort((a, b) => a[0] - b[0])
      .map(([season, eps]) => {
        const sorted = [...eps].sort((a, b) => a.episode - b.episode);
        const year = sorted.map((e) => String(e.released || "").slice(0, 4))
          .find((y) => /^\d{4}$/.test(y)) || null;
        return { season, count: sorted.length, year,
          thumb: sorted.find((e) => e.thumbnail_url)?.thumbnail_url || null,
          poster: null, backdrop: null, trailer: null,
          summary: null, name: null };
      });
  }
  // indexById: { [parentId]: seasonIndexEntry(...) } learned from
  // details fetches (catalog metas carry no episode/season data).
  // A series whose seasons are not known yet, or that has a single
  // season, stays one entry — never a guessed split.
  // Duplicate fix (v1.1.0): one entry per (canonical id, season).
  // A bare parent card never sits beside its own season entries,
  // and the same season arriving twice (two rails/feeds merged, a
  // pre-expanded entry plus its parent) collapses to one card,
  // keeping the richer copy.
  const entryKey = (i) => canonicalMediaId(i) + "|"
    + (i?._seasonEntry ? i._seasonEntry.season : "");
  function dedupeCatalogEntries(items) {
    // The parent work and its derived part-entries coexist (the
    // parent is the whole series; a derived entry is the named
    // part released with its own identity). Only true duplicates
    // of the same (work, season) collapse.
    const byKey = new Map(), order = [];
    for (const i of items || []) {
      if (!i) continue;
      const k = entryKey(i), prev = byKey.get(k);
      if (!prev) { byKey.set(k, i); order.push(k); continue; }
      const rich = (x) => [x.poster_url, x.backdrop_url, x.overview,
        x.rating, x._seasonEntry?.poster].filter(Boolean).length;
      if (rich(i) > rich(prev)) byKey.set(k, { ...prev, ...i });
    }
    return order.map((k) => byKey.get(k));
  }
  // A season qualifies as a derived entry with its own identity:
  // its own poster AND its own non-generic title (Golden Wind,
  // Stone Ocean, Steel Ball Run). v1.6.7 additionally demanded a
  // learned own trailer, but trailer search only proved Stone
  // Ocean (Netflix trailer wording) and left Golden Wind etc.
  // unseparated — his 2026-12-16 screenshot. The trailer is still
  // learned and shown when found; it is not the gate. Generic
  // season labels never qualify, and a derived entry still never
  // borrows the parent's banner/trailer/overview.
  const GENERIC_SEASON_NAME =
    /^(season|series|part|volume|chapter|cour|book)\s*\d+$/i;
  function isDerivedSeason(item, s) {
    if (!item || !s || !(s.season > 0)) return false;
    const posterOwn = !!s.poster && s.poster !== item.poster_url;
    if (!posterOwn) return false;
    const name = String(s.name || "").trim();
    const nameOwn = !!name && !GENERIC_SEASON_NAME.test(name)
      && name.toLowerCase() !== String(item.title || "").trim().toLowerCase();
    const bannerOwn = !!s.backdrop && s.backdrop !== item.backdrop_url;
    const trailerOwn = !!s.trailer
      && s.trailer !== item.trailer_youtube_id;
    return nameOwn || (bannerOwn && trailerOwn);
  }
  // Season selector plan (v1.6.8, his Steel Ball Run example):
  // picking a derived part in the season row navigates to that
  // part's OWN page (its banner, description and trailer), while
  // an ordinary season switches the episode list in place. The
  // watch page never navigates away mid-playback. The first
  // season is the original work the parent page already is.
  function seasonSelectorPlan(item, seasons, metaBySeason, view) {
    const nums = (seasons || []).filter((n) => n > 0);
    return (seasons || []).map((season) => {
      const meta = metaBySeason?.[season] || null;
      const prev = nums.filter((n) => n < season).at(-1) ?? null;
      const derived = view !== "watch" && prev !== null
        && isDerivedSeason(item, meta);
      return { season, derived,
        name: derived ? String(meta.name || "").trim() || null : null };
    });
  }
  // A derived part page's own art/description: its poster, its
  // banner (own backdrop, else a still from its own episodes),
  // its summary. Never the parent's backdrop or overview — that
  // borrowing was the reported glitch. Poster may fall back to
  // the series poster only when the part has none learned yet.
  function seasonPageArt(item, meta, thumbUrl) {
    return {
      title: meta?.name || null,
      poster: meta?.poster || thumbUrl || null, // never parent collage
      posterOwn: !!meta?.poster,
      backdrop: meta?.backdrop || thumbUrl || null,
      overview: meta?.summary || null,
    };
  }
  function expandSeasonEntries(items, indexById) {
    const out = [];
    for (const item of items || []) {
      if (!item || item.media_type !== "series" || item._seasonEntry) {
        out.push(item); continue;
      }
      out.push(item); // the parent work always stays one entry
      const learned = indexById?.[item.id] || [];
      const seasons = learned.length > 1 ? learned
        : item.episodes?.length ? seasonIndexEntry(item.episodes) : learned;
      if (seasons.length <= 1) continue;
      const nums = seasons.map((x) => x.season).filter((n) => n > 0);
      for (const s of seasons) {
        const prev = nums.filter((n) => n < s.season).at(-1) ?? null;
        // The first season is the original work the parent already
        // represents; only a later named part becomes derived.
        if (prev === null || !isDerivedSeason(item, s)) continue;
        out.push({ ...item,
          title: s.name || item.title,
          year: s.year || item.year,
          poster_url: s.poster,
          // No inherited parent art: poster_alt_url/logo_url from
          // the spread made a failed season poster silently pull
          // the PARENT poster (duplicate cards in his screenshot).
          poster_alt_url: null, logo_url: null,
          // Banner: the part's own landscape banner when known,
          // else the series backdrop — never a stretched poster.
          // No parent fallbacks: a derived part showing the
          // parent's banner/trailer/overview is the glitch he
          // reported. Its own episode still may stand in as art.
          backdrop_url: s.backdrop || s.thumb || null,
          trailer_youtube_id: s.trailer || null,
          overview: s.summary || null,
          // Keep every season/episode: selector must list from
          // season 1, never a window starting at the derived part.
          episodes: item.episodes,
          _seasonEntry: { season: s.season, count: s.count,
            year: s.year, thumb: s.thumb, poster: s.poster,
            backdrop: s.backdrop || null, trailer: s.trailer || null,
            summary: s.summary || null, name: s.name || null,
            parentTitle: item.title,
            relationKind: "sequel", sequelOfSeason: prev } });
      }
    }
    return dedupeCatalogEntries(out);
  }
  // Polish: related works are grouped for display (mainline story,
  // spin-offs, derived/adapted works, alternative versions), deduped
  // across providers, and ordered chronologically inside each group.
  const RELATION_GROUPS = { prequel: "mainline", parent: "mainline",
    follows: "mainline", sequel: "mainline", followedBy: "mainline",
    partOf: "mainline", spinOff: "spinoff", sideStory: "spinoff",
    character: "spinoff", derivative: "derived", basedOn: "derived",
    inspiredBy: "derived", adaptation: "derived", source: "derived",
    alternative: "versions", summary: "versions", other: "versions" };
  const relationGroup = (kind) => RELATION_GROUPS[kind] || "versions";
  const REL_PRIORITY = ["parent","prequel","follows","sequel","followedBy",
    "partOf","spinOff","sideStory","derivative","basedOn","inspiredBy",
    "adaptation","source","character","alternative","summary","other"];
  function groupRelatedWorks(list) {
    const byKey = new Map();
    for (let i of list || []) {
      if (!i?.id || !i?.title) continue;
      i = { ...i, _relationKind: relationKind(i._relationKind) };
      // Same work under two provider ids (AniList sequel entry vs
      // IMDb clone) must not appear twice: title+year is a second
      // identity when both are known.
      const titleKey = normTitle(i.title) && i.year
        ? `t:${normTitle(i.title)}:${String(i.year).slice(0, 4)}` : null;
      const key = [...byKey.keys()].find((k) => k === String(i.id).toLowerCase()
        || (titleKey && byKey.get(k)._titleKey === titleKey))
        || String(i.id).toLowerCase();
      i = { ...i, _titleKey: titleKey };
      const prev = byKey.get(key);
      if (!prev) { byKey.set(key, { ...i }); continue; }
      // Same work from two providers: keep richer metadata and the
      // most specific relation kind, never a duplicate card.
      const merged = { ...i, ...Object.fromEntries(Object.entries(prev)
        .filter(([, v]) => v !== null && v !== undefined && v !== "")) };
      const rank = (k) => { const n = REL_PRIORITY.indexOf(k);
        return n < 0 ? 99 : n; };
      merged._relationKind = rank(prev._relationKind) <= rank(i._relationKind)
        ? prev._relationKind : i._relationKind;
      byKey.set(key, merged);
    }
    const order = ["mainline", "spinoff", "derived", "versions"];
    const year = (i) => parseInt(i.year, 10) || 9999;
    return order.map((group) => ({ group, items: [...byKey.values()]
      .filter((i) => relationGroup(i._relationKind) === group)
      // Chronological, and inside one franchise the season/part
      // order decides before the alphabet (v1.8.38: split-cour
      // parts of one season share a year and scrambled).
      .sort((a, b) => year(a) - year(b)
        || compareFranchiseOrder(a, b)
        || String(a.title).localeCompare(String(b.title))) }))
      .filter((g) => g.items.length);
  }

  // Honest Match %: the old mapping turned a 0.18 affinity score
  // into "60% Match", which is misleading. The percentage is the
  // score itself, and below 45% there is no match worth claiming.
  function honestMatch(score) {
    if (!Number.isFinite(score) || score < 0.45) return null;
    return Math.min(99, Math.round(score * 100));
  }

  // ---------- anime vs animation ----------
  // Anime is Japanese animation; every other animated work (South
  // Park, Rick and Morty, Pixar, donghua, aeni…) is Animation and
  // belongs in its own section, never in Anime. The old test —
  // genre includes Animation — put western cartoons in the Anime
  // tab, the home Anime rail and My Anime Library. Classification
  // needs proof of Japanese origin: an AniList/MAL identity, Japan
  // as the primary (first) production country, Japanese as the
  // original language with no conflicting country, or native/
  // romaji titles from AniList. A later co-production credit does
  // not make a western cartoon anime (The Grinch: US, France,
  // Japan). Animated works with no origin data at all classify as
  // Animation, not Anime: the Anime section only shows verified
  // anime, and the work stays findable under Animation.
  function animationKind(item) {
    if (!item) return null;
    const id = String(item.id || "");
    if (/^(anilist|mal):\d+$/.test(id) || item.mal_id) return "anime";
    const animated = (item.genres || [])
      .some((g) => String(g).trim().toLowerCase() === "animation");
    if (!animated) return null;
    const countries = String(item.country || "").split(",")
      .map((c) => c.trim().toLowerCase()).filter(Boolean);
    const japanese = /japanese|日本語|^ja$/i.test(String(item.language || ""));
    if (countries[0] === "japan") return "anime";
    if (!countries.length && (japanese || item.nativeTitle || item.romajiTitle))
      return "anime";
    return "animation";
  }
  const isAnimeWork = (item) => animationKind(item) === "anime";
  const isAnimationWork = (item) => animationKind(item) === "animation";
  const isAnimatedWork = (item) => animationKind(item) !== null;

  // ---------- back-navigation stack ----------
  // Entries are opaque page snapshots owned by the UI; the stack
  // policy is pure: consecutive duplicates (same key) replace the
  // top instead of stacking — re-entering the watch page
  // or re-rendering must not make Back land on the same page twice
  // — and the stack is bounded so a long session cannot grow it
  // without limit. Back pops the previous page; it never invents
  // a Home/Discover landing.
  function navPush(stack, entry, cap = 60) {
    const out = [...(stack || [])];
    if (!entry) return out;
    if (out.length && entry.key && out[out.length - 1].key === entry.key)
      out[out.length - 1] = entry;
    else out.push(entry);
    while (out.length > cap) out.shift();
    return out;
  }

  // ---------- anime library / filter model ----------
  const ANIME_LIB_STATUSES = ["watching","completed","planning","hold","dropped"];
  const animeLibStatus = (v) => ANIME_LIB_STATUSES.includes(v) ? v : null;
  function animeMatches(item, f = {}) {
    if (!item) return false;
    if (f.genre && !(item.genres || []).includes(f.genre)
        && !(item.tags || []).includes(f.genre)) return false;
    if (f.format && f.format !== "any" && item.format !== f.format) return false;
    if (f.status && f.status !== "any" && item.status !== f.status) return false;
    if (f.season && f.season !== "any" && item.season !== f.season) return false;
    if (f.studio && f.studio !== "any" && item.studio !== f.studio) return false;
    if (f.eps && f.eps !== "any") { const n = item.episodesTotal || 0;
      if (!n) return false;
      if (f.eps === "short" && n > 13) return false;
      if (f.eps === "mid" && (n < 14 || n > 26)) return false;
      if (f.eps === "long" && n < 27) return false; }
    return true;
  }
  function sortAnime(items, mode) {
    const r = (i) => parseFloat(i.rating) || 0;
    const y = (i) => parseInt(i.year, 10) || 0;
    const cmp = { popularity: (a,b) => (b.popularity||0)-(a.popularity||0),
      rating: (a,b) => r(b)-r(a), date: (a,b) => y(b)-y(a),
      az: (a,b) => String(a.title).localeCompare(String(b.title)) }[mode]
      || ((a,b) => (b.popularity||0)-(a.popularity||0));
    return [...(items || [])].sort(cmp);
  }


  // ---------- smart algorithms (v1.2.2) ----------
  // Pure, unit-tested scoring used by recommendations and by the
  // server hunt: title/episode matching, Bayesian server health with
  // failure-streak cooldown, MMR diversity re-ranking, and failover
  // host interleaving. No I/O, no UI, no provider specifics.
  const titleTokens = (s) => normTitle(s).split(" ").filter(Boolean);
  // Sites index the SHORT name ("Re:Zero"), not the catalogue's
  // full "Re: Zero - Starting Life in Another World". The core is
  // the part before a colon/dash subtitle, kept only when it is at
  // least two tokens (a one-word core like "Mission" is generic).
  function coreTitle(title) {
    const raw = String(title || "").trim();
    const all = titleTokens(raw);
    // Accumulate separator parts: "Re: Zero - Starting..." has its
    // colon INSIDE the short name, so the first part alone ("Re")
    // is one token; "Re Zero" is the core. "Mission: Impossible"
    // never qualifies (its only >=2-token prefix is the full title).
    // v1.8.117 Frieren: a single long distinctive core token
    // ("Frieren: Beyond Journey's End") IS the short name sites
    // index; requiring two tokens made core empty and the correct
    // "Frieren"/"Sousou no Frieren" results score -Infinity.
    const firstPart = titleTokens(raw.split(/\s*[:\u2013\u2014]\s*|\s+-\s+/)[0]);
    if (firstPart.length === 1 && firstPart[0].length >= 6
        && !["mission","spider","captain","doctor","professor",
          "inspector","detective"].includes(firstPart[0])
        && all.length > 1) return firstPart[0];
    let acc = [];
    for (const part of raw.split(/\s*[:\u2013\u2014]\s*|\s+-\s+/)) {
      acc = acc.concat(titleTokens(part));
      if (acc.length >= 2)
        return acc.length < all.length ? acc.join(" ") : "";
    }
    return "";
  }
  // Hunt queries, best first: short core name before the full
  // catalogue title (searching 195 sites for the 7-word title +
  // season/episode numbers returned "no match" everywhere in his
  // Re:Zero screenshot), then full title, episode and alt titles.
  function huntTitleQueries(title, opts = {}) {
    const clean = titleTokens(title).join(" ");
    const core = coreTitle(title);
    const ep = opts.episode, se = opts.season;
    const out = [];
    const push = (q) => { q = String(q || "").trim();
      if (q && !out.includes(q)) out.push(q); };
    // Anime film (v1.8.109): the subtitle IS the identity, so
    // the full title and alt titles go foreground and the plain
    // franchise core only enriches behind them. Core-first
    // surfaced the TV series entry and a sibling compilation
    // film for Made in Abyss: Mezameru Shinpi in his log.
    const animeFilm = ep == null && opts.anime && core;
    if (animeFilm) {
      push(clean);
      for (const alt of opts.altTitles || [])
        push(titleTokens(alt).join(" "));
      push(core);
    } else if (!opts.anime && core && !core.includes(" ")
        && clean.split(" ").length === 2) {
      // v1.8.133 live-action franchise subtitle (Dexter:
      // Resurrection): the one-word core is the parent series,
      // identity-rejected everywhere; full title first.
      push(clean);
      push(core);
    } else {
      if (core) push(core);
      push(clean);
    }
    // Season-qualified query (v1.8.8): plain title search returns
    // the NEWEST season's entry first on anime sites, so asking
    // for S1E10 opened the season-3 page and played its episode
    // 10 under an S1 label (his Grand Blue screenshot). Naming
    // the season in the second foreground query surfaces the
    // right season's own entry.
    if (ep != null && se != null && se > 0) push(`${core || clean} season ${se}`);
    // Named-part seasons (v1.8.99, his JoJo S5E1 frame playing
    // S1E1): anime sites index each part as its own named work
    // ("JoJo's Bizarre Adventure: STONE OCEAN"), never as
    // "season 5". The catalogue episode/season name is the
    // identity that surfaces the right part's entry.
    if (ep != null && se != null && se > 1 && opts.episodeName) {
      const name = titleTokens(opts.episodeName).join(" ");
      const q = `${core || clean} ${name}`.trim();
      // Foreground, right behind the core query: buried in the
      // background wave it would only run after the plain
      // first-part entry already answered.
      if (name && name !== clean && !out.includes(q))
        out.splice(Math.min(1, out.length), 0, q);
    }
    if (ep != null) {
      if (core) push(`${core} ${ep}`);
      push(`${clean} ${se ?? ""} ${ep}`.replace(/\s+/g, " ").trim());
    } else if (opts.year) push(`${clean} ${opts.year}`);
    // v1.8.134 Fool Night: alt titles must survive as queries.
    // normTitle strips Japanese entirely, so the native title
    // produced an empty query; romaji macrons fold to a single
    // vowel (Fūru -> furu) while sites index fuuru. Expand
    // macrons from the RAW string, keep native verbatim, and
    // put the first romaji spelling in the foreground wave.
    const MACRON = { "ā":"aa","ē":"ee","ī":"ii","ō":"oo","ū":"uu",
      "â":"aa","ê":"ee","î":"ii","ô":"oo","û":"uu" };
    const altQueries = [];
    for (const alt of opts.altTitles || []) {
      const raw = String(alt || "").trim();
      if (!raw) continue;
      if (!/[a-z]/i.test(raw)) { altQueries.push(raw); continue; }
      const long = raw.toLowerCase()
        .replace(/[āēīōūâêîôû]/g, (c) => MACRON[c]);
      for (const v of [titleTokens(long).join(" "),
        titleTokens(long.replace(/oo/g, "ou").replace(/ee/g, "ei")).join(" "),
        titleTokens(raw).join(" ")])
        if (v && !altQueries.includes(v)) altQueries.push(v);
    }
    if (opts.anime && altQueries.length) {
      const first = altQueries[0];
      if (!out.includes(first)) out.splice(Math.min(1, out.length), 0, first);
    }
    for (const v of altQueries.slice(0, 6))
      push(ep != null ? `${v} ${ep}` : v);
    const toks = titleTokens(title);
    // Long movie titles (v1.8.103, his Harry Potter frame): SFlix
    // search returns nothing for the full "harry potter and the
    // sorcerers stone" but the work for "harry potter and" (live
    // verified 2026-12-19; slug is philosophers-stone). The short
    // query must be foreground, not buried behind the full title
    // and year variants that already read no-results.
    if (!core && toks.length > 4) {
      const short = toks.slice(0, 3).join(" ");
      if (!out.includes(short)) out.splice(Math.min(1, out.length), 0, short);
    }
    return out;
  }
  // CloudStream-style progressive loadLinks budget (v1.7.9): a
  // provider's first queries are the foreground wave that can
  // start playback; the rest are background enrichment. His
  // BoJack screenshot sat at 29.9s / 74 sources because every
  // provider burned every plain + dub query (each racing up to
  // three search templates in Rust) before anything could win.
  // Nothing is dropped: background queries still run when the
  // foreground found nothing, and top providers still hunt a
  // dub behind playback for the panel.
  function huntQueryPlan(plainQueries, dubQueries, dubChosen) {
    const plain = [...new Set((plainQueries || []).filter(Boolean))];
    const dub = [...new Set((dubQueries || []).filter(Boolean))]
      .filter((q) => !plain.includes(q));
    // v1.8.45: dub queries come back as their own list. They used to be
    // buried at the end of `background`, where a provider that had
    // already opened five pages never reached them - so a title's dubs
    // were only ever found by luck. huntDubs() now runs them as their
    // own bounded pass with their own budget.
    if (dubChosen) {
      const foreground = [...dub.slice(0, 3), ...plain.slice(0, 1)];
      return { foreground, dub,
        background: [...dub.slice(3), ...plain.slice(1)]
          .filter((q) => !foreground.includes(q)) };
    }
    const foreground = plain.slice(0, 2);
    return { foreground, dub,
      background: plain.slice(2).filter((q) => !foreground.includes(q)) };
  }
  // v1.8.45: the dub queries for one title, as data. The site indexes the
  // work's own title with a dub word next to it, not the season and
  // episode, so the episode is deliberately not part of the query.
  function dubQueries(opts = {}) {
    const title = String(opts.title || "").trim();
    if (!title) return [];
    const lang = String(opts.lang || "ar");
    const words = {
      ar: ["مدبلج", "دبلجة", "مدبلجة"],
      en: ["dubbed"],
      fr: ["vf", "doublé"],
      es: ["doblado"],
      pt: ["dublado"],
      de: ["german dub"],
      it: ["italiano"],
      tr: ["dublaj"],
      hi: ["hindi dubbed"],
    }[lang] || [`${lang} dub`];
    const out = [];
    for (const w of words) {
      const q = `${title} ${w}`.replace(/\s+/g, " ").trim();
      if (!out.includes(q)) out.push(q);
      if (out.length >= 3) break;
    }
    return out;
  }
  // Absolute release time for a hunt lane slot. The tail does
  // NOT all fire the moment a stream lands (that flood competed
  // with the first segment): after firstStreamAt it is staggered
  // per slot, capped so enrichment still completes.
  function huntLaneTargetMs(opts = {}) {
    const index = opts.index ?? 0, fast = opts.fastLane ?? 5;
    const startedAt = opts.startedAt ?? 0;
    if (index < fast) return startedAt;
    const tailAfterMs = opts.tailAfterMs ?? 3500;
    const stagger = Math.min(9000, (index - fast) * 300);
    let target = startedAt + tailAfterMs + stagger;
    if (opts.firstStreamAt) {
      const behind = opts.firstStreamAt
        + Math.min(8000, (index - fast + 1) * 350);
      target = Math.max(target, behind);
    }
    return target;
  }
  // Latin slug of a result URL: Arabic-titled cards ("\u0631\u064a\u0632\u064a\u0631\u0648")
  // still carry /re-zero-episode-2/ in the URL, and that slug is
  // matchable when the visible title is not.
  function resultSlugTitle(url) {
    try {
      const path = new URL(String(url || "")).pathname;
      // Last TWO segments: the season often lives in the parent
      // (/grand-blue-season-3/episode-10) while the leaf only
      // names the episode — leaf-only scoring saw a perfect
      // episode match on the wrong season (v1.8.8).
      const seg = path.split("/").filter(Boolean).slice(-2).join(" ");
      return decodeURIComponent(seg).replace(/[-_]+/g, " ").trim();
    } catch { return ""; }
  }
  // Season explicitly named in a result title/slug: "Season 3",
  // "3rd Season", "S3", "S03E10", "الموسم الثالث". Null when the
  // result does not name a season at all (a plain series page).
  const AR_SEASON_ORDINALS = { "الأول": 1, "الاول": 1, "الثاني": 2,
    "الثالث": 3, "الرابع": 4, "الخامس": 5, "السادس": 6, "السابع": 7,
    "الثامن": 8, "التاسع": 9, "العاشر": 10 };
  function explicitSeasonOf(text) {
    const raw = String(text || "").toLowerCase();
    let m = raw.match(/\b(?:season|الموسم|موسم)\s*0*(\d{1,2})\b/);
    if (m) return +m[1];
    m = raw.match(/\b(\d{1,2})(?:st|nd|rd|th)\s+season\b/);
    if (m) return +m[1];
    m = raw.match(/\bs0*(\d{1,2})(?:\s*e0*\d{1,3})?\b/);
    if (m) return +m[1];
    m = raw.match(/(?:الموسم|موسم)\s+(\S+)/);
    if (m && AR_SEASON_ORDINALS[m[1]]) return AR_SEASON_ORDINALS[m[1]];
    return null;
  }
  // Season/part identity a title names (v1.8.38, his Attack on
  // Titan report: ordering all broken, S1E1 opening an unknown
  // episode). AniList splits a season into cour entries that
  // renumber from E1 ("Season 3 Part 2", "The Final Season
  // Part 2"), while Cinemeta/TVMaze keep one season numbered
  // through (S3E13, S4E17). explicitSeasonOf saw neither
  // "Final Season" (no digit) nor "Part 2", so a Final Season
  // Episode 1 page scored exactly like the real S1E1 page and
  // whichever provider answered first played. This parses the
  // full identity; null when the title names none of it.
  function seasonPartOf(text) {
    const raw = String(text || "").toLowerCase();
    const season = explicitSeasonOf(raw);
    const final = /\bfinal\s+season\b/.test(raw)
      || /(?:الموسم|موسم)\s+(?:الأخير|الاخير)/.test(raw);
    let part = null;
    let m = raw.match(/\bpart\s*0*(\d{1,2})\b/);
    if (m) part = +m[1];
    else if ((m = raw.match(/(?:الجزء|جزء)\s*0*(\d{1,2})\b/))) part = +m[1];
    else if ((m = raw.match(/(?:الجزء|جزء)\s+(\S+)/))
        && AR_SEASON_ORDINALS[m[1]]) part = AR_SEASON_ORDINALS[m[1]];
    if (season == null && !final && part == null) return null;
    return { season, part, final };
  }
  // Does a result's named season/part identity contradict the
  // wanted work? opts: season/episode (primary numbering),
  // altEpisodes (the same episode under the other numbering —
  // part-local vs season-through), seasonCount (parent total
  // when known), offset (part-local -> season-through shift
  // when proven from the parent structure). Unknown identity
  // on the result stays allowed only when the wanted work
  // itself names no part/final: a plain page for a Part 2 /
  // Final Season entry is the earlier season's page.
  function episodeIdentityConflict(wantTitles, gotText, opts = {}) {
    if (opts.episode == null) return false;
    const wants = (Array.isArray(wantTitles) ? wantTitles : [wantTitles])
      .map((w) => seasonPartOf(w)).filter(Boolean);
    const want = wants.length ? {
      season: wants.find((w) => w.season != null)?.season ?? null,
      part: wants.find((w) => w.part != null)?.part ?? null,
      final: wants.some((w) => w.final) } : null;
    const got = seasonPartOf(gotText);
    const named = explicitEpisodeNumbers(gotText).named;
    const alt = Array.isArray(opts.altEpisodes) ? opts.altEpisodes : [];
    if (got?.final && !want?.final) {
      // The final season is the LAST season: it can only serve
      // a hunt for that season (proven by the parent count),
      // never S1..S(n-1) — his S1E1 opening the Final Season.
      const lastSeason = opts.seasonCount != null
        && opts.season === opts.seasonCount;
      if (!lastSeason) return true;
    }
    if (want?.final && !got?.final) {
      // A numbered page can be the final season under its
      // number (Season 4) when that number is not proven to
      // be an earlier season; a plain page cannot.
      if (got?.season == null) return true;
      if (opts.seasonCount != null && got.season !== opts.seasonCount)
        return true;
    }
    if (got?.part != null) {
      if (want?.part != null) {
        if (got.part !== want.part) return true;
        if (want.season != null && got.season != null
            && got.season !== want.season) return true;
      } else if (got.part > 1) {
        // Part 2 Episode 1 is not Season Episode 1; it only
        // serves a season-through hunt when a proven offset
        // lands it exactly on the wanted episode.
        const proven = opts.offset != null && named.length
          && named.some((e) => e + opts.offset === opts.episode);
        if (!proven) return true;
      }
    } else if (want?.part != null && want.part > 1) {
      // Wanted Part 2, result names no part: only a
      // season-through page naming the parent episode number
      // (S3E13 for Part 2 E1) is the same episode; a page
      // naming the local number is Part 1's episode.
      const parentEp = alt.find((e) => e !== opts.episode);
      if (!(got?.season != null && parentEp != null
          && named.includes(parentEp))) return true;
    }
    return false;
  }
  // Map a split-cour AniList entry onto the parent season
  // structure (Cinemeta/TVMaze episodes) from real data only:
  // the named/final season, and for Part 2+ the offset proven
  // by the part's premiere year + episode count lining up
  // inside that season. No proof, no mapping (null) — the
  // hunt then relies on part/final identity alone and fails
  // honestly instead of playing Part 1. Attack on Titan:
  // Season 3 Part 2 (2019, 10 eps) -> S3 offset 12;
  // The Final Season Part 2 (2022, 12) -> S4 offset 16.
  function seasonPartMapping(episodes, item = {}) {
    const info = seasonPartOf(item.title);
    if (!info || (info.season == null && !info.final)) return null;
    const rows = (Array.isArray(episodes) ? episodes : [])
      .map((e) => ({ season: +e?.season,
        episode: +(e?.episode ?? e?.number),
        year: parseInt(String(e?.released || e?.airdate || "")
          .slice(0, 4), 10) || null }))
      .filter((e) => e.season >= 1 && e.episode >= 1);
    if (!rows.length) return null;
    const seasonCount = Math.max(...rows.map((e) => e.season));
    const season = info.season ?? (info.final ? seasonCount : null);
    if (!season || season > seasonCount) return null;
    const inSeason = rows.filter((e) => e.season === season)
      .sort((a, b) => a.episode - b.episode);
    if (!inSeason.length) return null;
    const part = info.part ?? 1;
    if (part <= 1)
      return { season, offset: 0, part, final: !!info.final, seasonCount };
    const year = parseInt(String(item.year || "").slice(0, 4), 10) || null;
    const count = (item.episodes || []).length || item.episodesTotal || null;
    if (!year || !count) return null;
    const offset = inSeason.filter((e) => e.year && e.year < year).length;
    const first = inSeason[offset];
    if (!offset || !first || first.year !== year) return null;
    if (inSeason.length - offset < count) return null;
    const slice = inSeason.slice(offset, offset + count);
    if (slice.some((e) => e.year && e.year < year)) return null;
    // The episode right before the part must be an earlier
    // release, or the "offset" is just a mid-season year tick.
    if (!(inSeason[offset - 1].year < year)) return null;
    return { season, offset, part, final: !!info.final, seasonCount };
  }
  // Chronological order inside one franchise: plain/first
  // season, then Season 2, Season 3 Part 1, Part 2, ...,
  // Final Season last. Returns 0 when the titles are not the
  // same core work, so unrelated rows keep their own order.
  function franchiseCore(title) {
    return normTitle(title)
      .replace(/\b(?:the\s+)?final\s+season\b/g, " ")
      .replace(/\b\d{1,2}(?:st|nd|rd|th)\s+season\b/g, " ")
      .replace(/\bseason\s*\d{1,2}\b/g, " ")
      .replace(/\bpart\s*\d{1,2}\b/g, " ")
      .replace(/\s+/g, " ").trim();
  }
  function franchiseOrderKey(title) {
    const info = seasonPartOf(title);
    const season = info?.final ? 99 : (info?.season ?? 1);
    return [season, info?.part ?? 1];
  }
  function compareFranchiseOrder(a, b) {
    const ca = franchiseCore(a?.title), cb = franchiseCore(b?.title);
    if (!ca || ca !== cb) return 0;
    const ka = franchiseOrderKey(a.title), kb = franchiseOrderKey(b.title);
    return ka[0] - kb[0] || ka[1] - kb[1]
      || (parseInt(a.year, 10) || 9999) - (parseInt(b.year, 10) || 9999);
  }
  // Episode list hygiene (v1.8.38): one row per season+episode
  // in release order. Catalog videos can repeat an episode
  // (special + regular listing) or arrive out of order, and
  // the list rendered that verbatim — "ordering is all
  // broken". The richer duplicate (name/overview/still/rating)
  // wins; nothing is invented.
  function normalizeEpisodes(episodes) {
    const byKey = new Map();
    const rich = (e) => [e.name && !/^episode\s*\d+$/i.test(e.name),
      e.overview, e.thumbnail_url, +e.rating > 0, e.released]
      .filter(Boolean).length;
    for (const e of episodes || []) {
      const season = +e?.season, episode = +e?.episode;
      // E0 prologues, fractional recaps (5.5) and season-0
      // specials are real rows; dropping episode<1 erased them
      // (EP-A02). Negative/non-finite stays junk.
      if (!Number.isFinite(season) || season < 0
          || !Number.isFinite(episode) || episode < 0) continue;
      // Same-number parts are distinct works rows, not duplicates.
      const key = season + ":" + episode + ":" + (e.part ?? "");
      const prev = byKey.get(key);
      if (!prev || rich(e) > rich(prev)) byKey.set(key, e);
    }
    const dateOf = (e) => {
      const t = Date.parse(e.released || e.air_date || "");
      return Number.isFinite(t) ? t : null;
    };
    return [...byKey.values()].sort((a, b) => {
      // Release chronology when both rows are dated (a special
      // that aired after S1 belongs after S1, EP-A01); numbering
      // is the fallback, never the override.
      const da = dateOf(a), db = dateOf(b);
      if (da != null && db != null && da !== db) return da - db;
      return a.season - b.season || a.episode - b.episode
        || ((a.part || 0) - (b.part || 0));
    });
  }
  // What a stored list/history entry may keep (v1.8.38): the
  // card identity, never the full details payload. History
  // stored the whole work — every episode with overviews and
  // stills — per play, until localStorage threw
  // QuotaExceededError on 'mivo-history' (his log) and the
  // write (and everything after it) died.
  const STORED_ITEM_FIELDS = ["id", "title", "ar_title", "year",
    "media_type", "kind", "poster_url", "poster_alt_url",
    "backdrop_url", "logo_url", "rating", "genres", "tags",
    "adult", "isAdult", "age_rating", "runtime", "country",
    "language", "status", "format", "season", "seasonYear",
    "episodesTotal", "mal_id", "imdb_id", "tmdb_id", "nativeTitle",
    "romajiTitle", "studio", "episode_label", "_seasonEntry",
    "_relationKind", "trailer_youtube_id"];
  function slimStoredItem(item) {
    if (!item || typeof item !== "object") return item;
    const out = {};
    for (const f of STORED_ITEM_FIELDS)
      if (item[f] !== undefined && item[f] !== null) out[f] = item[f];
    if (typeof item.overview === "string" && item.overview)
      out.overview = item.overview.slice(0, 400);
    return out;
  }
  // Words that carry no identity: a result sharing only these
  // with the wanted title is a different work, however well its
  // episode number lines up.
  const TITLE_STOPWORDS = new Set(["the", "a", "an", "of", "to", "in",
    "on", "at", "for", "and", "or", "is", "are", "my", "me", "you",
    "he", "she", "it", "wa", "no", "ni", "ga", "mo", "de", "la",
    "le", "el", "في", "من", "إلى", "الى", "على", "أن", "ان"]);
  const distinctiveTokens = (toks) =>
    [...new Set(toks.filter((w) => !TITLE_STOPWORDS.has(w)))];
  // Romaji long vowels fold both ways (fuuru == furu == Fūru)
  // for SCORING only; canonical keys keep normTitle as-is.
  const foldLongVowel = (t) => t.replace(/([aeiou])\1+/g, "$1")
    .replace(/ou/g, "o");
  function titleMatchScore(wantTitle, gotTitle, opts = {}) {
    const want = titleTokens(wantTitle).map(foldLongVowel);
    const got = titleTokens(gotTitle).map(foldLongVowel);
    if (!want.length || !got.length) return -Infinity;
    const gotSet = new Set(got);
    const covered = want.filter((w) => gotSet.has(w)).length;
    // Identity gate (v1.8.13): the episode bonus alone (+4) used
    // to clear the hunt's >=4 gate, so ANY "… Episode 1" result
    // for a long catalogue title ("The Cold Sato-san is Only
    // Sweet to Me") counted as a match and a completely
    // different work played under its label (his screenshot:
    // 10:53 of an unrelated show for a 24-minute episode).
    // Episode/year are corroboration, never identity: the result
    // must share real title words first.
    const wantDistinct = distinctiveTokens(want);
    const coveredDistinct = wantDistinct.filter((w) => gotSet.has(w));
    if (wantDistinct.length && !coveredDistinct.length)
      return -Infinity;
    const core0 = coreTitle(wantTitle);
    const coreDistinct = distinctiveTokens(
      core0 ? core0.split(" ") : want.slice(0, 2));
    const coreStrong = coreDistinct.length >= 2
      && normTitle(gotTitle).includes(
        (core0 ? core0.split(" ") : want.slice(0, 2)).join(" "));
    const coreTokenHit = core0 && !core0.includes(" ")
      && gotSet.has(core0);
    if (wantDistinct.length >= 3 && !coreStrong && !coreTokenHit
        && coveredDistinct.length / wantDistinct.length < 0.34)
      return -Infinity;
    // Two-word title, one generic word shared ("Tokyo …" for
    // "Tokyo Revengers") is the same trap at smaller scale; a
    // single long distinctive word ("Chainsmoker") may stand.
    if (wantDistinct.length === 2 && coveredDistinct.length === 1
        && coveredDistinct[0].length < 8)
      return -Infinity;
    let score = (covered / want.length) * 10;
    // Exact phrase (in order) is a much stronger signal than the
    // same words scattered across an unrelated page title.
    if (normTitle(gotTitle).includes(normTitle(wantTitle))) score += 3;
    else if (covered === want.length) score += 1;
    // Short-name result for a long catalogue title: "Re Zero"
    // covers only 2/7 tokens (score 2.9, below the hunt's >=4 gate,
    // so every site read "No match"), yet the wanted title's
    // opening name appearing as a contiguous phrase is a strong
    // identity signal. Boost it above the gate but below an exact
    // full-title match; season/episode penalties below still apply,
    // so "Re Zero Season 2" sinks under the right season.
    // Only a core with two distinctive words earns the boost:
    // "the cold" (one real word) must not lift a stranger.
    if (want.length >= 4 && coreStrong)
      score = Math.max(score, 6.5);
    if (want.length >= 4 && coreTokenHit)
      score = Math.max(score, 6.5);
    const raw = String(gotTitle || "").toLowerCase();
    const year = parseInt(opts.year, 10) || 0;
    const years = [...raw.matchAll(/\b(19|20)\d{2}\b/g)].map((m) => +m[0]);
    if (year && years.length) {
      // v1.8.127 remake gate: an explicitly named year a
      // generation away (Ranma 2024 vs 1989, Dune 2021 vs 1984)
      // is a different work, not a -4 nudge. Small gaps stay a
      // penalty: a later season legitimately names a later year.
      if (!years.includes(year)
          && Math.min(...years.map((y) => Math.abs(y - year))) > 15)
        return -Infinity;
      score += years.includes(year) ? 2 : -4;
    }
    const ep = opts.episode, se = opts.season;
    // Season/part identity (v1.8.38): "Final Season Episode 1"
    // and "Season 3 Part 2 Episode 1" are different works from
    // S1E1 / S3E1, however perfect the episode number looks.
    if (ep != null && episodeIdentityConflict([wantTitle], gotTitle, opts))
      return -Infinity;
    if (ep != null) {
      // The same episode under the other numbering (part-local
      // E1 = season-through E13) is equally explicit evidence.
      const epNums = [ep, ...(Array.isArray(opts.altEpisodes)
        ? opts.altEpisodes : [])];
      const epPatterns = epNums.flatMap((n) => [
        new RegExp(`\\bs0*${se ?? "\\d+"}\\s*e0*${n}\\b`),
        new RegExp(`\\b${se ?? "\\d+"}\\s*x\\s*0*${n}\\b`),
        new RegExp(`(?:episode|ep|الحلقة|حلقة)\\s*0*${n}\\b`),
      ]);
      if (epPatterns.some((r) => r.test(raw))) score += 4;
      else {
        // Explicit wrong episode is a different work, not a weaker
        // match (v1.8.18 hardening): "Episode 11" must never serve
        // E1. A pack range naming several episodes that includes
        // the wanted one stays allowed.
        const named = [...raw.matchAll(
          /(?:\bs\d{1,2}\s*e|\b\d{1,2}\s*x\s*|(?:episode|ep|الحلقة|حلقة)\s*)0*(\d{1,4})\b/g)]
          .map((m) => +m[1]);
        const pack = raw.match(
          /(?:episodes?|الحلقات)\s*0*(\d{1,4})\s*-\s*0*(\d{1,4})/);
        const inPack = !!pack && epNums.some((n) =>
          n >= +pack[1] && n <= +pack[2]);
        if (named.length && !named.some((n) => epNums.includes(n))
            && !inPack)
          return -Infinity;
        if (named.length) score -= 5;
      }
    }
    if (se != null && se > 0) {
      const gotSeason = explicitSeasonOf(gotTitle);
      // A result that explicitly names a DIFFERENT season is a
      // different work, not a weaker match (v1.8.8): the old -3
      // nudge still left "Grand Blue Dreaming Season 3 Episode
      // 10" at ~11.5, above the >=4 gate and ahead of the plain
      // S1 series page, so S3E10 played labelled S1E10. Reject
      // outright — unless the wanted title itself names that
      // season (a derived part whose episodes renumber from 1).
      // A complete-pack title naming several seasons ("Season
      // 1-3") still contains the wanted one — only a result
      // whose ONLY named season is the wrong one is rejected.
      const namesWanted = gotSeason === se
        || new RegExp(`(?:season|الموسم|موسم)\\s*0*${se}\\b`).test(raw)
        || new RegExp(`\\bs0*${se}(?:\\s*e0*\\d+)?\\b`).test(raw)
        || (() => { const r = raw.match(/season\s*0*(\d{1,2})\s*-\s*0*(\d{1,2})/);
             return !!r && se >= +r[1] && se <= +r[2]; })();
      if (gotSeason != null && gotSeason !== se && !namesWanted
          && explicitSeasonOf(wantTitle) !== gotSeason)
        return -Infinity;
      if (namesWanted) score += 2;
    }
    // An episode hunt whose result calls itself a movie/film/
    // compilation/recap is usually the compilation cut, not the
    // episode (v1.8.37, Attack on Titan S4E11 -> 2h movie). Sink
    // it below a plain episode page; the duration guard is the
    // decisive rejection if it still gets picked. A wanted title
    // that itself says movie (a derived special) is exempt.
    if (ep != null
        && /\b(movie|film|compilation|recap|theatrical)\b|فيلم|ملخص/.test(raw)
        && !/\b(movie|film)\b|فيلم/.test(String(wantTitle || "").toLowerCase()))
      score -= 7;
    // A stray sequel/part number the wanted title does not carry
    // (want "Dune", got "Dune Part Two" / "Dune 2") is the classic
    // wrong-work trap; penalize numbers unexplained by year/episode.
    const explained = new Set([year, ep, se,
      ...(Array.isArray(opts.altEpisodes) ? opts.altEpisodes : []),
      seasonPartOf(wantTitle)?.part, seasonPartOf(gotTitle)?.part]
      .filter((n) => n != null).map(String));
    for (const tok of got) {
      if (/^\d+$/.test(tok) && !want.includes(tok) && !explained.has(tok)
          && !years.includes(+tok)) score -= 2.5;
    }
    return score;
  }
  // Wrong-work duration evidence: a stream far shorter than the
  // catalogue runtime is a trailer, a recap, or -- as in his
  // screenshot, 10:53 served for a 24-minute episode -- a
  // different work entirely (v1.8.13). The long side matters for
  // episodes too (v1.8.37): his Attack on Titan S4E11 (25 min)
  // played a 2:00:42 compilation movie, because only the short
  // side was judged. A double episode (~2x) still passes; a
  // movie/pack several times the episode length does not. An
  // exact per-episode runtime earns a tighter bound than the
  // show-level runtime, and movies are never judged long (an
  // extended cut is the same work). Unknown runtimes never
  // trigger it.
  // v1.8.66: the long side now applies to films as well. His
  // Spider-Man (2002, 2h 1m) played a 2:25:00 stream -- 24 minutes
  // over on a two-hour film -- and the guard had no long-side test
  // for a movie at all, so the gap was never compared to anything.
  // The allowance is 15% of the runtime with a ten-minute floor: a
  // release that runs a minute or two past its catalogue runtime is
  // untouched, an extended cut up to 15% survives, and his 24-minute
  // gap (20% of the film) is rejected. 20% would have missed him.
  const MOVIE_LONG_SLACK_MIN = 10;
  const MOVIE_LONG_SLACK_RATIO = 0.15;
  // The same decision, with the numbers a log line needs: which side
  // it fell on, what the stream measured, what the work expected and
  // how much slack the rule allowed. null when it is not a mismatch.
  function durationMismatchDetail(expectedMin, actualSec, opts = {}) {
    const exp = Number(expectedMin) || 0;
    const act = Number(actualSec) || 0;
    if (!Number.isFinite(act) || act <= 60) return null;
    const expectedSec = exp * 60;
    // v1.8.81: the allowance printed in the log is the boundary the guard
    // uses. Before this it computed `expectedSec * 0.55` for the test and
    // `Math.round(...)` for the log, so a file exactly at the printed
    // allowance was still rejected by the float remainder - his
    // `allowed=5907s actual=4068s` row was fine, but a 5907s file would
    // have been rejected by a boundary it was told it had passed.
    if (exp >= 15) {
      const shortAllow = Math.round(expectedSec * 0.55);
      if (act < shortAllow) {
        return { side: "short", expectedSec, actualSec: act,
          allowedSec: shortAllow };
      }
    }
    if (exp < 8) {
      // Unknown episode runtime must not disable the guard: a
      // movie-length stream (>75min) is never a TV/anime episode
      // (Konosuba S1E1 played 1:29:55). Double episodes pass.
      if (opts.episode && act > 75 * 60)
        return { side: "long", expectedSec: 0, actualSec: act,
          allowedSec: 75 * 60 };
      return null;
    }
    if (!opts.episode) {
      // Only a feature-length work gets the long side; a 24-minute
      // special playing 40 minutes is a different question and the
      // short side above is what judges it.
      if (exp < 60) return null;
      // v1.8.85 (D14): the long side had the short side's defect - it
      // tested the float and printed the rounded value, so a file exactly
      // at the printed allowance was still rejected by the remainder.
      const allowedSec = Math.round(Math.max(MOVIE_LONG_SLACK_MIN * 60,
        expectedSec * MOVIE_LONG_SLACK_RATIO));
      if (act - expectedSec > allowedSec) {
        return { side: "long", expectedSec, actualSec: act, allowedSec };
      }
      return null;
    }
    // v1.8.115 (Solo Leveling 38:40 compilation for a ~24min
    // episode, ratio 1.61): 2.1x let compilations through.
    // 1.45x/+12min still passes recaps-with-extras and long
    // finales whose catalog runtime is the episode's own.
    const ratio = opts.exactRuntime ? 1.45 : 1.6;
    const excessMin = 12;
    // v1.8.85 (D14): the episode side is a conjunction of two thresholds,
    // so the printed allowance is the SMALLER excess that decides it, as an
    // integer the guard itself compares against.
    const allowedSec = Math.round(Math.max(expectedSec * ratio,
      expectedSec + excessMin * 60));
    if (act > allowedSec) {
      return { side: "long", expectedSec, actualSec: act, allowedSec };
    }
    return null;
  }
  function durationMismatch(expectedMin, actualSec, opts = {}) {
    return durationMismatchDetail(expectedMin, actualSec, opts) !== null;
  }
  // v1.8.59: a stream whose own URL, page or provider label marks it as
  // a trailer, teaser, preview or promo is not this title at all. His
  // 494-second file against a 103-minute film was one: the probe only
  // compares a length it actually measured, a trailer's server answered
  // without one, so the comparison was a no-op and the candidate reached
  // playback as the last one standing. Identity is settled before the
  // candidate is admitted, from evidence that does not depend on the
  // server reporting a length.
  //
  // Deliberately narrow, because a false positive costs a real source: a
  // trailer platform in the host, a marker token in the file's own path
  // or query, an exact trailer/teaser/preview/promo page segment, or a
  // label that is nothing but that phrase. A work whose name merely
  // contains the word ("Trailer Park Boys") must survive all four.
  const TRAILER_HOSTS = /(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com|googlevideo\.com|ytimg\.com)$/;
  const TRAILER_TOKEN = /(?:^|[^a-z0-9])(trailers?|teasers?|previews?|promos?)(?:[^a-z0-9]|$)/;
  const TRAILER_EXACT = /^(?:official|new|final|main|full)?\s*(?:trailers?|teasers?|previews?|promos?)$/;
  const TRAILER_AR = /تريلر|تریلر|إعلان|اعلان|برومو/;
  const trailerPath = (value) => {
    const raw = String(value || "");
    if (!raw) return "";
    let path = raw;
    try {
      const u = new URL(raw);
      path = `${u.pathname} ${u.search}`;
    } catch { /* not a URL: judge the text as it stands */ }
    try { return decodeURIComponent(path).toLowerCase(); }
    catch { return path.toLowerCase(); }
  };
  const trailerHostOf = (value) => {
    try {
      return new URL(String(value || "")).hostname.toLowerCase().replace(/^www\./, "");
    } catch { return ""; }
  };
  function trailerEvidence(candidate) {
    if (!candidate || typeof candidate !== "object") return false;
    const raw = String(candidate.rawUrl || candidate.url || "");
    const host = trailerHostOf(raw);
    if (host && TRAILER_HOSTS.test(host)) return true;
    const stream = trailerPath(raw);
    if (stream && (TRAILER_TOKEN.test(stream) || TRAILER_AR.test(stream)))
      return true;
    // The page the stream was taken from. Only an exact segment or a
    // whole query value counts, so a title slug that happens to start
    // with the word is not evidence.
    const page = trailerPath(candidate.pageUrl || candidate.referer || "");
    if (page) {
      const segments = page.split(/[\s/?#&=]+/).filter(Boolean);
      if (segments.some((s) => TRAILER_EXACT.test(s) || TRAILER_AR.test(s)))
        return true;
    }
    const label = [candidate.label, candidate.name, candidate.pageTitle]
      .map((x) => String(x || "").trim().toLowerCase())
      .filter(Boolean);
    return label.some((l) => TRAILER_EXACT.test(l) || TRAILER_AR.test(l));
  }
  // v1.8.21: title and URL slug are separate evidence. Taking the
  // max score hid conflicts ("... Episode 1" title over an
  // /episode-11/ slug, or the reverse) and could play the wrong
  // episode. Any explicit season/episode conflict in ANY evidence
  // rejects the result; unknown evidence stays allowed.
  function explicitEpisodeNumbers(text) {
    const raw = String(text || "").toLowerCase();
    const named = [...raw.matchAll(
      /(?:\bs\d{1,2}\s*e|\b\d{1,2}\s*x\s*|(?:episode|ep|الحلقة|حلقة)\s*)0*(\d{1,4})\b/g)]
      .map((m) => +m[1]);
    const pack = raw.match(
      /(?:episodes?|الحلقات)\s*0*(\d{1,4})\s*-\s*0*(\d{1,4})/);
    return { named,
      pack: pack ? [+pack[1], +pack[2]] : null };
  }
  function resultMatchScore(wantTitles, gotTitles, opts = {}) {
    const wants = (Array.isArray(wantTitles) ? wantTitles : [wantTitles])
      .filter(Boolean);
    const gots = (Array.isArray(gotTitles) ? gotTitles : [gotTitles])
      .filter(Boolean);
    if (!wants.length || !gots.length) return -Infinity;
    const ep = opts.episode, se = opts.season;
    const epNums = ep == null ? [] : [ep,
      ...(Array.isArray(opts.altEpisodes) ? opts.altEpisodes : [])];
    // Final/Part identity is judged on title+slug TOGETHER: a
    // truncated plain slug must not veto a Final Season title,
    // and a final-season slug must veto a plain title.
    if (episodeIdentityConflict(wants, gots.join(" "), opts))
      return -Infinity;
    for (const got of gots) {
      const raw = String(got).toLowerCase();
      if (ep != null) {
        const { named, pack } = explicitEpisodeNumbers(got);
        const inPack = !!pack && epNums.some((n) =>
          n >= pack[0] && n <= pack[1]);
        if (named.length && !named.some((n) => epNums.includes(n))
            && !inPack)
          return -Infinity;
      }
      if (ep != null
          && /\b(compilation|recap|theatrical)\b|ملخص/.test(raw)
          && !wants.some((w) => /compilation|recap|ملخص/i.test(w)))
        return -Infinity;
      if (se != null && se > 0) {
        const gotSeason = explicitSeasonOf(got);
        const seasonPack = raw.match(
          /season\s*0*(\d{1,2})\s*-\s*0*(\d{1,2})/);
        const inPack = !!seasonPack
          && se >= +seasonPack[1] && se <= +seasonPack[2];
        if (gotSeason != null && gotSeason !== se && !inPack
            && !wants.some((w) => explicitSeasonOf(w) === gotSeason))
          return -Infinity;
      }
    }
    // Native-script identity (v1.8.134 Fool Night): a CJK want
    // title appearing verbatim in the result is an exact match;
    // normTitle would strip it to nothing and reject the right
    // answer. Episode/season gates above already ran.
    const nativeWant = wants.find((w) => /[\u3040-\u30ff\u4e00-\u9fff]/.test(w));
    if (nativeWant && gots.some((g) => String(g).includes(nativeWant)))
      return 13;
    // Distinctive-part identity (v1.8.105, his Steel Ball Run
    // frame playing Diamond is Unbreakable/Josuke): a named part
    // is its own work. When the wanted title carries distinctive
    // tokens the result lacks AND the result carries its own
    // distinctive tokens, it is a different part — reject, however
    // many franchise tokens they share. Checked per want/got pair
    // so an alt title (romaji) can still legitimately match.
    if (ep != null || opts.anime || opts.movie) {
      const stop = new Set(["the", "a", "an", "of", "and", "season",
        "part", "stage", "episode", "final", "2nd", "3rd", "1st"]);
      const alias = { sorcerers: "philosophers", sorcerer: "philosopher",
        one: "1", two: "2", three: "3", four: "4", five: "5" };
      const distinctive = (t) => titleTokens(t)
        .map((x) => foldLongVowel(alias[x] || x))
        .filter((x) => !stop.has(x));
      const pairOk = wants.some((want) => gots.some((got) => {
        const wt = distinctive(want), gt = new Set(distinctive(got));
        const missing = wt.filter((t) => !gt.has(t));
        const extra = [...gt].filter((t) => !wt.includes(t));
        // v1.8.117 Frieren: romaji short name shares only the
        // distinctive core token; that token alone is identity.
        const core = coreTitle(want);
        // v1.8.127: the Frieren core bypass must not wave through
        // a sibling work carrying its own subtitle ("Konosuba
        // Legend of Crimson Episode 1" for S1E1 scored 10.5).
        // Core alone is identity only when the result adds no
        // distinctive words of its own beyond season/episode/
        // quality/dub markers.
        const MARKERS = new Set(["season","episode","episodes","ep","eps",
          "part","final",
          "dub","dubbed","sub","subbed","hd","4k","1080p","720p","480p",
          "remastered","extended","edition","uncut",
          // Card metadata, not identity (Overgeared/Fool Night:
          // "Overgeared ONA Episodes" / "Fool Night TV" is the
          // right work wearing its format label; a real subtitle
          // word still rejects below).
          "ona","ova","tv","watch","online","free",
          // romaji/grammar particles are not identity words:
          // "Sousou no Frieren" adds only "sousou" of substance
          "the","a","an","of","and","no","wa","ni","ga","mo","de",
          "la","le","el","to","in","on","at","for","with"]);
        const extraDistinct = extra.filter((t) => !MARKERS.has(t)
          && !/^\d+$/.test(t)
          // Slug hash/id tokens ("overgeared-a487c") are card
          // metadata: a long letter+digit mix is never a subtitle
          // word. Pure-letter subtitle words still reject.
          && !(/^[a-z0-9]{5,}$/.test(t) && /[a-z]/.test(t)
            && /\d/.test(t)));
        if (core && !core.includes(" ") && gt.has(core)
            && extraDistinct.length < 2) return true;
        if (missing.length >= 2 && extra.length >= 2) return false;
        // v1.8.127: an anime S1 episode hunt whose result carries
        // an extra distinctive subtitle the wanted title lacks is
        // the compilation/sibling film ("Solo Leveling
        // ReAwakening Episode 1" scored 17 for S1E1). Later
        // seasons legitimately carry season subtitles, so S1 only.
        if (ep != null && opts.anime && (se == null || se <= 1)
            && missing.length === 0 && extraDistinct.length >= 1
            && !coreTitle(want)) return false;
        // Sibling film (v1.8.114, Spider-Man: Across the
        // Spider-Verse could-not-play frame): "Into the
        // Spider-Verse" shares the franchise tokens and cleared
        // the >=4 gate for Across. Missing two identity tokens
        // while carrying its own is a different film. A regional
        // title variant (Sorcerer's/Philosopher's Stone, one
        // token swapped) still passes.
        if (ep == null && opts.movie && !opts.anime
            && wt.length >= 4 && missing.length >= 1
            && extra.length >= 1) return false;
        // v1.8.117 Dark Knight: short franchise title fully
        // contained plus an extra identity token ("Rises") is
        // the sequel, not this film. Edition markers exempt.
        if (ep == null && opts.movie && !opts.anime
            && wt.length >= 2 && missing.length === 0
            && extra.some((t) => !["remastered","extended","edition",
              "directors","cut","uncut","hd","4k","1080p","720p"].includes(t)
              && !/^\d{4}$/.test(t))) return false;
        // Anime film identity (v1.8.109, his Made in Abyss:
        // Mezameru Shinpi log): a subtitled film is its own work.
        // The plain franchise entry is the TV series (1480s
        // episode served for the 71-minute film) and a sibling
        // film is a compilation/other part (6294s Dawn of the
        // Deep Soul) — both passed the episode-only gate above
        // because a film hunt has no episode number. A result
        // carrying none of the subtitle tokens is a different
        // work, however many franchise tokens it shares. The
        // film may simply not be streaming yet; honest failure
        // beats the wrong work under the right name.
        if (ep == null && opts.anime) {
          const core = coreTitle(want);
          const coreToks = new Set(distinctive(core));
          const subtitle = wt.filter((t) => !coreToks.has(t));
          if (core && subtitle.length >= 2
              && !subtitle.some((t) => gt.has(t))) return false;
          // No colon to split on: a long wanted title whose
          // result is only its franchise prefix (missing >=2
          // distinctive tokens, nothing extra) is the plain
          // series entry, not this film.
          if (!core && wt.length >= 5 && missing.length >= 2
              && extra.length === 0) return false;
        }
        return true;
      }));
      if (!pairOk) return -Infinity;
    }
    let best = Math.max(...wants.flatMap((want) =>
      gots.map((got) => titleMatchScore(want, got, opts))));
    // Named-part identity (v1.8.99): hunting anime season >1 of
    // a parent work, a result that is exactly the plain parent
    // title names the FIRST part on per-part sites (Miruro's
    // plain "JoJo's Bizarre Adventure" is Phantom Blood), so
    // S5E1 played S1E1 under an S5 label. When the catalogue
    // names the part (episode/season name), the plain entry is
    // the wrong work and is rejected; a result carrying that
    // name is the right part and wins outright. Without a
    // named part, plain is only demoted — it may be an
    // all-seasons page on other sites.
    // v1.8.127: a plain result naming no season/part serving a
    // season>1 hunt is demoted for every kind, not only named
    // anime parts: "The Apothecary Diaries Episode 4" scored 10
    // for S3E4 and played S1 under an S3 label when it was the
    // only page that answered. Demotion, not rejection: some
    // sites index every season on one plain page, and the
    // season-qualified page always outranks it now.
    if (se != null && se > 1 && ep != null && best > -Infinity
        && !gots.some((g) => explicitSeasonOf(g) === se
          || seasonPartOf(g)?.part != null || seasonPartOf(g)?.final
          || new RegExp(`(?:season|الموسم|موسم)\\s*0*${se}\\b`)
            .test(String(g).toLowerCase()))) {
      const plainish = wants.some((w) => {
        const wt = new Set(titleTokens(w));
        return gots.some((g) => titleTokens(g)
          .filter((t) => !["episode","ep","season"].includes(t)
            && !/^\d+$/.test(t))
          .every((t) => wt.has(t)));
      });
      if (plainish && !opts.anime) best -= 6;
    }
    if (opts.anime && se != null && se > 1 && ep != null
        && best > -Infinity) {
      const nameToks = titleTokens(opts.episodeName || "");
      const gotToks = gots.flatMap((g) => titleTokens(g));
      const gotSet = new Set(gotToks);
      const nameHit = nameToks.length >= 1
        && nameToks.every((t) => gotSet.has(t))
        && !wants.some((w) => nameToks.every(
          (t) => titleTokens(w).includes(t)));
      if (nameHit) best += 6;
      else {
        const plainExact = wants.some((w) => {
          const wt = titleTokens(w);
          // The wanted title itself carrying the part name is
          // not the plain parent entry ("...: Steel Ball Run
          // Episode 1" is the right part, not Phantom Blood).
          if (nameToks.length
              && nameToks.every((t) => wt.includes(t))) return false;
          return wt.length && gots.some((g) => {
            // v1.8.127: site titles carry "Episode 1"; strip
            // episode/season/number tokens before the plain
            // comparison or the plain entry escapes the gate.
            const gt = titleTokens(g).filter((t) =>
              !["episode","ep","season"].includes(t)
              && !/^\d+$/.test(t));
            return gt.length === wt.length
              && gt.every((t, i) => t === wt[i]);
          });
        });
        const qualified = gots.some((g) =>
          explicitSeasonOf(g) === se || seasonPartOf(g)?.part != null
          || seasonPartOf(g)?.final);
        if (plainExact && !qualified)
          best = nameToks.length ? -Infinity : best - 6;
      }
    }
    return best;
  }
  const bayesianRate = (ok, fail, prior = 0.5, strength = 2) =>
    ((ok || 0) + prior * strength) / ((ok || 0) + (fail || 0) + strength);
  // Server health on the same scale the ranker already used, plus a
  // failure-streak cooldown: a server that just failed repeatedly is
  // demoted hard, and the demotion decays over ~30 minutes so a
  // recovered server climbs back on its own.
  function serverHealthScore(st, now = Date.now()) {
    if (!st) return 0;
    const playRate = bayesianRate(st.ok, st.fail);
    const extractRate = bayesianRate(st.extractOk, st.extractFail);
    const avgMs = st.msSamples ? st.msTotal / st.msSamples : 6000;
    const speed = Math.max(0, 1 - avgMs / 15000);
    const recency = Math.max(0, 1 - (now - (st.last || 0)) / (30 * 864e5));
    let cooldown = 0;
    if (st.streak > 0 && st.lastFail) {
      const ageMin = Math.max(0, (now - st.lastFail) / 60000);
      cooldown = Math.min(3, st.streak) * 90 * Math.exp(-ageMin / 30);
    }
    // Stability: stalls per successful start and proven stable
    // playback time. A server that starts then buffers every
    // minute must sink below one that simply plays.
    const stallRate = (st.stalls || 0) / Math.max(1, (st.ok || 0) + (st.stalls || 0));
    const stable = Math.min(1, (st.stableSec || 0) / 1800);
    return Math.round((playRate - .5) * 260 + (extractRate - .5) * 140
      + speed * 70 + recency * 20 + stable * 60 - stallRate * 160
      + Math.min(40, (st.quality || 0) / 54) - cooldown);
  }
  // Maximal Marginal Relevance: relevance minus similarity to what
  // is already picked, so a recommendation row is not five copies
  // of the same genre/franchise wearing different posters.
  function mmrRerank(items, scoreOf, similarityOf, opts = {}) {
    const lambda = opts.lambda ?? 0.72;
    const limit = opts.limit ?? (items || []).length;
    const pool = [...(items || [])];
    const picked = [];
    while (pool.length && picked.length < limit) {
      let best = null, bestVal = -Infinity;
      for (const item of pool) {
        const sim = picked.length
          ? Math.max(...picked.map((p) => similarityOf(item, p) || 0)) : 0;
        const val = lambda * (scoreOf(item) || 0) - (1 - lambda) * sim;
        if (val > bestVal) { bestVal = val; best = item; }
      }
      picked.push(best);
      pool.splice(pool.indexOf(best), 1);
    }
    return picked;
  }
  // Failover diversity: after ranking, alternate hosts so "next
  // server" is never the same dead host three times in a row. The
  // overall winner stays first; group order follows each host's
  // best-ranked candidate.
  function interleaveByHost(candidates, hostOf) {
    const groups = new Map();
    for (const c of candidates || []) {
      const h = hostOf(c) || c.url;
      if (!groups.has(h)) groups.set(h, []);
      groups.get(h).push(c);
    }
    if (groups.size <= 1) return [...(candidates || [])];
    const queues = [...groups.values()];
    const out = [];
    let progressed = true;
    while (progressed) {
      progressed = false;
      for (const q of queues) {
        if (q.length) { out.push(q.shift()); progressed = true; }
      }
    }
    return out;
  }

  // ---------- instant content readiness (v1.3.1) ----------
  // Discovery results are cached per canonical episode identity plus
  // a fingerprint of the provider configuration that produced them:
  // enabling/disabling a provider, extension or repository changes
  // the fingerprint, so stale results from another configuration are
  // never presented as current. The hash is a cache key, not security.
  function configFingerprint(parts) {
    const text = (parts || []).map((x) => String(x ?? "")).join("\u0001");
    let h1 = 0x811c9dc5, h2 = 0x01000193;
    for (let i = 0; i < text.length; i++) {
      h1 = Math.imul(h1 ^ text.charCodeAt(i), 0x01000193) >>> 0;
      h2 = Math.imul(h2 + text.charCodeAt(i), 31) >>> 0;
    }
    return h1.toString(36) + "." + h2.toString(36);
  }
  function discoveryCacheKey(item, episode, fingerprint) {
    return canonicalEpisodeId(item, episode) + "|" + (fingerprint || "");
  }
  // Summarize ONLY verified discovery output for the readiness UI:
  // stream count, real qualities present, and audio kinds actually
  // found among the candidates (never a language nobody returned).
  function summarizeReadiness(candidates) {
    const list = (candidates || []).filter((c) => c && c.url);
    const qualities = [...new Set(list.map((c) => c.qualityNum || 0)
      .filter((q) => q > 0))].sort((a, b) => b - a);
    const audio = new Map();
    for (const c of list) {
      const kind = c.audioLang || "original";
      audio.set(kind, (audio.get(kind) || 0) + 1);
    }
    return { ready: list.length > 0, count: list.length, qualities,
      bestQuality: qualities[0] || 0,
      audio: [...audio.entries()].map(([kind, count]) => ({ kind, count }))
        .sort((a, b) => (a.kind !== "original") - (b.kind !== "original")
          || b.count - a.count) };
  }
  // ---------- prepared playback (v1.8.25) ----------
  // Discovery alone is not readiness: a candidate is only
  // "prepared" after a bounded probe actually reached its media
  // (HLS playlist/variants or a real byte range). The phases below
  // keep discovered / metadata-validated / prepared / started /
  // first-frame / failed distinct so the UI never claims "ready"
  // for a stream nobody verified, and Play still works from the
  // unverified pool through the normal pipeline.
  function preparationIdentity(item, episode) {
    return { key: canonicalEpisodeId(item, episode),
      contentId: item?.id || null, title: item?.title || "",
      mediaType: item?.media_type || "movie",
      season: episode?.season ?? null,
      episode: episode?.episode ?? null,
      episodeTitle: episode?.name || episode?.title || "" };
  }
  // Interpret a probe_stream_size result. Empty evidence is
  // inconclusive, never a failure verdict: some servers refuse a
  // range probe yet play fine through the proxy, so the candidate
  // stays in the pool — it just does not earn "prepared".
  function probeVerdict(probe, candidate, identity = {}) {
    // v1.8.27 (his Dec 16 log): the probe reached a JSON/HTML
    // error page (Aniworld 206 application/json, MyCima text/html)
    // but reported empty evidence, so preparation called it
    // "inconclusive", kept it first in the pool, Play burned an
    // attempt on it, and the next session tried it again. A
    // definitive non-media answer is INVALID, not inconclusive:
    // the candidate leaves the pool and preparation moves on.
    // Missing-session stays inconclusive (cookies may yet land).
    // v1.8.59: identity that does not depend on a measured length. A
    // trailer-marked candidate is rejected here whether or not the
    // probe could measure a duration at all.
    if (trailerEvidence(candidate))
      return { state: "invalid", category: "trailer", verifiedQuality: 0,
        duration: null, bytes: null };
    const category = String(probe?.category || "");
    if (["invalid-response", "html-response", "unsupported-manifest",
        "unsupported-container", "unsupported-codec", "expired-url",
        "http-error"].includes(category))
      return { state: "invalid", category, verifiedQuality: 0,
        status: Number(probe?.status) || null,
        mime: String(probe?.mime || "") || null,
        firstBytes: String(probe?.firstBytes || "") || null,
        segmentOk: typeof probe?.segmentOk === "boolean" ? probe.segmentOk : null,
        duration: null, bytes: null };
    const variants = Array.isArray(probe?.variants) ? probe.variants : [];
    const heights = variants.map((v) => Number(v?.height) || 0)
      .filter((h) => h > 0);
    const verifiedQuality = heights.length ? Math.max(...heights) : 0;
    // v1.8.88: the bitrate of that tallest variant, so "the picture is soft
    // when it says 1080" can be answered with a number instead of a guess.
    const tallest = heights.length
      ? variants.filter((v) => (Number(v?.height) || 0) === verifiedQuality)[0]
      : null;
    const verifiedBitrate = Number(tallest?.bitrate) || 0;
    const duration = Number(probe?.duration) || 0;
    const bytes = Number(probe?.bytes) || 0;
    // A probe that actually measured the stream length can prove
    // the wrong work before Play/preparation claims it (v1.8.37):
    // a 2h compilation probed for a 25-minute episode is invalid,
    // not "prepared". No duration evidence stays inconclusive.
    if (duration > 0 && identity.expectedMin) {
      const detail = durationMismatchDetail(identity.expectedMin, duration, identity);
      // v1.8.67: a length read from a PARTIAL byte range may only
      // downgrade, never condemn. His TopCinema candidate measured
      // 1430s for a ~47-minute episode - 23.8 minutes, almost exactly
      // half, which is what a two-part release looks like - and the
      // wrong-work stamp then poisoned that provider for the session.
      // #57's long-side rule is untouched: it still rejects a stream
      // much longer than the film, whatever the reading came from.
      const partial = probe?.durationPartial === true;
      // v1.8.95: a partial read at 0.21x expected (1663s/7980s in
      // his log) cannot be part 1 of a two-part release (~0.5x);
      // extreme short-side condemns even from a partial read.
      const extremeShort = detail && detail.side !== "long"
        && Number(identity.expectedMin) > 0
        && duration < 0.35 * Number(identity.expectedMin) * 60;
      if (detail && partial && detail.side !== "long" && !extremeShort)
        return { state: "inconclusive", category: "duration-partial",
          verifiedQuality, verifiedBitrate, duration, bytes: bytes || null,
          durationPartial: true, durationDetail: detail };
      if (detail)
        return { state: "invalid", category: "wrong-work",
          verifiedQuality, verifiedBitrate, duration, bytes: bytes || null,
          durationDetail: detail };
    }
    const hls = !!candidate?.hls
      || /\.m3u8(\?|$)/i.test(candidate?.rawUrl || candidate?.url || "");
    // A manifest that answered is not a verdict: the current Rust probe
    // also range-reads the first segment and reports segmentOk. When that
    // field is present it decides, so a pretty playlist whose first segment
    // is a refusal/HTML page can never be stamped prepared. (Fixtures from
    // the old probe shape omit it and keep their old meaning.)
    const segmentOk = typeof probe?.segmentOk === "boolean"
      ? probe.segmentOk : null;
    const validated = segmentOk === false ? false
      : category === "ok" || (hls
        ? (segmentOk === true || variants.length > 0 || duration > 0)
        : bytes >= 256 * 1024);
    // A manifest whose first segment refused is a measured failure, not
    // "inconclusive": it earns no prepared stamp and sinks below every
    // unprobed candidate in the untried tail. It is not deleted either -
    // a transport refusal can heal, and it remains the last fallback.
    return { state: segmentOk === false ? "segment-failed"
        : validated ? "validated" : "inconclusive",
      category: category || (validated ? "ok" : "inconclusive"),
      status: Number(probe?.status) || null,
      mime: String(probe?.mime || "") || null,
      firstBytes: String(probe?.firstBytes || "") || null,
      segmentOk,
      verifiedQuality, verifiedBitrate, duration: duration || null,
      bytes: bytes || null };
  }
  // One preparation phase from real state. "unverified" is the
  // honest middle: streams were found, the hunt finished, but no
  // probe confirmed one — Play tries them, readiness does not
  // pretend. "recovery" needs a started attempt that failed while
  // alternatives remain.
  function preparationPhase(s = {}) {
    const discovered = Number(s.discovered) || 0;
    const validated = Number(s.validated) || 0;
    if (s.firstFrame) return "playing";
    if (s.started && s.failed && discovered > 1) return "recovery";
    if (s.started) return "starting";
    if (validated > 0) return "ready";
    if (s.checking || s.validating) return "preparing";
    if (discovered > 0) return "unverified";
    return "unavailable";
  }
  // Next candidate worth a validation probe: bounded attempts,
  // never an expired signed URL, never a container the player
  // cannot decode, never one already attempted this preparation.
  function pickValidationCandidate(candidates, opts = {}) {
    const attempted = opts.attemptedIds || new Set();
    const max = opts.maxAttempts ?? 3;
    if (attempted.size >= max) return null;
    const now = opts.now ?? Date.now();
    for (const c of candidates || []) {
      if (!c?.url || c.validationState === "prepared") continue;
      const id = opts.idOf ? opts.idOf(c) : (c.sourceId || c.id || c.url);
      if (attempted.has(id)) continue;
      if (c.container === "dash" || /\.mpd(\?|$)/i.test(c.rawUrl || c.url))
        continue;
      const exp = Number(c.expiresAt)
        || streamUrlExpiry(c.rawUrl || c.url);
      if (exp && exp <= now) continue;
      return c;
    }
    return null;
  }
  // Background validation behind a live play. Candidate 0 (or whichever
  // candidate is actually playing) is never probed and never waited for:
  // the plan starts after it, owns at most four probes, and skips anything
  // already prepared, already failed, expired, or undecodable here.
  function validationPlan(candidates, opts = {}) {
    const list = candidates || [];
    const playing = Number.isInteger(opts.playingIndex) ? opts.playingIndex : 0;
    const attempted = opts.attemptedIds || new Set();
    const max = Math.max(0, Math.min(4, opts.maxProbes ?? 4));
    const now = opts.now ?? Date.now();
    const plan = [];
    for (let i = playing + 1; i < list.length && plan.length < max; i++) {
      const c = list[i];
      if (!c?.url || c.validationState === "prepared"
          || c.validationState === "segment-failed" || c.failureCategory)
        continue;
      const id = opts.idOf ? opts.idOf(c) : (c.sourceId || c.id || c.url);
      if (attempted.has(id)) continue;
      if (c.container === "dash" || /\.mpd(\?|$)/i.test(c.rawUrl || c.url))
        continue;
      const exp = Number(c.expiresAt) || streamUrlExpiry(c.rawUrl || c.url);
      if (exp && exp <= now) continue;
      plan.push({ index: i, candidate: c, id });
    }
    return plan;
  }
  // A validator may reorder only the untried tail. The playing candidate
  // and everything already tried keep their exact slots, so a verdict can
  // never switch a live stream; it only decides who is first if the live
  // one has already failed. Stable within each verdict class.
  function reorderUntriedTail(candidates, opts = {}) {
    const list = [...(candidates || [])];
    const current = Number.isInteger(opts.currentIndex) ? opts.currentIndex : 0;
    const tried = opts.triedIndices || new Set();
    const rank = (c) => c?.validationState === "prepared" ? 0
      : c?.failureCategory ? 3
      : c?.validationState === "segment-failed" ? 2 : 1;
    const tail = list.map((c, i) => ({ c, i }))
      .filter(({ i }) => i > current && !tried.has(i));
    const sorted = [...tail].sort((a, b) =>
      rank(a.c) - rank(b.c) || a.i - b.i);
    tail.forEach(({ i }, n) => { list[i] = sorted[n].c; });
    return list;
  }
  // Stale-result guard: a preparation result lands only while its
  // exact identity+generation is still the live one.
  function preparationAccepts(current, key, generation) {
    return !!current && !current.cancelled
      && current.key === key && current.generation === generation;
  }
  // The episode after (season, episode) in release order, crossing
  // season boundaries; null at the end / for unknown positions.
  function nextEpisodeOf(episodes, season, episode) {
    const eps = [...(episodes || [])]
      .filter((e) => e && e.season != null && e.episode != null)
      .sort((a, b) => a.season - b.season || a.episode - b.episode);
    const i = eps.findIndex((e) => e.season === season && e.episode === episode);
    if (i < 0) return null;
    const next = eps[i + 1] || null;
    // Never fall from the regular run into Specials (S0 sorts
    // first, so it only follows when already inside specials).
    if (next && season > 0 && next.season === 0) return null;
    return next;
  }

  // v1.8.29 (fixes-dec16 bundle item 6): the Play/prep target.
  // Specials (season 0) sort before season 1, so a plain sort made
  // the target flip between S1E1 and S0E1. An exact resume point
  // still wins (even a special); otherwise regular seasons decide
  // and specials only count when there is no regular episode.
  function nextEpisodeTarget(episodes, seen, resumeLabel) {
    const eps = [...(episodes || [])]
      .filter((e) => e && e.season != null && e.episode != null)
      .sort((a, b) => a.season - b.season || a.episode - b.episode);
    if (!eps.length) return null;
    const key = (e) => `S${e.season} E${e.episode}`;
    if (resumeLabel) {
      const resume = eps.find((e) => key(e) === resumeLabel);
      if (resume) return resume;
    }
    const regular = eps.filter((e) => e.season > 0);
    const pool = regular.length ? regular : eps;
    const seenSet = seen instanceof Set ? seen : new Set(seen || []);
    let furthest = -1;
    pool.forEach((e, i) => { if (seenSet.has(key(e))) furthest = i; });
    if (furthest >= 0) {
      const after = pool.slice(furthest + 1).find((e) => !seenSet.has(key(e)));
      if (after) return after;
      if (regular.length) return null; // finished: never fall into specials
    }
    return pool.find((e) => !seenSet.has(key(e))) || null;
  }



  // ---------- playback reliability policies (v1.4.6) ----------
  // Canonical server identity for reputation stats. Labels arrive
  // as "EgyBest", "egibest", "FaselHDX", "Server 1"/"سيرفر 1" and
  // hosts gain/lose www.; keying stats by the raw label fragmented
  // one server's history across many buckets. Canonical form:
  // alias-folded label + bare host.
  const SERVER_ALIASES = { egibest: "egybest", faselhdx: "faselhd",
    topcima: "topcinema", topcinema: "topcinema", anim3rb: "anime3rb" };
  function canonicalServerLabel(label) {
    let t = String(label || "server").toLowerCase()
      .replace(/سيرفر\s*(\d+)/, "server$1")
      .replace(/[^a-z0-9]+/g, "");
    if (!t) t = "server";
    return SERVER_ALIASES[t] || t;
  }
  function canonicalServerKey(candidate) {
    let host = "";
    try {
      host = new URL(candidate?.rawUrl || candidate?.url || "")
        .hostname.toLowerCase().replace(/^www\./, "");
    } catch { /* label-only key */ }
    const label = canonicalServerLabel(
      candidate?.source || candidate?.label || candidate?.name);
    return label + "|" + host;
  }
  // Merge a persisted stats map whose keys may predate
  // canonicalization: counts sum, quality maxes, timestamps max.
  function mergeServerStats(all) {
    const out = {};
    for (const [key, st] of Object.entries(all || {})) {
      if (!st || typeof st !== "object") continue;
      const [label, host = ""] = String(key).split("|");
      const ck = canonicalServerLabel(label) + "|"
        + host.toLowerCase().replace(/^www\./, "");
      const prev = out[ck];
      if (!prev) { out[ck] = { ...st }; continue; }
      for (const f of ["ok", "fail", "extractOk", "extractFail",
          "msTotal", "msSamples", "stalls", "stableSec", "hunts",
          "huntResponded", "huntMatched", "huntLinks", "huntStreams"])
        prev[f] = (prev[f] || 0) + (st[f] || 0);
      prev.lastHuntAt = Math.max(prev.lastHuntAt || 0, st.lastHuntAt || 0);
      prev.quality = Math.max(prev.quality || 0, st.quality || 0);
      prev.streak = Math.max(prev.streak || 0, st.streak || 0);
      prev.last = Math.max(prev.last || 0, st.last || 0);
      prev.lastOk = Math.max(prev.lastOk || 0, st.lastOk || 0);
      prev.lastFail = Math.max(prev.lastFail || 0, st.lastFail || 0);
    }
    return out;
  }
  // HLS fatal-error recovery policy. hls.js already retries
  // manifest/level/fragment loads internally; a FATAL network
  // error still deserves bounded startLoad() restarts (transient
  // interruption) and a fatal media error recoverMediaError()
  // (codec/buffer corruption) before abandoning the server.
  // Anything else (incompatible codecs, parse errors) fails over
  // immediately — retrying cannot fix it.
  function decideHlsRecovery(data, counts = {}) {
    if (!data?.fatal) return { action: "ignore" };
    const type = String(data.type || "");
    const details = String(data.details || "");
    if (/incompatible|codec/i.test(details))
      return { action: "failover", reason: "codec" };
    // v1.8.51: a fragment that will not parse or append is broken
    // bytes, not a pipeline hiccup. His log decoded at position 5
    // after 24 seconds on an HLS candidate: two media recoveries on
    // the same bad fragment held the player there before another
    // server was even tried.
    if (/bufferAppend|fragParsing|bufferAddCodec|decode/i.test(details))
      return { action: "failover", reason: "decode" };
    // v1.8.88: a server that ANSWERED is not a network hiccup. A manifest
    // that came back 404 or 410 does not come back by asking again, and
    // startLoad() on a failed manifest request does not even re-request it,
    // so the two retries bought nothing and the player sat on a paused
    // element until the stall window expired. A definitive status fails
    // over on the first answer.
    const http = Number(data?.response?.code) || 0;
    if (http >= 400) return { action: "failover", reason: `http-${http}` };
    if (type === "networkError" && (counts.network || 0) < 2)
      return { action: "startLoad", delayMs: 800 * ((counts.network || 0) + 1) };
    if (type === "mediaError" && (counts.media || 0) < 2)
      return { action: "recoverMedia", delayMs: 300 };
    return { action: "failover", reason: type || "fatal" };
  }
  // How long a non-advancing playhead may buffer before failover.
  // Slow connections get a fair window (switching servers on a
  // slow line just restarts the same wait elsewhere); a fast line
  // with alternatives fails over quickly. Startup is stricter
  // than mid-playback, where the current server already proved
  // it can play.
  function stallTimeoutMs(opts = {}) {
    const down = Number(opts.downlinkMbps);
    const slow = Number.isFinite(down) && down > 0 && down < 2.5;
    const verySlow = Number.isFinite(down) && down > 0 && down < 1;
    if (!opts.alternatives) return opts.phase === "startup" ? 18000 : 22000;
    // v1.8.53: a provider that already failed this session gets a
    // short window, not another full one. His log spent 7s twice on
    // the same TopCinema candidate at position 0 with no frame.
    // v1.8.95: repeated window scales with the line — at
    // 600kbps-1.5Mbps one 744KB fragment needs 4-10s, so 2.5s
    // killed attempts that then recovered playing (his log).
    if (opts.repeated) return opts.phase === "startup"
      ? (verySlow || slow ? 7000 : 2500)
      : (verySlow || slow ? 9000 : 5000);
    if (opts.phase === "startup") {
      // v1.8.35: his Dec 17 log killed five attempts at exactly
      // ~4.0s; two then emitted `playing` 1-3s later as stale
      // events, and another title needed 7.79s to first frame.
      // navigator.connection.downlink is not evidence his line
      // is fast, so 4s is no longer the startup floor. A
      // probe-validated candidate and a resume seek (a fresh
      // range fetch, not byte 0) each earn a little more; the
      // progress extension below still separates slow from dead.
      let ms = verySlow ? 12000 : slow ? 9000 : 7000;
      if (opts.prepared) ms += 1500;
      if (opts.resume) ms += 1500;
      return Math.min(ms, 15000);
    }
    return verySlow ? 15000 : slow ? 11000 : 8000;
  }
  // Absolute stall deadline (v1.8.3): before the first `playing`
  // event, `waiting`/`stalled` must NOT push the deadline out --
  // re-arming a fresh timeout on every waiting event let a dead
  // first server spin forever (Vinland Saga screenshot: stream
  // found, Loading... with no failover). The startup deadline is
  // fixed when the attempt begins; only real playback (hasPlayed)
  // earns a fresh playback-phase deadline.
  function stallDeadlineMs(opts = {}) {
    const now = Number(opts.now) || 0;
    const timeout = Math.max(500, Number(opts.timeoutMs) || 4000);
    const existing = Number(opts.existingDeadline) || 0;
    if (!opts.hasPlayed && existing > now) return existing;
    return now + timeout;
  }
  // Buffered-progress extension (v1.8.24): his TopCinema attempt
  // died stall-timeout at position 0. The proxy answers in bounded
  // windows, so before first frame the playhead cannot move -- but
  // the buffered range growing IS progress on a slow line, and
  // killing that server restarts the same wait elsewhere. Grant a
  // bounded extension only while bufferedEnd actually grows, with
  // a hard startup cap so a trickling dead server still fails over.
  function stallProgressDeadline(opts = {}) {
    const now = Number(opts.now) || 0;
    const grew = (Number(opts.bufferedEnd) || 0)
      - (Number(opts.lastBufferedEnd) || 0);
    // v1.8.35: buffered ranges are not the only progress. A
    // resume seek can sit inside one range while metadata/data
    // arrive (readyState >= 2 / a recent progress event); his
    // attempts emitted `playing` just after the 4s kill. Recent
    // media progress earns the same bounded extension; silence
    // earns nothing.
    const lastProgress = Number(opts.lastProgressAt) || 0;
    const recentProgress = lastProgress > 0
      && now - lastProgress <= 3000
      && (Number(opts.readyState) || 0) >= 1;
    if (grew < 0.25 && !recentProgress) return null;
    const started = Number.isFinite(Number(opts.attemptStartedAt))
      ? Number(opts.attemptStartedAt) : now;
    const cap = started + (Number(opts.maxStartupMs) || 20000);
    if (now >= cap) return null;
    const timeout = Math.max(500, Number(opts.timeoutMs) || 3000);
    return Math.min(now + timeout, cap);
  }
  // After a stall, another variant from the SAME provider is
  // usually the same slow CDN wearing a different host (his log:
  // TopCinema -> MyCima -> TopCinema -> TopCinema -> MyCima).
  // Move same-provider leftovers behind every other provider;
  // they stay available if nothing else exists. Stable order
  // inside each group; the failed prefix is untouched.
  function failoverOrderAfterStall(candidates, failedIdx, providerOf) {
    const list = [...(candidates || [])];
    const at = Math.max(0, Number(failedIdx) || 0);
    if (at + 1 >= list.length) return list;
    const name = (c) => String(providerOf ? providerOf(c)
      : c?.source || c?.label || "").trim().toLowerCase();
    const failed = name(list[at]);
    if (!failed) return list;
    const rest = list.slice(at + 1);
    const other = rest.filter((c) => name(c) !== failed);
    if (!other.length) return list;
    return [...list.slice(0, at + 1), ...other,
      ...rest.filter((c) => name(c) === failed)];
  }
  // First-frame priority gate (v1.8.3): once a stream exists and
  // the player is loading its first frame, background discovery
  // (tail lanes, plugin workers, queued extraction) pauses so the
  // first segment owns the connection. No stream yet = no gate:
  // discovery is then the thing the user is waiting for.
  function firstFrameGateActive(opts = {}) {
    return !!opts.hasStream
      && (Number(opts.gateUntil) || 0) > (Number(opts.now) || 0);
  }
  // Clamp a seek target to what is actually seekable: finite
  // duration (live/Infinity never paints NaN) and, when the
  // element reports seekable ranges, inside a real range.
  function clampSeekTarget(target, duration, ranges) {
    let t = Math.max(0, Number(target) || 0);
    if (Number.isFinite(duration) && duration > 0)
      t = Math.min(t, Math.max(0, duration - 0.5));
    const list = (ranges || []).filter((r) =>
      Number.isFinite(r?.start) && Number.isFinite(r?.end) && r.end > r.start);
    if (list.length) {
      const inside = list.find((r) => t >= r.start && t <= r.end);
      if (!inside) {
        const nearest = list.reduce((best, r) =>
          Math.abs(t - r.start) < Math.abs(t - best.start)
            || Math.abs(t - r.end) < Math.abs(t - best.end) ? r : best, list[0]);
        t = t < nearest.start ? nearest.start
          : Math.min(t, Math.max(nearest.start, nearest.end - 0.5));
      }
    }
    return t;
  }
  // One fragment's own measurement: how long it took and how big it
  // was. Pure so it can be tested, and so the numbers used to decide
  // bandwidth are not computed inline in a handler where a variable
  // can fall out of scope.
  //
  // This exists because of a real defect: the first-fragment sample in
  // main.js was computed with consts scoped to an inner block and then
  // read outside it, so the handler threw ReferenceError on the first
  // fragment of every HLS play and the only real bandwidth measurement
  // the app has never landed. Returning a value instead of leaking two
  // locals makes that mistake impossible to repeat.
  function fragmentSample(fragOrEvent, fallbackBytes) {
    const stats = fragOrEvent?.frag?.stats || fragOrEvent?.stats || {};
    const start = Number(stats?.loading?.start);
    const end = Number(stats?.loading?.end);
    const ms = Number.isFinite(start) && Number.isFinite(end) ? end - start : NaN;
    const bytes = Number(fallbackBytes) || Number(stats.total) || Number(stats.loaded) || 0;
    const impliedKbps = Number.isFinite(ms) && ms > 0
      ? Math.round((bytes * 8) / ms) : 0;
    return { ms, bytes, impliedKbps, usable: Number.isFinite(ms) && ms > 0 };
  }
  // Pick an HLS audio rendition for a preferred language without
  // switching servers. Matches lang code (ar, ara, ar-EG), native
  // or English names supplied by the caller, or the track name.
  function audioTrackIndexForLang(tracks, lang, names = []) {
    if (!lang || lang === "original" || !tracks?.length) return -1;
    const want = String(lang).toLowerCase();
    const aliases = new Set([want, ...names.map((n) =>
      String(n).toLowerCase())]);
    const iso3 = { ar: "ara", en: "eng", fr: "fra", es: "spa",
      de: "deu", it: "ita", pt: "por", tr: "tur", ja: "jpn",
      ko: "kor", ru: "rus", fa: "fas", hi: "hin", zh: "zho" };
    if (iso3[want]) aliases.add(iso3[want]);
    return tracks.findIndex((tr) => {
      const code = String(tr?.lang || "").toLowerCase();
      if (code && (aliases.has(code) || code.split("-")[0] === want))
        return true;
      const name = String(tr?.name || "").toLowerCase();
      return [...aliases].some((a) => a.length > 2 && name.includes(a));
    });
  }

  // Google profile persisted in localStorage must never carry
  // tokens (v1.4.5): the refresh token lives in the Windows
  // Credential Manager via Rust; the access token is never stored.
  function scrubGoogleAccount(a) {
    if (!a || typeof a !== "object") return null;
    const out = {};
    for (const k of ["subject", "name", "email", "picture", "expiresAt"])
      if (a[k] != null) out[k] = a[k];
    return out;
  }

  // v1.8.21 account isolation: the stable Google subject (not the
  // mutable email) names a library namespace. Legacy profiles that
  // predate subject capture fall back to normalized email until the
  // next refresh supplies the subject; main.js renames that alias
  // in place instead of treating it as a different account.
  function accountNamespaceId(account) {
    const subject = String(account?.subject || "").trim();
    if (subject)
      return "google:" + subject.replace(/[^a-zA-Z0-9._-]/g, "_");
    const email = String(account?.email || "").trim().toLowerCase();
    return email ? "google-email:" + email : "anonymous";
  }
  // Pure transition decision for the active local library. The
  // first Google account claims the pre-existing anonymous library
  // once (with a backup kept by main.js); every later switch swaps
  // snapshots, so account A's lists can never become account B's.
  function libraryNamespacePlan({ active = "anonymous",
      target = "anonymous", claimedAnonymousBy = "",
      sameAccount = false } = {}) {
    if (!target || active === target) return { action: "none" };
    if (sameAccount) return { action: "rename" };
    if (active === "anonymous" && target !== "anonymous"
        && !claimedAnonymousBy) return { action: "claim" };
    return { action: "swap" };
  }
  // Bounded LRU cache with TTL (v1.8.21): catalogue/details pages
  // used to accumulate for the whole session on a low-RAM PC and
  // could serve stale metadata forever.
  function createBoundedCache({ max = 100, ttlMs = 0,
      now = () => Date.now() } = {}) {
    const cap = Math.max(1, Math.floor(max) || 1);
    const map = new Map();
    const fresh = (entry) => entry
      && (!ttlMs || now() - entry.at < ttlMs);
    return {
      get(key) {
        const entry = map.get(key);
        if (!fresh(entry)) { map.delete(key); return undefined; }
        map.delete(key); map.set(key, entry); // LRU refresh
        return entry.value;
      },
      has(key) {
        const entry = map.get(key);
        if (!fresh(entry)) { map.delete(key); return false; }
        return true;
      },
      set(key, value) {
        map.delete(key);
        map.set(key, { value, at: now() });
        while (map.size > cap) map.delete(map.keys().next().value);
        return value;
      },
      delete(key) { return map.delete(key); },
      clear() { map.clear(); },
      get size() { return map.size; },
    };
  }

  // v1.8.0 Google Drive sync helpers. Hash decides whether the
  // local library changed since the last push (cheap djb2 over the
  // payload text); status stores merge newest-wins per work so a
  // status set on another PC is not clobbered by an older copy.
  function libraryHash(text) {
    let h = 5381;
    const str = String(text || "");
    for (let i = 0; i < str.length; i++)
      h = ((h << 5) + h + str.charCodeAt(i)) >>> 0;
    return h.toString(36) + ":" + str.length;
  }
  function mergeStatusStore(local, remote) {
    const out = { ...(local && typeof local === "object" ? local : {}) };
    let changed = 0;
    if (remote && typeof remote === "object" && !Array.isArray(remote))
      for (const [k, v] of Object.entries(remote)) {
        if (!v || typeof v !== "object" || !v.item?.id) continue;
        if (!out[k] || (v.at || 0) > (out[k].at || 0)) { out[k] = v; changed++; }
      }
    return { store: out, changed };
  }
  // v1.8.1 lifecycle-aware timeout. The old inline Promise.race in
  // main.js leaked its timer on every fast resolve and, worse, a
  // late rejection of the losing promise surfaced as an
  // unhandledrejection in crash.log. Here the timer is always
  // cleared and late settlement is always handled. Note: this
  // bounds waiting, it cannot cancel a Tauri invoke already in
  // Rust — Rust-side timeouts remain the real cancellation.
  function withTimeout(promise, ms, fallback = null) {
    const wait = Number.isFinite(ms) && ms > 0 ? ms : 0;
    return new Promise((resolve) => {
      let done = false;
      const finish = (v) => { if (!done) { done = true; clearTimeout(timer); resolve(v); } };
      const timer = setTimeout(() => finish(fallback), wait);
      Promise.resolve(promise).then(finish, () => finish(fallback));
    });
  }
  // v1.8.40: a slow answer is not a wrong answer. The frontend
  // budget around a provider search / page fetch / extraction is a
  // SCHEDULING deadline (it keeps the first wave cheap); the Tauri
  // invoke behind it keeps running in Rust either way, so dropping
  // the answer pays for the request twice and gets nothing.
  // Measured 2026-12-17 from a clean line: Akwam answers a search in
  // 7-10s and Aflaam in 3.5s while the frontend budget for a search
  // is a flat 2.6s, so the Arabic sources that DO return results
  // were dropped on every hunt and the hunt ran to its 20s cap with
  // nothing. keepLateAnswer hands the caller the early value at the
  // deadline and still delivers the answer that lands afterwards.
  const LATE_ANSWER = { late: true };
  function keepLateAnswer(promise, ms) {
    const p = Promise.resolve(promise).then((v) => v, () => null);
    let timer = null;
    const deadline = new Promise((resolve) => {
      timer = setTimeout(() => resolve(LATE_ANSWER),
        Number.isFinite(ms) && ms > 0 ? ms : 0);
    });
    const early = Promise.race([p, deadline]).then((v) => {
      clearTimeout(timer);
      return v === LATE_ANSWER
        ? { value: null, late: true }
        : { value: v, late: false };
    });
    return { early, late: p };
  }
  // v1.8.40: the first wave stays cheap (flood control), but once
  // the hunt has found nothing the budget grows toward the
  // transport's own ceiling instead of dropping a source that was
  // still answering. With a candidate already in hand the tight
  // budget stays: the tail is enrichment then, not the play path.
  // A walled host answers 403 and the hidden webview renders the
  // challenge, which costs up to 14s (lib.rs `browser_fetch_html`). The
  // search budget was 3.5-8s, so the rescue could not land inside the
  // time it was given: the provider was counted failed before the
  // webview answered, and the path was wired to lose. Only the first
  // attempt at a host can enter the webview (the host is remembered
  // afterwards), so that attempt alone gets a ceiling past the webview
  // budget plus a margin. A fast host still answers in its own time:
  // this is a ceiling, not a wait.
  // The render budget is 8s in lib.rs (BROWSER_RENDER_BUDGET_MS), decided
  // against his one-second start target rather than against the queue: a
  // host that needs fourteen seconds to render was never going to meet a
  // one-second start, so the budget is short and the fall-through is fast.
  // The search budget still has to cover one whole render plus a margin,
  // or the rescue lands after the provider was counted failed.
  const WEBVIEW_BUDGET_MS = 8000;
  const WEBVIEW_MARGIN_MS = 4000;
  function searchBudgetMs(opts = {}) {
    const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
    const base = Math.min(20000, Math.max(800, num(opts.baseMs, 2600)));
    const ceiling = Math.min(20000, opts.webview
      ? Math.max(base, WEBVIEW_BUDGET_MS + WEBVIEW_MARGIN_MS)
      : Math.max(base, num(opts.ceilingMs, 7000)));
    if ((Number(opts.found) || 0) > 0) return Math.round(base);
    const elapsed = Math.max(0, Number(opts.elapsedMs) || 0);
    if (elapsed <= 2500) return Math.round(base);
    const t = Math.min(1, (elapsed - 2500) / 3500);
    return Math.round(base + (ceiling - base) * t);
  }
  // v1.8.40: the first `playing` event is not a buffer. Discovery
  // was released the instant it fired, with one segment buffered,
  // so the plugin pool, addons and extractors flooded the line
  // exactly while the stream was trying to fill it — the rebuffer
  // loop behind "the film takes forever to start". Enrichment now
  // waits for a real cushion, resumes when playback is paused (the
  // line is free), and can never be held longer than maxWaitMs.
  function enrichmentGateActive(opts = {}) {
    if (!opts.hasStream) return false;
    const now = Number(opts.now) || 0;
    if (now < (Number(opts.gateUntil) || 0)) return true;
    if (!opts.playing) return false;
    if (opts.cushionOk !== false) return false;
    const since = Number(opts.cushionSince) || 0;
    if (!since) return true;
    return now - since < (Number(opts.maxWaitMs) || 45000);
  }
  // v1.8.41: "remember the source that worked for each title".
  // The old memory kept only the winning URL, and a signed stream URL
  // is dead within hours, so a repeat Play could not actually start
  // from it: the next hunt re-discovered the same answer from
  // scratch. The provider identity survives, so a repeat asks that
  // provider first instead of hunting every source again.
  function rememberHostOf(url) {
    try {
      return String(new URL(url).hostname || "").toLowerCase()
        .replace(/^www\./, "");
    } catch { return ""; }
  }
  // Accepts both stored shapes: the old plain URL string and the
  // {url, host, provider, at} entry that replaces it.
  function rememberedSourceEntry(prev) {
    if (!prev) return null;
    if (typeof prev === "string") {
      const host = rememberHostOf(prev);
      return host ? { url: prev, host, provider: "", at: 0 } : null;
    }
    if (typeof prev !== "object") return null;
    const url = typeof prev.url === "string" ? prev.url : "";
    const host = String(prev.host || rememberHostOf(url) || "").toLowerCase();
    const provider = typeof prev.provider === "string" ? prev.provider : "";
    if (!url && !host && !provider) return null;
    // v1.8.47: the entry also carries what it takes to replay the
    // stream without searching again - the raw (unproxied) URL for
    // expiry detection, the candidate kind and the quality it played
    // at. Older entries simply do not have them.
    return { url, host, provider, at: Number(prev.at) || 0,
      rawUrl: typeof prev.rawUrl === "string" ? prev.rawUrl : "",
      kind: typeof prev.kind === "string" ? prev.kind : "",
      quality: Number(prev.quality) || 0 };
  }
  // Lift the provider that played this title last time to the front
  // of the hunt, ahead of the memory tiers and the fit order. One
  // provider moves; the rest of the order, the fast-lane size and
  // the request budget are untouched.
  function orderProvidersForTitle(providers, opts = {}) {
    const list = Array.isArray(providers) ? providers.slice() : [];
    if (list.length < 2) return list;
    const want = opts.remembered || null;
    const norm = (v) => String(v || "").trim().toLowerCase();
    const name = norm(want?.provider || want?.name);
    const host = norm(want?.host).replace(/^www\./, "");
    if (!name && !host) return list;
    const idx = list.findIndex((p) =>
      (name && (norm(p?.internalName) === name || norm(p?.name) === name))
      || (host && norm(p?.host || p?.domain).replace(/^www\./, "") === host));
    if (idx <= 0) return list;
    const [hit] = list.splice(idx, 1);
    return [hit, ...list];
  }
  // v1.8.41: measured speed per provider, from the server memory
  // that already records every extract's latency (msTotal/msSamples).
  // "Fastest server first" has to mean the one that has actually been
  // fast on this machine, not the one that looks best on paper.
  function providerSpeedClass(memory, providerName, opts = {}) {
    const fastMs = Number(opts.fastMs) || 2500;
    const slowMs = Number(opts.slowMs) || 8000;
    const label = canonicalServerLabel(providerName);
    if (!label) return { cls: 1, ms: null, samples: 0 };
    let total = 0, samples = 0;
    for (const [key, st] of Object.entries(memory?.servers || {})) {
      if (!st) continue;
      const [l] = String(key).split("|");
      if (l !== label) continue;
      total += Number(st.msTotal) || 0;
      samples += Number(st.msSamples) || 0;
    }
    if (samples < 2) return { cls: 1, ms: null, samples };
    const ms = Math.round(total / samples);
    if (!Number.isFinite(ms) || ms <= 0) return { cls: 1, ms: null, samples };
    return { cls: ms <= fastMs ? 0 : ms >= slowMs ? 2 : 1, ms, samples };
  }
  // v1.8.41: ONE provider order for the hunt. The source that played
  // this title last time is pinned first; providers this machine has
  // measured as fast (<= fastMs) come next, unmeasured ones stay in
  // the caller's order, and providers measured slower than slowMs
  // sink to the back. Stable, non-mutating, and it never changes the
  // number of lanes: it only decides who goes out in them.
  function planProviderOrder(providers, opts = {}) {
    const list = Array.isArray(providers) ? providers.slice() : [];
    if (list.length < 2) return list;
    const norm = (v) => String(v || "").trim().toLowerCase();
    const want = opts.remembered || null;
    const wantName = norm(want?.provider || want?.name);
    const wantHost = norm(want?.host).replace(/^www\./, "");
    const isRemembered = (p) => !!p && ((wantName
      && (norm(p.internalName) === wantName || norm(p.name) === wantName))
      || (wantHost
        && norm(p.host || p.domain).replace(/^www\./, "") === wantHost));
    const groupOf = typeof opts.groupOf === "function" ? opts.groupOf : () => 0;
    // v1.8.53: how often this source has handed a direct MP4. A
    // faststart MP4 renders from its first few hundred KB while an HLS
    // candidate needs a whole segment, so a source that gives one is
    // worth a lane earlier than one that does not - but only as a
    // tiebreak inside the group and the speed class, never ahead of
    // them.
    const directOf = typeof opts.directOf === "function" ? opts.directOf : () => 0;
    const decorated = list.map((p, i) => ({
      p, i,
      group: Number(groupOf(p?.internalName || p?.name)) || 0,
      pinned: isRemembered(p) ? 0 : 1,
      speed: providerSpeedClass(opts.memory, p?.internalName || p?.name, opts),
      direct: Number(directOf(p?.internalName || p?.name)) || 0 }));
    // v1.8.44: the GROUP is the first key - Arabic providers before
    // foreign ones - then the per-title winner inside that group, then
    // measured speed inside it. A remembered or measured-fast foreign
    // provider never jumps ahead of the Arabic group, which is what he
    // asked for: Arabic providers always get priority.
    decorated.sort((a, b) => (a.group - b.group)
      || (a.pinned - b.pinned)
      || (a.speed.cls - b.speed.cls)
      || (b.direct - a.direct)
      || (a.i - b.i));
    return decorated.map((d) => d.p);
  }
  // v1.8.45: hls.js was configured with a flat 4.5s fragment timeout
  // and a single retry, which is shorter than one fragment on a slow
  // line. A 6s 1080p fragment (~3.75 MB) needs ~10s at 3 Mbps, so
  // every HLS attempt died at 2 x 4.5s with no frame at all (his log:
  // stall-timeout 10543ms and 9024ms, firstFrame=0), and a seek,
  // which always loads a fresh fragment, hit the same wall and looked
  // like a hang. The timeout is now derived from the level's own
  // bitrate and fragment duration against the measured bandwidth,
  // with a floor so a slow-but-alive segment still gets its chance.
  // v1.8.78: how long the FIRST fragment may take, from the same two
  // measurements the fragment timeout uses. His 1.8.77 log: a 7890KB
  // fragment covering 12.387s on a line measured at 3874kbps needs
  // ~16.7s, the startup stall window expired at 12282ms, and the
  // attempt was thrown away one fragment short of a frame.
  // v1.8.79: one reading of the quality setting. The picker stores
  // "auto" or a height, but an older settings blob can hold "" or null,
  // and two places in main.js disagreed about what that means: the
  // quality label normalised it with `|| "auto"` while the start-level
  // cap compared the raw value with "auto", so the app displayed Auto
  // and took the pinned-quality path, where parseInt("") is NaN and
  // nothing is chosen at all.
  function isAutoQualityValue(v) {
    if (v === null || v === undefined) return true;
    const s = String(v).trim().toLowerCase();
    return s === "" || s === "auto";
  }
  function startupBudgetMs(opts = {}) {
    const floor = Number(opts.floorMs) || 15000;
    const cap = Math.max(floor, Number(opts.capMs) || 60000);
    const bitrate = Number(opts.bitrate) || 0;
    const fragSec = Number(opts.fragSeconds) || 6;
    const bandwidth = Number(opts.bandwidthBps) || 0;
    if (bitrate <= 0 || bandwidth <= 0) return floor;
    const expectedMs = (bitrate * fragSec / bandwidth) * 1000;
    return Math.round(Math.min(cap, Math.max(floor, expectedMs * 2 + 2000)));
  }
  function hlsFragmentTimeoutMs(opts = {}) {
    const floor = Number(opts.floorMs) || 15000;
    const cap = Math.max(floor, Number(opts.capMs) || 60000);
    const bitrate = Number(opts.bitrate) || 0;
    const fragSec = Number(opts.fragSeconds) || 6;
    const bandwidth = Number(opts.bandwidthBps) || 0;
    if (bitrate <= 0 || bandwidth <= 0)
      return Math.round(Math.min(cap, Math.max(floor, 20000)));
    const expectedMs = (bitrate * fragSec / bandwidth) * 1000;
    return Math.round(Math.min(cap, Math.max(floor, expectedMs * 2.5 + 2000)));
  }
  // v1.8.1 sync tombstones: union merge could never propagate a
  // deletion, so a removed playlist item resurrected from Drive.
  // A tombstone is { "field:identity": deletedAtMs }. Merge keeps
  // the newest per key, prunes after 180 days, caps at 2000.
  const TOMBSTONE_TTL_MS = 180 * 24 * 3600 * 1000;
  function mergeTombstones(local, remote, now = Date.now()) {
    const out = {};
    for (const src of [local, remote]) {
      if (!src || typeof src !== "object" || Array.isArray(src)) continue;
      for (const [k, at] of Object.entries(src)) {
        const t = Number(at);
        if (!k || !Number.isFinite(t) || now - t > TOMBSTONE_TTL_MS) continue;
        if (!out[k] || t > out[k]) out[k] = t;
      }
    }
    const keys = Object.keys(out);
    if (keys.length > 2000) {
      keys.sort((a, b) => out[b] - out[a]);
      for (const k of keys.slice(2000)) delete out[k];
    }
    return out;
  }
  // Diff the id snapshot from the last successful sync against the
  // current ids: vanished ids become tombstones, (re-)appeared ids
  // clear theirs, so delete-then-re-add works.
  function diffTombstones(prevIds, curIds, existing, now = Date.now()) {
    const prev = new Set(Array.isArray(prevIds) ? prevIds : []);
    const cur = new Set(Array.isArray(curIds) ? curIds : []);
    const out = mergeTombstones(existing, null, now);
    for (const id of prev) if (!cur.has(id)) out[id] = now;
    for (const id of cur) if (!prev.has(id)) delete out[id];
    return mergeTombstones(out, null, now);
  }
  function filterTombstoned(items, field, tombstones, keyOf) {
    if (!Array.isArray(items)) return items;
    if (!tombstones || !Object.keys(tombstones).length) return items;
    return items.filter((i) => {
      const k = keyOf(i);
      return !k || !tombstones[`${field}:${k}`];
    });
  }
  // Single-flight: concurrent callers share one in-flight run, so
  // e.g. two boot paths cannot race an OAuth refresh token rotation.
  function createSingleFlight(fn) {
    let flight = null;
    return (...args) => {
      if (!flight)
        flight = Promise.resolve().then(() => fn(...args))
          .finally(() => { flight = null; });
      return flight;
    };
  }

  // Time-to-first-frame instrumentation (v1.4.7): the nine stages
  // from click to first rendered frame. First mark wins (a late
  // duplicate event from a previous attempt must not move a stage),
  // unknown stages are ignored, and report() names the largest gap
  // so the bottleneck is measured, not guessed.
  // v1.8.80: levelLoaded and segmentRequested split the gap his 1.8.78
  // log could only report as one number - 5832ms between the manifest and
  // the first segment, on a fragment that then took 2487ms to download.
  // v1.8.82: the hunt became the largest gap (firstProvider->firstStream
  // was 8.7-9.6s of a 13.4s ttff), and that one interval hid three
  // different costs. firstSearch is the first search answer
  // (provider_search), firstLinks the first player page that yielded a
  // link (provider_links = page fetch + extraction), so the remaining
  // step to firstStream is the pick and the push.
  const TTFF_STAGES = ["click", "discoveryStart", "firstProvider",
    "firstSearch", "firstLinks", "firstStream", "candidateSelected",
    "playerInit", "manifestParsed", "levelLoaded", "segmentRequested",
    "firstSegment", "firstFrame"];
  function createPlaybackTiming(now = () => Date.now()) {
    const marks = {};
    return {
      mark(stage, at) {
        if (!TTFF_STAGES.includes(stage) || marks[stage] != null)
          return false;
        marks[stage] = at != null ? at : now();
        return true;
      },
      get(stage) { return marks[stage] ?? null; },
      set(stage, at) {
        if (!TTFF_STAGES.includes(stage)) return false;
        marks[stage] = at;
        return true;
      },
      report() {
        const present = TTFF_STAGES.filter((x) => marks[x] != null);
        const gaps = {};
        let largest = null;
        for (let i = 1; i < present.length; i++) {
          const gap = Math.max(0, marks[present[i]] - marks[present[i - 1]]);
          gaps[present[i - 1] + "->" + present[i]] = gap;
          if (!largest || gap > largest.ms)
            largest = { stage: present[i - 1] + "->" + present[i], ms: gap };
        }
        const total = marks.click != null && marks.firstFrame != null
          ? Math.max(0, marks.firstFrame - marks.click) : null;
        return { marks: { ...marks }, gaps, largest, total };
      },
    };
  }

  // AnimeThemes payload -> the anime's official OP/ED sequences
  // (v1.4.8). One card per theme entry version; the best hosted
  // video wins per entry: creditless (the clean official sequence)
  // first, then resolution up to 1080p and Blu-ray source, with
  // spoiler/NSFW entries deprioritised. Only real AnimeThemes
  // WebM links survive — nothing is invented or guessed.
  function normalizeAnimeThemes(payload) {
    const anime = Array.isArray(payload?.anime) ? payload.anime[0]
      : payload?.anime || payload?.data?.[0] || null;
    const out = [], seen = new Set();
    for (const theme of anime?.animethemes || []) {
      const type = String(theme?.type || "").toUpperCase();
      if (type !== "OP" && type !== "ED") continue;
      const sequence = Number(theme.sequence) || 1;
      const song = theme.song?.title || null;
      const artists = (theme.song?.artists || [])
        .map((a) => a?.name).filter(Boolean).join(", ") || null;
      for (const entry of theme.animethemeentries || []) {
        let best = null;
        for (const v of entry?.videos || []) {
          const url = String(v?.link || "");
          let host = "";
          try { host = new URL(url).hostname; } catch { continue; }
          if (!/(^|\.)animethemes\.moe$/i.test(host)
              || !/\.webm(\?|$)/i.test(url)) continue;
          const resolution = Number(v.resolution) || 0;
          const score = (v.nc ? 1000 : 0)
            + Math.min(resolution, 1080)
            + (/bd|blu/i.test(String(v.source || "")) ? 40
              : /web/i.test(String(v.source || "")) ? 20 : 0)
            + (v.subbed ? 2 : 0)
            - (entry.spoiler ? 500 : 0) - (entry.nsfw ? 500 : 0);
          if (!best || score > best.score)
            best = { score, url, resolution: resolution || null,
              nc: !!v.nc, source: v.source || null };
        }
        if (!best || seen.has(best.url)) continue;
        seen.add(best.url);
        out.push({ type, sequence, song, artists,
          version: entry.version ?? null,
          episodes: entry.episodes || null,
          spoiler: !!entry.spoiler,
          url: best.url, resolution: best.resolution,
          nc: best.nc, source: best.source });
      }
    }
    return out.sort((a, b) =>
      (a.type === b.type ? 0 : a.type === "OP" ? -1 : 1)
      || a.sequence - b.sequence
      || (a.version ?? 0) - (b.version ?? 0));
  }

  // ---------- v1.5.3: trailer, character facts, favorite episodes ----------
  // Trailers are the one deliberate exception to Mivo's own player
  // (user correction): a validated YouTube id plays in YouTube's
  // normal embedded player inside the trailer window. Episode/movie
  // streams never use this path.
  function youtubeTrailerEmbedUrl(id, opts = {}) {
    const clean = String(id || "").trim();
    if (!/^[A-Za-z0-9_-]{6,20}$/.test(clean)) return null;
    const mute = opts === true || opts?.mute;
    // v1.8.59: with the JS API on, the player posts onReady /
    // onStateChange / onError to the parent, which is the only honest
    // way to tell a playing video from YouTube's own "unavailable"
    // page (that one loads like a player and reports nothing).
    const api = opts !== true && opts?.api;
    const origin = api && opts?.origin ? `&origin=${encodeURIComponent(opts.origin)}` : "";
    return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(clean)}`
      + "?autoplay=1&rel=0&playsinline=1" + (mute ? "&mute=1" : "")
      + (api ? "&enablejsapi=1" : "") + origin;
  }
  // v1.8.26 (13-fixes item 2): the 40ms grace only ends the hunt
  // once at least three candidates have landed; below that the
  // hunt keeps going to the dub grace / hunt cap instead of
  // stopping before the second server arrives.
  // v1.8.31: name the stage a slow preparation is stuck in, so
  // the next 90s log says WHERE instead of just prep-ready ms=.
  function prepStuckStage(s = {}) {
    if (s.validated) return "validated";
    if (s.validating) return "probe";
    if ((s.discovered || 0) > 0) return "awaiting-probe";
    if (s.queued) return "queued-behind-hunt";
    if (s.checking) return "discovery";
    return "no-candidate";
  }
  // v1.8.132 unified audio-aware commit state: cleanliness and
  // dub-readiness used to be computed over DIFFERENT candidates
  // (any clean sub + any dirty dub read as "clean dub ready" and
  // committed at 40ms). One state, judged on the subset that
  // satisfies the audio preference.

  // v1.8.132: a work whose release date is still in the future
  // (The Odyssey 2026 frame) must say so honestly instead of
  // hunting dead servers and reporting "could not play". A bare
  // current year with no date is NOT future evidence.
  function releaseState(item, nowMs = Date.now()) {
    const raw = item?.released || item?.releaseDate || item?.release_date || "";
    const at = Date.parse(raw);
    if (Number.isFinite(at))
      return at > nowMs + 86400000
        ? { state: "future", at } : { state: "released", at };
    const year = parseInt(String(item?.year || "").slice(0, 4), 10);
    const nowYear = new Date(nowMs).getFullYear();
    if (Number.isFinite(year) && year > nowYear)
      return { state: "future", at: null, year };
    return { state: "unknown", at: null };
  }
  function huntCommitState(cands, dubPref, cleanOf, dubMatchFn) {
    const live = (cands || []).filter(Boolean);
    const bestOf = (rows) => rows.some((c) => cleanOf(c) === "clean")
      ? "clean" : rows.some((c) => cleanOf(c) === "unknown")
        ? "unknown" : rows.length ? "dirty" : null;
    const dubRows = dubPref
      ? live.filter((c) => dubMatchFn(c, dubPref)) : [];
    return { count: live.length,
      dubReady: !dubPref || dubRows.length > 0,
      bestCleanliness: bestOf(live) || "unknown",
      // undefined = no audio preference (legacy policy);
      // null = preference set, no dub candidate yet.
      dubCleanliness: dubPref ? bestOf(dubRows) : undefined };
  }
  function huntShouldStop({ count = 0, dubReady = true,
      elapsedMs = 0, bestCleanliness = "clean",
      dubCleanliness = undefined,
      huntElapsedMs = 0 } = {}) {
    if (!count) return false;
    if (dubCleanliness !== undefined) {
      // Audio-aware path (v1.8.132): the dub subset decides.
      if (dubCleanliness === "clean") return elapsedMs >= 40;
      if (dubCleanliness === "unknown") return elapsedMs >= 550; // v1.8.132 compressed grace, late clean upgrade still swaps
      if (dubCleanliness === "dirty") {
        // A dirty dub is never offered (rule 6); a clean original
        // already in hand beats waiting 2.5s for a clean dub.
        if (bestCleanliness === "clean") return elapsedMs >= 300;
        return elapsedMs >= 1800;
      }
      // No dub yet: dub grace, but cleanliness still gates.
      if (bestCleanliness === "dirty") return elapsedMs >= 1800;
      if (bestCleanliness === "unknown") return elapsedMs >= 550;
      return elapsedMs >= 300;
    }
    // v1.8.122 (rules 1+3): the 40ms first-stream commit ignored
    // cleanliness, so a dirty stream landing first played while a
    // clean one 300ms behind never got its chance — the deadline
    // clean-wait below was dead code on the cold path. One stated
    // trade-off now: clean commits at once; unknown gets a short
    // 550ms grace for a clean arrival (v1.8.132: 900ms made
    // the 3s ceiling unreachable cold; late clean upgrade swaps
    // seamlessly); dirty-only waits up to 1.8s from the first stream (never past 6s of hunt), then
    // commits and the late clean-upgrade swaps seamlessly.
    // Cap from first stream, not hunt start (v1.8.123): a dirty
    // stream landing at 6s of hunt used to commit instantly with
    // no chance for a clean one behind it.
    if (bestCleanliness === "dirty") return elapsedMs >= 1800;
    if (bestCleanliness === "unknown" && elapsedMs < 550) return false;
    // v1.8.41: the first valid candidate plays NOW. v1.8.31 held a
    // single-candidate hunt for 2s so a second server could land and
    // rank first; on a line where the other sources are slow that was
    // two seconds of spinner on every cold Play for a stream that was
    // already ready. The tail keeps running behind playback and the
    // player's own upgrade path swaps in a better source when one
    // lands, so the wait bought ranking, not reliability.
    if (dubReady && elapsedMs >= 40) return true;
    if (!dubReady && elapsedMs >= 300) return true;
    return false;
  }
  // v1.8.26 (item 2): a re-hunt that only returns URLs already
  // tried is not a fresh chain. v1.8.88: identity, not the raw
  // URL - his 18:47 log fresh-hunt returned the same Anime3rb
  // stream re-signed (new query, same host+path), counted it
  // new=1, and the last-resort loop guard then declared the work
  // terminal without probing anything. A re-signed copy of a
  // stream already judged invalid is not a fresh candidate.
  function freshHuntNew(fresh, knownUrls) {
    const known = knownUrls instanceof Set
      ? knownUrls : new Set(knownUrls || []);
    return (fresh || []).filter((c) => c?.url && !known.has(c.url)
      && !known.has(sourceIdentity(c)));
  }
  // v1.8.26 (item 4): gate plugins on their declared tvTypes.
  // Empty/missing means unknown and stays eligible.
  function tvTypesMatchTitle(tvTypes, kind) {
    const types = (Array.isArray(tvTypes) ? tvTypes : [])
      .map((x) => String(x || "").toLowerCase().replace(/[^a-z]/g, ""))
      .filter(Boolean);
    if (!types.length) return true;
    if (kind === "anime") return types.includes("anime");
    if (kind === "series")
      return types.includes("tv") || types.includes("series")
        || types.includes("tvseries");
    return types.includes("movie");
  }
  // v1.8.26 (item 9): TVMaze singlesearch 404s on a colon suffix;
  // retry with the title before the colon.
  function tvmazeSearchTitles(title) {
    const full = String(title || "").trim();
    if (!full) return [];
    const head = full.split(":")[0].trim();
    return head && head !== full ? [full, head] : [full];
  }
  // v1.8.26 (item 9): map a single-season AniList entry onto the
  // TVMaze season whose premiere year or episode count matches,
  // instead of returning nothing for multi-season shows. No match
  // is still an honest null (never guess a season).
  function pickTvmazeSeason(rows, item = {}) {
    const bySeason = new Map();
    for (const e of rows || []) {
      if (!(e?.season >= 1) || !(e?.number >= 1)) continue;
      if (!bySeason.has(e.season)) bySeason.set(e.season, []);
      bySeason.get(e.season).push(e);
    }
    if (!bySeason.size) return null;
    if (bySeason.size === 1) return [...bySeason.keys()][0];
    const year = parseInt(String(item.year || "").match(/\d{4}/)?.[0], 10) || null;
    const count = (item.episodes || []).length || item.episodesTotal || null;
    let best = null, bestScore = 0;
    for (const [season, eps] of bySeason) {
      let score = 0;
      const years = eps.map((e) =>
        parseInt(String(e.airdate || "").slice(0, 4), 10)).filter(Boolean);
      if (year && years.length && Math.min(...years) === year) score += 2;
      if (count && eps.length === count) score += 2;
      if (score > bestScore) { bestScore = score; best = season; }
    }
    return bestScore > 0 ? best : null;
  }
  // v1.8.26 (item 12): side stories / spin-offs from AniList
  // relations, deduped, excluding works already known/watched.
  function sideStoryItems(relations, excludeIds = []) {
    const exclude = new Set([...excludeIds].map((x) => String(x)));
    const seen = new Set(), out = [];
    for (const i of relations || []) {
      const kind = relationKind(i?._relationKind);
      if (kind !== "sideStory" && kind !== "spinOff") continue;
      if (!i?.id || seen.has(String(i.id)) || exclude.has(String(i.id)))
        continue;
      seen.add(String(i.id)); out.push(i);
    }
    return out.slice(0, 8);
  }
  const parseFactDate = (v) => {
    if (!v) return null;
    const s = String(v).trim();
    const m = s.match(/^(\d{4})(?:-(\d{1,2}))?(?:-(\d{1,2}))?/);
    if (!m) return null;
    const y = +m[1], mo = m[2] ? +m[2] : 1, d = m[3] ? +m[3] : 1;
    if (y < 1800 || y > 2200 || mo < 1 || mo > 12 || d < 1 || d > 31)
      return null;
    return { y, mo, d, exact: !!(m[2] && m[3]), text: s.slice(0, 10) };
  };
  function ageFromDates(birthday, deathday = null, now = Date.now()) {
    const b = parseFactDate(birthday);
    if (!b) return null;
    const end = parseFactDate(deathday);
    const nowDate = new Date(now);
    const e = end || { y: nowDate.getUTCFullYear(),
      mo: nowDate.getUTCMonth() + 1, d: nowDate.getUTCDate(), exact: true };
    let age = e.y - b.y;
    if (b.exact && e.exact
        && (e.mo < b.mo || (e.mo === b.mo && e.d < b.d))) age--;
    // A living actor cannot be 130: that number meant the source
    // omitted the death date (or the DOB was wrong), so omit the
    // fact instead of presenting it as current age. Age at death
    // is allowed up to a generous historical bound.
    const cap = end ? 122 : 110;
    return age >= 0 && age <= cap ? age : null;
  }
  function sanitizeCharacterAge(value, opts = {}) {
    if (value == null || value === "") return null;
    const s = String(value).trim();
    if (/unknown|غير معروف/i.test(s)) return null;
    const nums = [...s.matchAll(/\d{1,4}/g)].map((m) => +m[0]);
    if (!nums.length) return null;
    // Ranges ("17-18") stay ranges; a lone implausible human age
    // is dropped. Fictional anime ages can exceed a human span,
    // but the UI labels those separately and the caller opts in.
    const cap = opts.fictional ? 10000 : 110;
    if (nums.some((n) => n > cap)) return null;
    return s;
  }
  function sanitizeCharacterFacts(info = {}, now = Date.now()) {
    const deathday = info.deathday || info.deathDate || null;
    const actorAge = ageFromDates(info.birthday, deathday, now)
      ?? sanitizeCharacterAge(info.actorAge);
    return { ...info,
      age: sanitizeCharacterAge(info.age, { fictional: !!info.voice }),
      actorAge: actorAge == null ? null : Number(actorAge),
      deathday: parseFactDate(deathday)?.text || null };
  }
  // A mononym cast credit ("Edward" in Bittersweet / عسل أسود is
  // the Egyptian actor Edward) must never be resolved against a
  // general encyclopedia: the exact-title page is a medieval king,
  // painting and all. Photo/bio lookup needs a disambiguating
  // full name; initials are the honest fallback.
  function castLookupEligible(name) {
    const tokens = String(name || "").trim().split(/\s+/)
      .filter((x) => x.replace(/[^\p{L}\p{N}]/gu, "").length >= 2);
    return tokens.length >= 2;
  }
  // Character bios: MAL/Jikan describes ANIME characters only.
  // Asking it about a live-action actor ("Edward") returns an
  // unrelated anime character or hangs the modal on "Loading…".
  function charBioPlan({ anime = false, hasBio = false,
      malCharId = null, name = "" } = {}) {
    if (anime && (malCharId || !hasBio)) return "mal";
    if (!hasBio && castLookupEligible(name)) return "wikipedia";
    return hasBio ? "keep" : "none";
  }
  const favoriteEpisodeKey = (itemId, season, episode) =>
    `${canonicalMediaId({ id: itemId })}:S${String(season ?? 0).padStart(2, "0")}`
    + `E${String(episode ?? 0).padStart(2, "0")}`;
  function normalizeFavoriteEpisode(entry) {
    const item = entry?.item || entry?.work || entry;
    const ep = entry?.episode || entry;
    if (!item?.id || ep?.season == null || ep?.episode == null) return null;
    const season = Number(ep.season), episode = Number(ep.episode);
    if (!Number.isFinite(season) || !Number.isFinite(episode)) return null;
    return {
      key: favoriteEpisodeKey(item.id, season, episode),
      at: Number(entry?.at) || 0,
      item: { id: item.id, title: item.title || "",
        media_type: item.media_type || "series",
        year: item.year || null, poster_url: item.poster_url || null,
        backdrop_url: item.backdrop_url || null,
        genres: Array.isArray(item.genres) ? item.genres.slice(0, 8) : [],
        rating: item.rating || null, adult: !!item.adult,
        isAdult: !!item.isAdult, age_rating: item.age_rating || null,
        tags: Array.isArray(item.tags) ? item.tags.slice(0, 12) : [] },
      episode: { season, episode, name: ep.name || null,
        overview: ep.overview || null, released: ep.released || null,
        rating: ep.rating || null,
        still: ep.still || ep.thumbnail_url || null,
        thumbnail_url: ep.thumbnail_url || ep.still || null,
        label: `S${season} E${episode}` },
    };
  }
  function normalizeFavoriteEpisodes(list) {
    const byKey = new Map();
    for (const raw of list || []) {
      const entry = normalizeFavoriteEpisode(raw);
      if (!entry) continue;
      const prev = byKey.get(entry.key);
      if (!prev || entry.at >= prev.at) byKey.set(entry.key, entry);
    }
    return [...byKey.values()].sort((a, b) => b.at - a.at).slice(0, 500);
  }
  function toggleFavoriteEpisode(list, item, episode, at = Date.now()) {
    const clean = normalizeFavoriteEpisodes(list);
    const entry = normalizeFavoriteEpisode({ item, episode, at });
    if (!entry) return { list: clean, added: false };
    if (clean.some((x) => x.key === entry.key))
      return { list: clean.filter((x) => x.key !== entry.key), added: false };
    return { list: normalizeFavoriteEpisodes([entry, ...clean]), added: true };
  }
  // Server/source toasts are status noise, not questions for the
  // user: identical or same-family messages inside the window are
  // coalesced into the one already on screen.
  // Audited baseline priority (2026-12-16 live search/reachability
  // check): lower priority numbers are the sources that actually
  // returned title results fastest. Server memory is added by the
  // caller and can still demote a baseline favourite that keeps
  // failing on the user's own network.
  function sourcePriorityScore(provider, anime = false) {
    const p = provider || {};
    const rank = anime
      ? (p.animePriority ?? ((p.priority ?? 50) + 20))
      : (p.priority ?? 50);
    return Math.max(0, 80 - rank * 4);
  }

  function toastFamily(msg) {
    const s = String(msg || "").toLowerCase();
    if (/switching to another server|switching server|التحويل لسيرفر|تبديل السيرفر/.test(s))
      return "server-switch";
    if (/finding the best|finding .*stream|finding fresh .*servers|checking \d+ download servers|searching.*source|البحث عن أفضل|بندور على .*سيرفر|بندور على رابط|بنجرّب \d+ سيرفر/.test(s))
      return "source-search";
    if (/all servers failed|all sources failed|no direct stream|no sources|كل السيرفرات فشلت|لا توجد مصادر|فشلت كل/.test(s))
      return "source-failed";
    return s;
  }
  function shouldShowToast(msg, last = {}, now = Date.now(), windowMs = 12000) {
    if (!msg) return false;
    const family = toastFamily(msg);
    return !(family === last.family && now - (last.at || 0) < windowMs);
  }

  // ---------- YouTube-level instant playback policies (v1.4.9) ----------
  // Signed stream URLs carry their own expiry in many provider
  // shapes. Detect the unambiguous ones (epoch seconds/ms, AWS
  // SigV4 date+duration, JWT exp) so an expired URL is never
  // replayed blindly from a persistent cache. Unknown expiry is
  // null, not a guess: age-based freshness handles those.
  function streamUrlExpiry(rawUrl) {
    let raw = String(rawUrl || "");
    try {
      const wrapped = new URL(raw);
      if (/mivo-stream\.localhost$/i.test(wrapped.hostname)
          && wrapped.searchParams.get("u"))
        raw = wrapped.searchParams.get("u");
    } catch { /* inspect raw below */ }
    let u;
    try { u = new URL(raw); } catch { return null; }
    const epochMs = (v) => {
      const n = Number(v);
      if (!Number.isFinite(n) || n <= 0) return null;
      if (n > 1e12) return n;                    // milliseconds
      if (n > 1e9) return n * 1000;              // seconds
      return null;
    };
    for (const key of ["exp", "expires", "expiry", "expire",
        "validuntil", "valid_until", "deadline", "e", "t"]) {
      const hit = epochMs(u.searchParams.get(key));
      // A bare `t`/`e` is only trusted when it is a plausible
      // epoch near the present era, not a duration/quality token.
      if (hit && hit > Date.UTC(2020, 0, 1)) return hit;
    }
    const amzDate = u.searchParams.get("X-Amz-Date");
    const amzExpires = Number(u.searchParams.get("X-Amz-Expires"));
    if (amzDate && amzExpires > 0) {
      const m = amzDate.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
      if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6])
        + amzExpires * 1000;
    }
    for (const key of ["token", "jwt", "auth"]) {
      const parts = String(u.searchParams.get(key) || "").split(".");
      if (parts.length !== 3) continue;
      try {
        const json = typeof atob === "function"
          ? atob(parts[1].replace(/-/g, "+").replace(/_/g, "/"))
          : Buffer.from(parts[1], "base64url").toString("utf8");
        const hit = epochMs(JSON.parse(json)?.exp);
        if (hit) return hit;
      } catch { /* not a JWT */ }
    }
    return null;
  }
  const candidateExpiry = (c) => Number(c?.expiresAt) || streamUrlExpiry(c?.rawUrl || c?.url);
  // Multi-layer cache decision. Metadata may live for a day, but a
  // signed URL is only trusted without refresh for a short fresh
  // window; after that it is a fallback while a fresh hunt runs in
  // parallel, and a known-expired URL is dropped outright.
  function candidateCacheDecision(entry, now = Date.now(), opts = {}) {
    const freshMs = opts.freshMs ?? 15 * 60 * 1000;
    const staleMs = opts.staleMs ?? 24 * 60 * 60 * 1000;
    const skewMs = opts.skewMs ?? 30 * 1000;
    if (!entry?.candidates?.length)
      return { state: "miss", candidates: [], refresh: true, metadata: entry?.metadata || [] };
    const age = Math.max(0, now - (entry.at || 0));
    const candidates = entry.candidates.filter((c) => {
      const exp = candidateExpiry(c);
      return !exp || exp > now + skewMs;
    });
    if (!candidates.length)
      return { state: "expired", candidates: [], refresh: true,
        metadata: entry.metadata || [] };
    if (age > staleMs)
      return { state: "expired", candidates: [], refresh: true,
        metadata: entry.metadata || [] };
    const expiringSoon = candidates.some((c) => {
      const exp = candidateExpiry(c);
      return exp && exp <= now + freshMs;
    });
    const stale = age > freshMs || expiringSoon || !entry.cfg;
    return { state: stale ? "stale" : "fresh", candidates,
      refresh: stale, metadata: entry.metadata || [] };
  }
  // Merge one hunt publish into the cached candidate list instead of
  // replacing it wholesale. A hunt's tail keeps publishing after its
  // foreground return, from its own local list: a whole-list replace
  // there resurrects candidates judged invalid during prep/playback
  // (the failure stamp lives on cache copies, never on the hunt's
  // originals), drops dub finds merged in meanwhile, and lets an
  // empty/partial list wipe a usable cache. Rules: an empty publish
  // never wipes; incoming order (ranked) leads; entries only the
  // cache has (dubs, stamped verdicts) survive; a failure verdict or
  // a prepared validation on the cached copy is inherited by the
  // incoming copy of the same stream; a superseded run (an older
  // hunt publishing over a newer hunt's entry) may only add streams
  // the entry lacks, never overwrite the fresher copy.
  function mergeCandidatePublish(existing, incoming, opts = {}) {
    const cur = Array.isArray(existing) ? existing : [];
    const inc = Array.isArray(incoming) ? incoming : [];
    if (!inc.length) return cur.slice();
    const idOf = (c) => sourceIdentity(c) || String(c?.url || "");
    const curById = new Map();
    for (const c of cur) {
      const id = idOf(c);
      if (id && !curById.has(id)) curById.set(id, c);
    }
    const out = [], seen = new Set();
    for (const c of inc) {
      if (!c?.url) continue;
      const id = idOf(c);
      if (id && seen.has(id)) continue;
      if (id) seen.add(id);
      const prev = id ? curById.get(id) : null;
      if (!prev) { out.push(c); continue; }
      if (opts.superseded) { out.push(prev); continue; }
      const merged = { ...c };
      if (prev.failureCategory && !merged.failureCategory) {
        merged.failureCategory = prev.failureCategory;
        merged.validationState = "failed";
      } else if (prev.validationState === "prepared"
          && (!merged.validationState
            || merged.validationState === "discovered"))
        merged.validationState = "prepared";
      out.push(merged);
    }
    for (const c of cur) {
      const id = idOf(c);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      out.push(c);
    }
    return out;
  }
  // A bag of one-shot timers with one dispose: everything scheduled
  // through it is cancelled together, and scheduling after dispose
  // is a no-op. The player arms several deferred actions (loading
  // note, subtitle probe, dub pass, HLS recovery) whose handles used
  // to scatter across the closure — some never stored, so they fired
  // into the next title's player after close/failover. Timers are
  // injectable so the dispose contract is unit-tested, not grepped.
  function createTimerBag(opts = {}) {
    const setTimer = opts.setTimer
      || ((fn, ms) => setTimeout(fn, ms));
    const clearTimer = opts.clearTimer
      || ((id) => clearTimeout(id));
    const pending = new Set();
    let disposed = false;
    return {
      after(ms, fn) {
        if (disposed || typeof fn !== "function") return null;
        const id = setTimer(() => { pending.delete(id); fn(); }, ms);
        pending.add(id);
        return id;
      },
      dispose() {
        disposed = true;
        for (const id of pending) clearTimer(id);
        pending.clear();
      },
      get size() { return pending.size; },
      get disposed() { return disposed; },
    };
  }
  // Metadata layer: what discovery learned (host, quality, audio,
  // order, expiry) without persisting another copy of signed URLs.
  function candidateMetadata(candidates) {
    return (candidates || []).map((c) => ({
      identity: sourceIdentity(c),
      host: (() => { try {
        return new URL(c.rawUrl || c.url).hostname.toLowerCase().replace(/^www\./, "");
      } catch { return ""; } })(),
      quality: Number(c.verifiedQuality) || Number(c.qualityNum) || 0,
      audioLang: c.audioLang || "original",
      audioLanguages: normalizeTrackLanguages(
        c.audioLanguages || c.audioTracks),
      subtitleLanguages: normalizeTrackLanguages(
        c.subtitleLanguages || c.subtitleTracks || c.subtitles),
      providerId: c.providerId || c.adapterId || c.source || null,
      contentId: c.contentId || null,
      container: c.container || (c.hls ? "hls" : "stream"),
      protocol: c.protocol || (c.hls ? "hls" : "http"),
      order: c.order ?? 99,
      foundAt: c.foundAt || null,
      expiresAt: candidateExpiry(c),
    }));
  }
  // Viewport prefetch is deliberately stingy: at most two serious
  // candidates, none on save-data / very slow links, resume/hero
  // intent first, and never a title already cached or in flight.
  function viewportPrefetchPlan(cards, opts = {}) {
    if (opts.enabled === false || opts.saveData) return [];
    const down = Number(opts.downlinkMbps);
    if (Number.isFinite(down) && down > 0 && down < 1.5) return [];
    const limit = Math.max(0, Math.min(2, opts.limit ?? 2));
    const seen = new Set();
    return (cards || [])
      .filter((c) => c?.key && !c.cached && !c.inflight && !c.playing)
      .sort((a, b) => (b.priority || 0) - (a.priority || 0)
        || (a.index || 0) - (b.index || 0))
      .filter((c) => !seen.has(c.key) && seen.add(c.key))
      .slice(0, limit);
  }
  // Staged discovery lanes: the fast lane starts now; the long
  // tail is released only after a first stream exists or a real
  // deadline passes, staggered so 100+ searches do not land in
  // the same tick and strangle the winner on a slow connection.
  function laneReleaseMs(index, opts = {}) {
    const fast = opts.fastLane ?? 8;
    if (index < fast) return 0;
    // A found stream no longer releases the whole tail at once:
    // enrichment staggers behind playback (v1.7.9).
    if (opts.hasStream)
      return Math.min(8000, (index - fast + 1) * 350);
    const base = opts.tailAfterMs ?? 3500;
    const stagger = Math.min(9000, Math.max(0, index - fast) * 300);
    return base + stagger;
  }
  // Cold vs warm TTFF benchmark summary from recorded samples.
  // Median/p75 per cache source plus the most common largest gap;
  // no sample is invented when a bucket is empty.
  function summarizeTtffSamples(samples) {
    const buckets = new Map();
    for (const s of samples || []) {
      if (!Number.isFinite(s?.total)) continue;
      const key = s.source || "cold";
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(s);
    }
    const pct = (sorted, q) => sorted.length
      ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]
      : null;
    const out = {};
    for (const [key, list] of buckets) {
      const totals = list.map((x) => x.total).sort((a, b) => a - b);
      const gaps = {};
      for (const x of list)
        if (x.largest?.stage) gaps[x.largest.stage] = (gaps[x.largest.stage] || 0) + 1;
      out[key] = { count: list.length,
        medianMs: pct(totals, 0.5), p75Ms: pct(totals, 0.75),
        rebuffers: list.reduce((n, x) => n + (x.rebuffers || 0), 0),
        largestGap: Object.entries(gaps).sort((a, b) => b[1] - a[1])[0]?.[0] || null };
    }
    return out;
  }

  // ---------- adaptive server memory (v1.5.0) ----------
  // Persistent, context-aware server reputation. The v1.4.x stats
  // were one flat bucket per label|host: a server great for anime
  // looked great for movies, old successes never faded, and an
  // offline evening punished every server tried. Memory v2 keeps
  // the server bucket PLUS scoped buckets (exact episode, content,
  // content type, protocol, quality) blended by confidence, decays
  // counts with a 14-day half-life, and never records failures the
  // network/user caused. No signed URL or token is ever an identity:
  // keys are canonical label + bare host + scope ids only.
  const SERVER_MEMORY_VERSION = 2;
  const SERVER_HALF_LIFE_MS = 14 * 864e5;
  const emptyServerStats = () => ({ ok: 0, fail: 0, extractOk: 0,
    extractFail: 0, stalls: 0, stableSec: 0, msTotal: 0, msSamples: 0,
    ttffTotal: 0, ttffSamples: 0, quality: 0, streak: 0, last: 0,
    lastOk: 0, lastFail: 0, lastValidated: 0, decayedAt: 0, recent: "",
    // v1.8.90 hunt measurement: how often a native provider was
    // actually queried and what the hunt yielded. Counters only —
    // they never feed ranking, tiers or the verified flag, which
    // wait for a per-source measurement decision on real data.
    hunts: 0, huntResponded: 0, huntMatched: 0, huntLinks: 0,
    huntStreams: 0, lastHuntAt: 0 });
  function decayServerStats(st, now = Date.now()) {
    const out = { ...emptyServerStats(), ...(st || {}) };
    const from = out.decayedAt || out.last || now;
    const age = Math.max(0, now - from);
    if (age > 0) {
      const f = Math.pow(0.5, age / SERVER_HALF_LIFE_MS);
      for (const k of ["ok", "fail", "extractOk", "extractFail",
          "stalls", "stableSec", "msTotal", "msSamples",
          "ttffTotal", "ttffSamples", "hunts", "huntResponded",
          "huntMatched", "huntLinks", "huntStreams"])
        out[k] = (out[k] || 0) * f;
      out.decayedAt = now;
    }
    return out;
  }
  function pruneServerMemory(mem, now = Date.now()) {
    const cap = (map, limit) => {
      const stamp = (st) => Math.max(st?.last || 0, st?.lastHuntAt || 0);
      const keys = Object.keys(map)
        .filter((k) => now - stamp(map[k]) < 180 * 864e5)
        .sort((a, b) => stamp(map[b]) - stamp(map[a]));
      const out = {};
      for (const k of keys.slice(0, limit)) out[k] = map[k];
      return out;
    };
    return { v: SERVER_MEMORY_VERSION,
      servers: cap(mem?.servers || {}, 250),
      scopes: cap(mem?.scopes || {}, 800),
      updatedAt: mem?.updatedAt || now };
  }
  // Accepts v2, the legacy flat stats map, or garbage. Legacy
  // history is preserved as server buckets (merged canonically);
  // scoped history simply starts empty and learns from here.
  function migrateServerMemory(raw, now = Date.now()) {
    if (raw && raw.v === SERVER_MEMORY_VERSION
        && raw.servers && typeof raw.servers === "object")
      return pruneServerMemory({ ...raw, scopes: raw.scopes || {} }, now);
    const servers = {};
    for (const [k, st] of Object.entries(mergeServerStats(raw || {})))
      servers[k] = { ...emptyServerStats(), ...st,
        decayedAt: st.last || now };
    return pruneServerMemory({ v: SERVER_MEMORY_VERSION, servers,
      scopes: {}, updatedAt: now }, now);
  }
  const streamProtocol = (c) => c?.hls || /\.m3u8(\?|$)/i.test(c?.rawUrl || c?.url || "")
    ? "hls" : /\.mpd(\?|$)/i.test(c?.rawUrl || c?.url || "") ? "dash"
    : /\.mp4(\?|$)/i.test(c?.rawUrl || c?.url || "") ? "mp4" : "http";
  // Scoped buckets for one candidate in one viewing context,
  // strongest evidence first. Weights are priors; actual influence
  // also scales with how much evidence the bucket holds.
  function serverScopeKeys(candidate, ctx = {}) {
    const base = canonicalServerKey(candidate);
    const out = [];
    if (ctx.contentId && ctx.episodeKey)
      out.push({ kind: "episode", weight: 1,
        key: `e|${base}|${ctx.contentId}|${ctx.episodeKey}` });
    if (ctx.contentId)
      out.push({ kind: "content", weight: 0.8,
        key: `c|${base}|${ctx.contentId}` });
    if (ctx.type)
      out.push({ kind: "type", weight: 0.5,
        key: `t|${base}|${ctx.type}` });
    out.push({ kind: "protocol", weight: 0.35,
      key: `p|${base}|${ctx.protocol || streamProtocol(candidate)}` });
    const q = Number(ctx.quality) || Number(candidate?.verifiedQuality)
      || Number(candidate?.qualityNum) || 0;
    if (q) out.push({ kind: "quality", weight: 0.25,
      key: `q|${base}|${q >= 1080 ? "1080+" : q >= 720 ? "720" : "sd"}` });
    return out;
  }
  // Network/user-caused failures must not punish servers: offline,
  // a global DNS/connection outage, a local decode/codec problem,
  // or the user cancelling/switching away.
  function classifyPlaybackFailure(opts = {}) {
    if (opts.userCancel) return { punish: false, reason: "user-cancel" };
    if (opts.online === false) return { punish: false, reason: "offline" };
    if (opts.globalFailure) return { punish: false, reason: "network-outage" };
    if (opts.errorCode === 4 || opts.codec)
      return { punish: false, reason: "local-codec" };
    return { punish: true, reason: "server" };
  }
  function applyServerEvent(st, event, ms, now, quality) {
    const s = decayServerStats(st, now);
    const outcome = (good) => {
      s.recent = ((s.recent || "") + (good ? "1" : "0")).slice(-12);
    };
    if (event === "play-ok") { s.ok++; s.streak = 0; s.lastOk = now;
      s.lastValidated = now; outcome(true);
      if (ms != null && ms >= 0 && ms < 180000) {
        s.ttffTotal += ms; s.ttffSamples++; } }
    else if (event === "play-fail") { s.fail++; s.streak++;
      s.lastFail = now; outcome(false); }
    else if (event === "extract-ok") { s.extractOk++;
      s.lastValidated = now; outcome(true); }
    else if (event === "extract-fail") { s.extractFail++; s.streak++;
      s.lastFail = now; outcome(false); }
    else if (event === "stall" || event === "rebuffer") s.stalls++;
    else if (event === "stable") s.stableSec += Math.max(0, ms || 0);
    else if (event === "validated") s.lastValidated = now;
    if ((event === "extract-ok" || event === "extract-fail")
        && ms != null && ms >= 0 && ms < 120000) {
      s.msTotal += ms; s.msSamples++; }
    if (quality) s.quality = Math.max(s.quality || 0, quality);
    s.last = now;
    return s;
  }
  // Record one event into server + scoped buckets. Returns
  // {memory, recorded, reason}; memory is a new object (the input
  // is not mutated) so callers can persist or discard safely.
  function recordServerMemory(mem, candidate, event, opts = {}) {
    const now = opts.now ?? Date.now();
    const base = migrateServerMemory(mem, now);
    if (!candidate) return { memory: base, recorded: false, reason: "no-candidate" };
    const verdict = classifyPlaybackFailure(opts);
    const failure = /fail|stall|rebuffer/.test(event);
    if (failure && !verdict.punish)
      return { memory: base, recorded: false, reason: verdict.reason };
    const quality = Number(opts.quality)
      || Number(candidate.verifiedQuality) || Number(candidate.qualityNum) || 0;
    const memory = { ...base, servers: { ...base.servers },
      scopes: { ...base.scopes }, updatedAt: now };
    const key = canonicalServerKey(candidate);
    memory.servers[key] = applyServerEvent(
      memory.servers[key], event, opts.ms, now, quality);
    for (const scope of serverScopeKeys(candidate, opts.context || {}))
      memory.scopes[scope.key] = applyServerEvent(
        memory.scopes[scope.key], event, opts.ms, now, quality);
    return { memory: pruneServerMemory(memory, now),
      recorded: true, reason: "ok" };
  }
  // One native-provider hunt outcome (v1.8.90 measurement). Pure:
  // decays the bucket, then counts the hunt. It deliberately does
  // NOT touch ok/fail/recent/streak/last — playback reputation and
  // ranking must read exactly as before until the counters have
  // earned a decision. huntStreams is a lower bound: embed links
  // extract asynchronously and may land after the provider settles.
  function applyHuntOutcome(st, outcome = {}, now = Date.now()) {
    const s = decayServerStats(st, now);
    s.hunts = (s.hunts || 0) + 1;
    if (outcome.responded) s.huntResponded = (s.huntResponded || 0) + 1;
    if (outcome.matched) s.huntMatched = (s.huntMatched || 0) + 1;
    if (outcome.anyLinks) s.huntLinks = (s.huntLinks || 0) + 1;
    if (outcome.found) s.huntStreams = (s.huntStreams || 0) + 1;
    s.lastHuntAt = now;
    // Stamp the decay clock: a hunt-only bucket has last=0, and
    // without this its counters would never decay.
    s.decayedAt = now;
    return s;
  }
  // Record one hunt into the provider's label-only server bucket
  // (canonicalServerLabel(name) + "|", no host known yet). Guards:
  // a provider that was never queried, an abandoned run, or an
  // offline no-response says nothing about the source, so none of
  // them count. Servers only — no scoped buckets.
  function recordHuntMemory(mem, name, outcome = {}, opts = {}) {
    const now = opts.now ?? Date.now();
    const base = migrateServerMemory(mem, now);
    if (!name || !outcome.queried)
      return { memory: base, recorded: false, reason: "not-queried" };
    if (outcome.abandoned)
      return { memory: base, recorded: false, reason: "abandoned" };
    if (opts.online === false && !outcome.responded)
      return { memory: base, recorded: false, reason: "offline" };
    const memory = { ...base, servers: { ...base.servers },
      scopes: { ...base.scopes }, updatedAt: now };
    const key = canonicalServerLabel(name) + "|";
    memory.servers[key] = applyHuntOutcome(memory.servers[key],
      outcome, now);
    return { memory: pruneServerMemory(memory, now),
      recorded: true, reason: "ok" };
  }
  function reliabilityTier(score, samples, streak, lastFail, now) {
    if (samples < 1) return "unverified";
    if (streak >= 3 && now - (lastFail || 0) < 30 * 60000)
      return "temporarily-unavailable";
    if (score >= 90 && samples >= 3) return "reliable";
    if (score >= 35) return "promising";
    if (score <= -60) return "degraded";
    return "unverified";
  }
  function statsReliability(st, now) {
    if (!st) return null;
    const s = decayServerStats(st, now);
    const samples = s.ok + s.fail + s.extractOk + s.extractFail;
    if (samples < 0.05 && !s.stableSec) return null;
    let score = serverHealthScore(s, now);
    if (s.ttffSamples > 0) {
      const avgTtff = s.ttffTotal / s.ttffSamples;
      score += Math.round(Math.max(-50, Math.min(50,
        (6000 - avgTtff) / 120)));
    }
    // Recent outcomes outweigh ancient ones beyond the decay.
    const recent = String(s.recent || "");
    if (recent.length >= 3) {
      const rate = [...recent].filter((x) => x === "1").length
        / recent.length;
      score += Math.round((rate - 0.5) * 60);
    }
    return { score, samples,
      successRate: (s.ok + s.extractOk)
        / Math.max(1, s.ok + s.fail + s.extractOk + s.extractFail),
      streak: s.streak || 0, lastFail: s.lastFail || 0,
      lastOk: s.lastOk || 0 };
  }
  // Blended reliability for a candidate in context: exact-episode
  // evidence dominates, provider-wide history is the fallback.
  // Bounded to the ranker's existing ±180 reputation dimension.
  function serverReliability(mem, candidate, ctx = {}, now = Date.now()) {
    const memory = migrateServerMemory(mem, now);
    const parts = [];
    const server = statsReliability(
      memory.servers[canonicalServerKey(candidate)], now);
    if (server) parts.push({ kind: "server", weight: 0.55, ...server });
    for (const scope of serverScopeKeys(candidate, ctx)) {
      const hit = statsReliability(memory.scopes[scope.key], now);
      if (hit) parts.push({ kind: scope.kind, weight: scope.weight, ...hit });
    }
    if (!parts.length)
      return { score: 0, tier: "unverified", confidence: 0,
        samples: 0, successRate: null, reasons: ["no-history"] };
    let wSum = 0, score = 0;
    for (const p of parts) {
      const w = p.weight * Math.min(1, p.samples / 4);
      wSum += w; score += p.score * w;
    }
    // Coverage: scopes with no evidence (this title/episode/type
    // never tried on this server) pull the score toward neutral —
    // success on one title must not imply success on every title.
    const wPossible = 0.55 + serverScopeKeys(candidate, ctx)
      .reduce((n, x) => n + x.weight, 0);
    const coverage = Math.min(1, wSum / Math.max(0.01, wPossible));
    score = Math.max(-180, Math.min(180, Math.round(
      (score / Math.max(0.01, wSum)) * (0.35 + 0.65 * coverage))));
    const lead = parts.reduce((a, b) =>
      (b.weight * Math.min(1, b.samples / 4))
        > (a.weight * Math.min(1, a.samples / 4)) ? b : a);
    return { score,
      tier: reliabilityTier(score, lead.samples, lead.streak, lead.lastFail, now),
      confidence: Math.min(1, lead.samples / 8) * coverage,
      samples: lead.samples,
      successRate: lead.successRate,
      reasons: parts.map((p) => `${p.kind}:${Math.round(p.score)}`) };
  }
  // Provider-level reliability before any host is known (discovery
  // ordering): the best-evidenced bucket for that label, context
  // scopes included via a label-only candidate probe.
  function providerReliability(mem, name, ctx = {}, now = Date.now()) {
    const memory = migrateServerMemory(mem, now);
    const prefix = canonicalServerLabel(name) + "|";
    let best = null;
    for (const key of Object.keys(memory.servers)) {
      if (!key.startsWith(prefix)) continue;
      const host = key.slice(prefix.length);
      const rel = serverReliability(memory,
        { source: name, url: host ? "https://" + host : "" }, ctx, now);
      if (!best || rel.confidence > best.confidence
          || (rel.confidence === best.confidence && rel.score > best.score))
        best = rel;
    }
    return best || { score: 0, tier: "unverified", confidence: 0,
      samples: 0, successRate: null, reasons: ["no-history"] };
  }
  // Progressive discovery plan: order providers by context
  // reliability, name up to six promising ones for the fast lane,
  // and report tier counts for diagnostics. Providers are never
  // dropped — degraded ones simply release later.
  function planServerTiers(mem, providers, ctx = {}, now = Date.now()) {
    const annotated = (providers || []).map((p, i) => {
      const rel = providerReliability(mem, p?.name || p?.label || "", ctx, now);
      return { provider: p, index: i, score: rel.score,
        tier: rel.tier, confidence: rel.confidence };
    });
    const ordered = [...annotated].sort((a, b) =>
      b.score - a.score || a.index - b.index);
    const promising = ordered
      .filter((x) => x.tier === "reliable" || x.tier === "promising")
      .slice(0, 6);
    const tiers = {};
    for (const x of annotated) tiers[x.tier] = (tiers[x.tier] || 0) + 1;
    return { ordered: ordered.map((x) => x.provider),
      promising: promising.map((x) => x.provider),
      annotated, diagnostics: { providers: annotated.length,
        promising: promising.length, tiers } };
  }
  function serverMemoryDiagnostics(mem, ctx = {}, now = Date.now()) {
    const memory = migrateServerMemory(mem, now);
    let ok = 0, fail = 0; const tiers = {}; const hunts = {};
    for (const [key, st] of Object.entries(memory.servers)) {
      const s = decayServerStats(st, now);
      ok += s.ok + s.extractOk; fail += s.fail + s.extractFail;
      const [label, host] = key.split("|");
      const rel = serverReliability(memory,
        { source: label, url: host ? "https://" + host : "" }, ctx, now);
      tiers[rel.tier] = (tiers[rel.tier] || 0) + 1;
      // Hunt measurement per label (decayed counts, rounded for
      // reading): the denominator verified/ranking decisions lacked.
      if ((s.hunts || 0) > 0) {
        const h = hunts[label] || (hunts[label] = { hunts: 0,
          responded: 0, matched: 0, links: 0, streams: 0, lastHuntAt: 0 });
        h.hunts += s.hunts; h.responded += s.huntResponded || 0;
        h.matched += s.huntMatched || 0; h.links += s.huntLinks || 0;
        h.streams += s.huntStreams || 0;
        h.lastHuntAt = Math.max(h.lastHuntAt, s.lastHuntAt || 0);
      }
    }
    for (const h of Object.values(hunts))
      for (const k of ["hunts", "responded", "matched", "links", "streams"])
        h[k] = Math.round(h[k] * 100) / 100;
    return { servers: Object.keys(memory.servers).length,
      scopes: Object.keys(memory.scopes).length, tiers, hunts,
      historicalSuccessRate: ok + fail > 0 ? ok / (ok + fail) : null };
  }

  // ---------- Arabic title search (v1.5.4) ----------
  // Mostafa searched «الحرب العالميه التالته» and got only a Katt
  // Williams stand-up: substring matching missed the Egyptian film
  // (التالته ≠ الثالثة), it was absent from the Egyptian list, and
  // the remote catalogue was asked in Arabic, which it does not
  // index. Matching is now token-based with dialect folding, and
  // an Arabic query is also translated word-by-word into the
  // English title words the catalogue actually indexes.
  const AR_ORDINALS = { "الاول": "1", "الاولي": "1", "اول": "1",
    "الثاني": "2", "التاني": "2", "الثانيه": "2", "التانيه": "2",
    "الثالث": "3", "الثالثه": "3", "التالت": "3", "التالته": "3",
    "الرابع": "4", "الرابعه": "4", "الخامس": "5", "الخامسه": "5",
    "السادس": "6", "السادسه": "6", "السابع": "7", "السابعه": "7",
    "الثامن": "8", "الثامنه": "8", "التاسع": "9", "التاسعه": "9",
    "العاشر": "10", "العاشره": "10" };
  const AR_WORDS = { "حرب": "war", "عالميه": "world", "عالمي": "world",
    "فيل": "elephant", "ازرق": "blue", "اسود": "black", "ابيض": "white",
    "احمر": "red", "حب": "love", "قلب": "heart", "ليل": "night",
    "نهار": "day", "شمس": "sun", "قمر": "moon", "نجوم": "stars",
    "مدينه": "city", "قاهره": "cairo", "مصر": "egypt", "ملك": "king",
    "ملكه": "queen", "امير": "prince", "رجل": "man", "ست": "woman",
    "بنت": "girl", "ولد": "boy", "ابن": "son", "اخ": "brother",
    "اخت": "sister", "اب": "father", "ام": "mother", "عائله": "family",
    "بيت": "house", "باب": "door", "طريق": "road", "سفر": "journey",
    "موت": "death", "حياه": "life", "زمن": "time", "وقت": "time",
    "سر": "secret", "حلم": "dream", "خوف": "fear", "دم": "blood",
    "نار": "fire", "ماء": "water", "ارض": "earth", "سماء": "sky",
    "بحر": "sea", "نهر": "river", "جبل": "mountain", "صحراء": "desert",
    "جزيره": "island", "قصر": "palace", "سجن": "prison", "مدرسه": "school",
    "جامعه": "university", "مستشفي": "hospital", "شرطي": "police",
    "حرامي": "thief", "قاتل": "killer", "جريمه": "crime",
    "مغامره": "adventure", "اسطوره": "legend", "بطل": "hero",
    "ابطال": "heroes", "وحش": "monster", "شبح": "ghost",
    "ساحر": "wizard", "اميره": "princess", "زواج": "marriage",
    "طلاق": "divorce", "صديق": "friend", "عدو": "enemy",
    "انتصار": "victory", "هزيمه": "defeat", "ثوره": "revolution",
    "حريه": "freedom", "عداله": "justice", "سلام": "peace",
    "كبير": "big", "صغير": "small", "جديد": "new", "قديم": "old",
    "اخير": "last", "وحيد": "lonely", "مجنون": "crazy",
    "جميل": "beautiful", "قوي": "strong", "ضعيف": "weak",
    "سريع": "fast", "بطيء": "slow", "غريب": "stranger",
    "مفقود": "lost", "منسي": "forgotten", "مظلم": "dark",
    "موسم": "season", "حلقه": "episode", "جزء": "part",
    "عوده": "return", "بدايه": "beginning", "نهايه": "end",
    "قصه": "story", "حكايه": "tale", "اغنيه": "song",
    "رقص": "dance", "كوره": "football", "لعبه": "game",
    "عسل": "honey", "سكر": "sugar", "قهوه": "coffee", "شاي": "tea",
    "كباب": "kebab", "ارهاب": "terrorism", "سهر": "sleepless",
    "ليالي": "nights", "صعيدي": "upper egyptian", "عماره": "building",
    "ممر": "passage", "بدله": "suit", "ناظر": "headmaster",
    "حديده": "station", "كيره": "kira", "جن": "gin" };
  const AR_ORDINAL_EN = { "1": ["first", "1", "i"], "2": ["second", "2", "ii"],
    "3": ["third", "3", "iii"], "4": ["fourth", "4", "iv"],
    "5": ["fifth", "5", "v"], "6": ["sixth", "6", "vi"],
    "7": ["seventh", "7", "vii"], "8": ["eighth", "8", "viii"],
    "9": ["ninth", "9", "ix"], "10": ["tenth", "10", "x"] };
  function arabicTokens(s) {
    return String(s || "").toLowerCase()
      .replace(/[\u064B-\u0652\u0640]/g, "")
      .replace(/[إأآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي")
      .replace(/ؤ/g, "و").replace(/ئ/g, "ي")
      .replace(/[^a-z0-9\u0600-\u06FF]+/g, " ").trim().split(/\s+/)
      .filter(Boolean)
      .map((w) => AR_ORDINALS[w] || w.replace(/^ال/, ""));
  }
  const edit1 = (a, b) => {
    if (Math.abs(a.length - b.length) > 1) return false;
    let i = 0, j = 0, edits = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) { i++; j++; continue; }
      if (++edits > 1) return false;
      if (a.length > b.length) i++;
      else if (b.length > a.length) j++;
      else { i++; j++; }
    }
    return edits + (a.length - i) + (b.length - j) <= 1;
  };
  // Every query token must match a title token (exact, prefix, or
  // one-edit for longer words): «التالته» finds «الثالثة» via the
  // ordinal fold, and word order/ال no longer decide the result.
  function arabicTitleMatches(query, title) {
    const q = arabicTokens(query), t = arabicTokens(title);
    if (!q.length || !t.length) return false;
    return q.every((w) => t.some((x) => x === w
      || (w.length >= 3 && x.startsWith(w))
      || (w.length >= 4 && edit1(w, x))));
  }
  // English variants for the remote catalogue: translated words in
  // catalogue order («الحرب العالمية الثالثة» -> "world war iii" /
  // "world war 3" / "world war third"). Untranslated words are
  // dropped; a query with no known word yields no variant rather
  // than asking the catalogue in Arabic and ranking the junk.
  function arabicQueryVariants(query) {
    const toks = arabicTokens(query);
    if (!toks.some((w) => /[\u0600-\u06FF]/.test(w))) return [];
    const parts = toks.map((w) => AR_ORDINAL_EN[w]
      ? { ord: AR_ORDINAL_EN[w] }
      : AR_WORDS[w] ? { word: AR_WORDS[w] } : null).filter(Boolean);
    if (!parts.length) return [];
    // A partial translation must not search by the one generic word
    // it knows: «عسل اسود» with عسل untranslated searched "black"
    // and returned 31 Black-* titles, none Egyptian. One translated
    // word out of a multi-word title is not a query.
    if (toks.length > 1 && parts.length < 2) return [];
    // Arabic adjective order (حرب عالمية) is English noun order
    // reversed (world war): emit both orders, catalogue order first.
    const build = (list, ordIdx) => list.map((p) =>
      p.ord ? p.ord[ordIdx] : p.word).join(" ");
    const out = [];
    // Reverse the descriptive words but keep an ordinal last:
    // حرب عالمية ثالثة -> "world war iii", never "iii world war".
    const ords = parts.filter((p) => p.ord);
    const words = parts.filter((p) => p.word);
    for (const list of [[...words].reverse().concat(ords), parts])
      for (let k = 2; k >= 0; k--) {
        const v = build(list, k);
        if (v && !out.includes(v)) out.push(v);
      }
    return out.slice(0, 4);
  }
  // AniList format codes are not display text: TV_SHORT read as a
  // raw enum on every derived-work card in his screenshot.
  const FORMAT_LABELS = { TV: "TV", TV_SHORT: "TV Short", MOVIE: "Movie",
    SPECIAL: "Special", OVA: "OVA", ONA: "ONA", MUSIC: "Music",
    CM: "CM", PV: "PV" };
  const formatLabel = (f) => FORMAT_LABELS[String(f || "").toUpperCase()]
    || (f ? String(f).replace(/_/g, " ") : null);
  // Fullscreen belongs to the EPISODE (the #player element), never
  // the whole app window: window fullscreen in watch mode made the
  // entire app fullscreen with the episode still in its slot.
  const playerFullscreenPlan = (mode, fsOnPlay) =>
    mode === "fullscreen" || (mode === "cinematic" && fsOnPlay !== false)
      ? "element" : "none";

  // Native EOF verdict. mpv reports end-of-file for a truncated
  // stream exactly as it does for a finished film, so EOF alone is
  // not completion: with a known duration, ending before 90% of it
  // is an early death and must fail over, never mark watched or
  // advance to the next episode. An EOF before anything played is
  // a death too, whatever the duration says. Unknown duration
  // (live, or metadata never arrived) keeps the old reading.
  const nativeEofVerdict = ({ pos, dur, hasPlayed } = {}) => {
    const p = Number(pos) || 0, d = Number(dur) || 0;
    if (!hasPlayed) return "early";
    if (d > 0 && p < d * 0.9) return "early";
    return "complete";
  };

  // Which native track row carries the check. mpv's aid/sid is the
  // authority once known ("no" = none selected, a number = that
  // track); the track-list `selected` flag is a snapshot from when
  // the list was rebuilt and goes stale after a switch, so OR-ing
  // the two marked two rows at once. The flag is only the fallback
  // while aid/sid has not been reported yet.
  const nativeTrackSelected = (track, selectedId) => {
    const sid = selectedId == null ? "" : String(selectedId);
    if (sid === "no") return false;
    if (/^\d+$/.test(sid)) return String(track?.id) === sid;
    return !!track?.selected;
  };

  // The picture rectangle while a player panel is open. Hiding the
  // whole native picture for a 320px side panel threw away the
  // film to show a menu; instead the picture keeps the larger side
  // of the panel (panels anchor to the inline end, so that is
  // normally the start side) and the panel sits beside it. Returns
  // null when what would remain is too small to be a picture
  // (watch-mode slot, panel nearly full width) — the caller hides
  // the picture then, as before. Rects are plain {x,y,w,h} in one
  // coordinate space; panels that do not overlap change nothing.
  const panelShrunkRect = (rect, panels) => {
    if (!rect || !(rect.w > 0) || !(rect.h > 0)) return null;
    let { x, y, w, h } = rect;
    for (const panel of panels || []) {
      if (!panel || !(panel.w > 0) || !(panel.h > 0)) continue;
      const overlaps = panel.x < x + w && panel.x + panel.w > x
        && panel.y < y + h && panel.y + panel.h > y;
      if (!overlaps) continue;
      const leftW = panel.x - x;
      const rightW = (x + w) - (panel.x + panel.w);
      if (Math.max(leftW, rightW) < Math.max(240, rect.w * 0.35))
        return null;
      if (leftW >= rightW) w = leftW;
      else { x = panel.x + panel.w; w = rightW; }
    }
    return { x, y, w, h };
  };

  // v1.5.9 runtime diagnostics: the log must say WHY a source was
  // abandoned (the two "Switching to another server" toasts in his
  // log carried no reason at all), without ever leaking a signed
  // URL. Category is derived from structured signals first, then
  // from the error text; unknown stays unknown, never invented.
  // v1.7.2: his log — attempt #2 died unsupported-format on a
  // direct MyCima stream. Containers WebView2/Chromium cannot
  // decode must rank below HLS/MP4 so a playable server wins
  // first; they stay in the chain as last resort (some MKVs
  // with H.264/AAC do play). Extension only — no invented data.
  function formatPenalty(url) {
    const path = String(url || "").split(/[?#]/)[0].toLowerCase();
    let penalty = 0;
    if (/\.(mkv|avi|flv|wmv|rmvb?|divx|vob|mpg|mpeg)$/.test(path)) penalty = 260;
    else if (/\.(mov|webm|ogv|m4v|ts)$/.test(path)) penalty = 40;
    // Codec hints in the file name: an .mp4 carrying HEVC/10-bit
    // dies unsupported-format in WebView2 exactly like his Filmo
    // log, container sniffing cannot save it. Rank it below plain
    // H.264 servers; still tried when nothing else exists.
    if (/(^|[^a-z0-9])(x265|h265|hevc|10bit|10-bit)([^a-z0-9]|$)/.test(path))
      penalty = Math.max(penalty, 180);
    return penalty;
  }
  // v1.8.4 failure taxonomy: a URL extension or provider label is
  // never proof of a playable stream. Classify what actually came
  // back (status, Content-Type, first bytes) so an HTML error page
  // served for a .mp4 URL is html-response, not the misleading
  // unsupported-format his TopCinema/Aniworld/Anikage logs showed.
  // Bounded map: at most `limit` workers, results in input order,
  // a failing item yields its slot as {error} instead of rejecting
  // the batch. Discovery uses it so opening Sources cannot launch
  // every provider/add-on request at once on a Core 2 Duo line.
  async function mapBounded(items, limit, fn) {
    const list = [...(items || [])];
    const out = new Array(list.length);
    let next = 0;
    const workers = Array.from(
      { length: Math.max(1, Math.min(limit || 4, list.length || 1)) },
      async () => {
        while (next < list.length) {
          const i = next++;
          try { out[i] = await fn(list[i], i); }
          catch (error) { out[i] = { error }; }
        }
      });
    await Promise.all(workers);
    return out;
  }
  // Evidence-based HLS validation: an empty body or a bare
  // #EXTM3U header is not a playable playlist however correct its
  // MIME type looks. Master needs a variant, media needs a
  // segment; anything else is unsupported-manifest.
  function validateHlsPlaylist(body) {
    const text = String(body ?? "").replace(/^\uFEFF/, "");
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (!lines.length || lines[0] !== "#EXTM3U")
      return { valid: false, kind: null, category: "unsupported-manifest" };
    const variants = lines.filter((l) => l.startsWith("#EXT-X-STREAM-INF")).length;
    const segments = lines.filter((l) => l.startsWith("#EXTINF")).length;
    if (variants) return { valid: true, kind: "master", variants, segments, category: "ok" };
    if (segments) return { valid: true, kind: "media", variants, segments, category: "ok" };
    return { valid: false, kind: null, variants, segments,
      category: "unsupported-manifest" };
  }
  // Evidence-based DASH validation: a real MPD root with at
  // least one AdaptationSet/Representation. Empty, HTML or
  // truncated manifests are malformed, never "playable" -- and a
  // valid MPD is still unsupported-manifest for this player (no
  // DASH engine), reported honestly instead of failing obscurely.
  function validateDashManifest(body) {
    const text = String(body ?? "").replace(/^\uFEFF/, "").trim();
    if (!text) return { valid: false, category: "unsupported-manifest" };
    if (!/<MPD[\s>]/i.test(text.slice(0, 4096)))
      return { valid: false, category: "unsupported-manifest" };
    if (!/<AdaptationSet[\s>]/i.test(text)
        || !/<Representation[\s>]/i.test(text))
      return { valid: false, category: "unsupported-manifest" };
    return { valid: true, category: "unsupported-manifest",
      adaptations: (text.match(/<AdaptationSet[\s>]/gi) || []).length };
  }
  function classifyStreamResponse(input = {}) {
    const status = Number(input.status ?? input.httpStatus) || 0;
    const ct = String(input.contentType || "").toLowerCase();
    let head = input.head ?? input.bodyHead ?? "";
    if (Array.isArray(head) || head instanceof Uint8Array)
      head = String.fromCharCode(...[...head].slice(0, 512));
    head = String(head).replace(/^\uFEFF/, "");
    const trimmed = head.replace(/^\s+/, "");
    const path = String(input.url || "").split(/[?#]/)[0].toLowerCase();
    const ext = (path.match(/\.([a-z0-9]{2,5})$/) || [])[1] || "";
    const magicMp4 = head.length >= 8 && head.slice(4, 8) === "ftyp";
    const magicEbml = head.charCodeAt(0) === 0x1a && head.charCodeAt(1) === 0x45;
    const magicOgg = head.startsWith("OggS");
    // v1.8.95: header-only diagnostic (no body read) classified
    // text/html as invalid-response; ct alone is html unless media
    // magic proves otherwise (matches the Rust probe).
    const isHtml = /^<!doctype html|^<html[\s>]/i.test(trimmed)
      || (ct.includes("text/html") && !magicMp4 && !magicEbml
        && !magicOgg && (trimmed.startsWith("<") || !trimmed));
    const isJson = ct.includes("json")
      || (/^[\[{]/.test(trimmed) && !magicMp4 && !magicEbml);
    const isHls = trimmed.startsWith("#EXTM3U")
      || ct.includes("mpegurl");
    const isDash = ct.includes("dash+xml") || ext === "mpd"
      || /^<\?xml[^>]*>\s*<MPD[\s>]/i.test(trimmed);
    let kind = "unknown", category = "invalid-response", playable = false;
    let manifestValid = null;
    if (status === 401) category = "missing-session";
    else if (status === 410) category = "expired-url";
    else if (status === 403 && /expired|signature|token/.test(
        String(input.message || "").toLowerCase())) category = "expired-url";
    else if (status === 403) category = "missing-session";
    else if (status >= 400) category = "http-error";
    else if (isHtml) { kind = "html"; category = "html-response"; }
    else if (isDash) { kind = "dash"; category = "unsupported-manifest";
      manifestValid = validateDashManifest(head).valid; }
    else if (isHls) {
      kind = "hls";
      // A playlist URL whose body is not a playlist is invalid,
      // never silently reinterpreted as a valid manifest. An
      // empty body with a correct-looking mpegurl MIME type was
      // classified playable before v1.8.9 — it is not.
      if (!trimmed) category = "unsupported-manifest";
      else if (!trimmed.startsWith("#EXTM3U"))
        category = isJson ? "invalid-response" : "unsupported-manifest";
      else if (input.bodyComplete
          && !validateHlsPlaylist(head).valid)
        category = "unsupported-manifest";
      else if (trimmed === "#EXTM3U")
        category = "unsupported-manifest";
      else { category = "ok"; playable = true; }
    }
    else if (isJson) { kind = "json"; category = "invalid-response"; }
    else if (magicMp4 || magicEbml || magicOgg
        || ct.startsWith("video/") || ct.startsWith("audio/")) {
      kind = "media";
      if (/(x265|h265|hevc|10bit|10-bit)/.test(path))
        category = "unsupported-codec";
      else if (["mkv","avi","flv","wmv","rm","rmvb","divx","vob"]
          .includes(ext) && !magicMp4)
        category = "unsupported-container";
      else { category = "ok"; playable = true; }
    }
    else if (/(^|[^a-z0-9])(x265|h265|hevc|10bit|10-bit)([^a-z0-9]|$)/
        .test(path)) { kind = "media"; category = "unsupported-codec"; }
    else if (["mkv","avi","flv","wmv","rm","rmvb","divx","vob"]
        .includes(ext)) { kind = "media"; category = "unsupported-container"; }
    return { kind, category, playable, manifestValid,
      status: status || null,
      mime: ct.split(";")[0].trim() || null, ext: ext || null };
  }
  // Non-transient categories: retrying the same provider+host+
  // container in this session cannot succeed without a meaningful
  // change (different host/container), so failover skips them.
  // Sources UI state from real evidence only: playing > failed >
  // expired > recommended (rank 0, not yet proven) > ready
  // (validated/discovered). An untested source is never "working".
  function candidateState(c, ctx = {}) {
    if (ctx.playing) return "playing";
    if (ctx.failed || c?.failureCategory) return "failed";
    const exp = Number(c?.expiresAt) || null;
    if (exp && exp <= (ctx.now || Date.now())) return "expired";
    if (ctx.recommended) return "recommended";
    return c?.validationState === "validated" ? "ready" : "discovered";
  }
  const NON_TRANSIENT_FAILURES = new Set(["html-response",
    "invalid-response", "unsupported-container", "unsupported-codec",
    "unsupported-manifest", "unsupported-format", "wrong-work",
    // v1.8.59: a trailer/preview/promo is the wrong work, not a bad
    // server: retrying it can only play the wrong video again.
    "trailer"]);
  const isNonTransientFailure = (c) => NON_TRANSIENT_FAILURES.has(c);
  function failureReasonCategory(input = {}) {
    // A category the app already decided beats anything derived here: a
    // probe verdict or an earlier attempt that named this candidate
    // invalid-response or http-error is evidence, where the video element's
    // code 4 is a shrug. Without this the log reported unsupported-format for
    // a candidate the same run had already rejected as invalid-response.
    if (input.knownCategory) return String(input.knownCategory);
    const code = Number(input.errorCode) || 0;
    const status = Number(input.httpStatus) || 0;
    const text = String(input.message || input.type || input.details || "")
      .toLowerCase();
    // The proxy's own classification header (v1.8.24 probe) is
    // direct evidence: html-response / range-unsupported etc.
    // beat the generic unsupported-format the video element gives.
    if (input.failureHeader) return String(input.failureHeader);
    // Real response evidence beats the generic player error code:
    // code 4 on an HTML page is html-response, on an .mkv is
    // unsupported-container, on HEVC-in-mp4 unsupported-codec.
    if (input.contentType || input.head || input.bodyHead
        || input.url || input.status) {
      const cls = classifyStreamResponse(input);
      if (!cls.playable && cls.category !== "invalid-response")
        return cls.category;
      if (!cls.playable && (input.contentType || input.head
          || input.bodyHead)) return cls.category;
    }
    if (/wrong-work|wrong work/.test(text)) return "wrong-work";
    if (input.userCancel) return "user-cancel";
    if (input.online === false) return "offline";
    if (status === 401 || status === 403 || status === 410
        || /expired|signature|token.*invalid/.test(text)) return "expired-url";
    if (status >= 400) return "http-" + status;
    if (code === 4 || /codec|unsupported|src_not_supported|format/.test(text))
      return "unsupported-format";
    if (code === 3 || /decode|mediaerror|buffer.*(append|parsing)/.test(text))
      return "decode";
    if (/manifest|level.*load|playlist/.test(text)) return "manifest";
    if (input.stall || /stall|timeout|timed out|no progress/.test(text))
      return "stall-timeout";
    if (code === 2 || /network|dns|tls|ssl|connection|fetch|frag.*load/.test(text))
      return "network";
    return "unknown";
  }
  // Who owns a failed play (v1.8.148). Until now every failure was
  // reported to the viewer as "could not play", and a 502 from our own
  // proxy arrived as an unsupported format from the source. The origin
  // is the first thing a failure line must say: a proxy 5xx is ours, a
  // 4xx passed through is the CDN's, and only a decoder refusal is the
  // player's.
  function failureAttribution(input = {}) {
    const status = Number(input.httpStatus) || 0;
    const url = String(input.url || "");
    const proxied = /mivo-stream\.localhost/i.test(url);
    const header = String(input.failureHeader || "");
    const category = String(input.category || "");
    const message = String(input.message || "").toLowerCase();
    if (proxied && status >= 500)
      return { origin: "proxy", code: "proxy-" + status };
    if (proxied && !status
        && /timeout|timed out|refused|dns|tls|connection|reset|abort/.test(message))
      return { origin: "proxy", code: "proxy-transport" };
    if (header) return { origin: "cdn", code: header };
    if (proxied && status >= 400) return { origin: "cdn", code: "cdn-" + status };
    // A proxied URL that failed inside the player with a format or
    // decode error, and whose status we do not know yet, is not
    // evidence against the format: the proxy may have answered with an
    // error body that the element then shrugged at. His 22 Dec log has
    // exactly that - unsupported-format on mivo-stream.localhost, then
    // a 502 discovered 690ms later by the probe. Claim the proxy until
    // the status says otherwise, so the first line in the log stops
    // blaming the format layer.
    if (proxied && !status
        && (category === "unsupported-format" || category === "decode"
            || category === "unsupported-container"
            || category === "unsupported-codec"))
      return { origin: "proxy", code: "proxy-unverified" };
    if (category === "unsupported-format" || category === "decode"
        || category === "unsupported-container" || category === "unsupported-codec")
      return { origin: "player", code: category };
    return { origin: "player", code: category || "unknown" };
  }
  const diagField = (v, max = 48) => String(v ?? "")
    .replace(/[\s|]+/g, "-").replace(/[^\w.:@/-]/g, "").slice(0, max) || "-";
  // Which HLS stage actually died (v1.8.17): manifest vs level
  // playlist vs segment/key, from hls.js error details — a stall
  // after MANIFEST_PARSED is a segment problem, not a manifest one.
  function hlsFailureStage(details) {
    const d = String(details || "").toLowerCase();
    if (d.includes("manifest")) return "manifest";
    if (d.includes("level")) return "level";
    if (d.includes("frag") || d.includes("segment")
        || d.includes("key")) return "segment";
    if (d.includes("buffer")) return "buffer";
    return "playback";
  }
  function sourceAttemptLine(a = {}) {
    // Host only: strip scheme, path and every query parameter so a
    // signed stream URL can never land in crash.log.
    let host = diagField(a.host, 64);
    if (host === "-" && a.url) {
      try { host = diagField(new URL(a.url).hostname, 64); }
      catch { host = "-"; }
    }
    const num = (v) => Number.isFinite(Number(v)) ? Math.round(Number(v)) : "-";
    // One attempt number everywhere, never past the budget
    // (v1.8.26 item 3): the fail line used to print attempts+1.
    const maxA = Number(a.maxAttempts);
    const attempt = Number.isFinite(Number(a.attempt))
      && Number.isFinite(maxA) && maxA > 0
      ? Math.min(Math.max(0, Math.round(Number(a.attempt))), maxA)
      : a.attempt;
    return "source-attempt"
      + ` attempt=${num(attempt)}/${num(a.maxAttempts)}`
      + ` candidates=${num(a.candidates)} idx=${num(a.idx)}`
      + ` provider=${diagField(a.provider)} host=${host}`
      + ` type=${diagField(a.type, 16)} stage=${diagField(a.stage, 24)}`
      + ` result=${diagField(a.result, 16)}`
      + ` reason=${diagField(a.reason, 32)}`
      + ` ms=${num(a.ms)} position=${num(a.position)}`
      + (a.sessionId ? ` session=${diagField(a.sessionId, 24)}` : "")
      + (a.attemptId ? ` attemptId=${diagField(a.attemptId, 24)}` : "")
      + (a.extractor ? ` extractor=${diagField(a.extractor)}` : "")
      + (a.httpStatus ? ` status=${num(a.httpStatus)}` : "")
      + (a.mime ? ` mime=${diagField(a.mime, 40)}` : "")
      + (a.firstFrame != null
          ? ` firstFrame=${a.firstFrame ? 1 : 0}` : "")
      + (a.recovered != null
          ? ` recovered=${a.recovered ? 1 : 0}` : "")
      + (a.stale ? " stale=1 rejected=1" : "");
  }

  // ---------- unified playback engine support (v1.6.5) ----------
  // Full-stack error diagnostic for global error/rejection
  // handlers: the recurring "Assignment to constant variable"
  // reached the log with no stack, so the throwing line was
  // unfindable. Query strings are stripped from every URL in the
  // text — a signed stream URL must never land in crash.log.
  const stripUrlQueries = (s) => String(s || "")
    .replace(/(https?:\/\/[^\s"'()]+?)\?[^\s"'()]*/gi, "$1");

  // Owner-evidence log line: exact fields on every app_log/diag/hunt
  // line. URL is host+path only; query/token/signed params stripped.
  function safeLogUrl(value) {
    const raw = String(value || "").trim();
    if (!raw || raw === "-") return "-";
    try { const u = new URL(raw); return u.host + u.pathname; }
    catch { return raw.replace(/[?#].*$/, "").slice(0, 160) || "-"; }
  }
  function formatLogLine(input, fields = {}) {
    let text = String(input ?? "").replace(/\s+/g, " ").trim();
    text = text.replace(/https?:\/\/[^\s"')]+/gi, (u) => safeLogUrl(u));
    const event = (text.match(/^([A-Za-z0-9_.:-]+)/)?.[1] || "log");
    const pick = (name) => text.match(new RegExp(`(?:^| )${name}=([^ ]+)`))?.[1];
    const errText = fields.error?.message || fields.error || pick("err") || "";
    const status = fields.status ?? fields.httpStatus
      ?? String(errText).match(/\b(?:HTTP\s*|status(?:_code)?[= :"]+)([1-5][0-9]{2})\b/i)?.[1]
      ?? pick("status") ?? "-";
    const code = fields.code ?? fields.error?.code
      ?? String(errText).match(/\b(?:code|error)[= :"]+([A-Za-z0-9_.-]+)/i)?.[1]
      ?? (status !== "-" ? `http-${status}` : "-");
    const reason = fields.reason || pick("reason")
      || (pick("state") && pick("state") !== "found" ? pick("state") : null)
      || (pick("result") && /fail|error|no-/.test(pick("result")) ? pick("result") : null)
      || (errText ? String(errText).replace(/\s+/g, "-").slice(0, 80) : null)
      || (text ? "-" : "empty-message");
    const message = fields.message || text || "empty-event";
    const tok = (v) => String(v ?? "-").replace(/\s+/g, "-") || "-";
    const provider = tok(fields.provider || pick("provider") || "-");
    const urlInText = String(input || "").match(/https?:\/\/[^\s"')]+/i)?.[0];
    const host = safeLogUrl(fields.url || fields.host || pick("host") || urlInText || "-");
    const work = tok(fields.work || pick("work") || "-");
    const ep = tok(fields.ep || pick("ep") || "-");
    const ms = fields.ms ?? pick("ms") ?? pick("clickToFrameMs") ?? pick("openMs")
      ?? pick("searchMs") ?? "-";
    const q = (v) => JSON.stringify(String(v ?? "-").slice(0, 240));
    return `${event} message=${q(message)} provider=${provider} host=${host}`
      + ` status=${status} code=${String(code).replace(/\s+/g, "-")}`
      + ` reason=${String(reason).replace(/\s+/g, "-")} work=${work} ep=${ep} ms=${ms}`;
  }
  // One extraction failure -> the exact status/code/reason its log
  // line carries. v1.8.139 artifact: extractFail=22 and not one of
  // the 22 lines named provider/host/status/code/reason — the
  // failures were counted in main.js and never logged at all, and
  // the Rust error strings carried no machine-readable cause.
  // status is "-" only when no HTTP response exists (timeout,
  // empty page, invoke error); it is never invented.
  function classifyExtractFailure({ error = null, links = null,
      elapsedMs = null, budgetMs = null, reason = null } = {}) {
    const errText = String(error?.message || error || "");
    const status = errText.match(
      /\b(?:HTTP\s*|status(?:_code)?[= :"]+|responded with\s+)([1-5][0-9]{2})\b/i)?.[1]
      || "-";
    const named = errText.match(/\bcode=([A-Za-z0-9_.-]+)/)?.[1];
    let r = reason || named || null;
    if (!r) {
      if (status !== "-") r = `http-${status}`;
      else if (/no direct stream/i.test(errText)) r = "no-direct-stream";
      else if (/no player found/i.test(errText)) r = "no-player-on-page";
      else if (/wrong season/i.test(errText)) r = "wrong-season-page";
      else if (/source excluded/i.test(errText)) r = "source-excluded";
      else if (/must start with http/i.test(errText)) r = "bad-url";
      else if (/timed?\s?out|timeout|abort/i.test(errText)
          || (links == null && budgetMs != null
            && elapsedMs != null && elapsedMs >= budgetMs - 50))
        r = "timeout";
      else if (Array.isArray(links) && links.length
          && links.every((l) => l?.kind === "embed")) r = "embed-only";
      else if (Array.isArray(links) && !links.length) r = "no-links";
      else if (errText) r = "invoke-error";
      else r = "no-direct-stream";
    }
    return { status, code: named || r, reason: r };
  }
  // Three states, not two, because one page produced all three tonight:
  // SFlix -> vidrift carried Dune Part Two to a decoded 720p frame; the
  // second embed on that same page (vidsrc.sh) is alive and says "MEDIA
  // NOT FOUND"; and the segment CDN answers a plain client with 403
  // while serving a real browser. Collapsing those into alive-or-dead
  // either walls a good host or spends the budget on a dead candidate.
  //
  // `dead` and `unknown` are kept apart from `wall` for the same reason
  // the domain rule was: a timeout or a transport reset from a network
  // that is not his is not proof the host is gone.
  function filmSourceState({ streams = 0, error = null, links = null,
      elapsedMs = null, budgetMs = null, reason = null } = {}) {
    if ((Number(streams) || 0) > 0) return "media";
    const c = classifyExtractFailure({ error, links, elapsedMs, budgetMs, reason });
    const code = String(c.code || "");
    const why = String(c.reason || "");
    const status = String(c.status || "-");
    const text = String(error?.message || error || "");
    if (status === "403" || status === "429" || status === "451"
        || /wall|challenge|captcha/i.test(code + " " + why)
        || /just a moment|challenge|captcha|cf-mitigated/i.test(text))
      return "wall";
    if (code === "no-direct-stream" || why === "no-direct-stream"
        || code === "no-links" || why === "no-links"
        || code === "no-player-on-page" || why === "no-player-on-page"
        || code === "embed-only" || why === "embed-only")
      return "empty";
    if (code === "bad-url" || code === "source-excluded"
        || /dns|tls|certificate|connection refused|reset by peer|network/i.test(text))
      return "dead";
    return "unknown";
  }
  // What a state costs: an empty source falls through to the next
  // candidate immediately and is never counted against the host; a wall
  // is our client's problem (the domain rule already handles it); only
  // proof of death lowers the host's standing.
  function filmSourcePolicy(state) {
    return {
      state,
      fallThrough: state !== "media",
      penalizeHost: state === "dead",
    };
  }
  function formatErrorDiagnostic(kind, err) {
    const name = err?.name || "Error";
    const message = err?.message || String(err ?? "unknown");
    const stack = err?.stack && !String(err.stack).includes(message)
      ? `${name}: ${message}\n${err.stack}` : (err?.stack || `${name}: ${message}`);
    return stripUrlQueries(`${kind}: ${stack}`).slice(0, 2400);
  }
  // Bounded task pool with in-flight deduplication: the same embed
  // page handed back by three providers is extracted ONCE (the
  // hunt used to fire one extractor per copy, burning the 40-cap
  // and the connection). Queued work honours an AbortSignal /
  // isCancelled check before it starts; a running task is never
  // double-released. Stats make the saving measurable.
  function createDedupedTaskPool(opts = {}) {
    const concurrency = Math.max(1, opts.concurrency ?? 4);
    let active = 0;
    const queue = [];
    const inFlight = new Map();
    const stats = { started: 0, deduped: 0, cancelled: 0, completed: 0 };
    const pump = () => {
      while (active < concurrency && queue.length) {
        const job = queue.shift();
        if (job.cancelled()) {
          stats.cancelled++;
          inFlight.delete(job.key);
          job.resolve(null);
          continue;
        }
        active++; stats.started++;
        Promise.resolve().then(job.fn).then(
          (v) => { stats.completed++; job.resolve(v); },
          () => { stats.completed++; job.resolve(null); },
        ).finally(() => {
          active--;
          if (inFlight.get(job.key) === job.promise)
            inFlight.delete(job.key);
          pump();
        });
      }
    };
    return {
      stats: () => ({ ...stats, active, queued: queue.length }),
      run(key, fn, runOpts = {}) {
        const k = String(key || "");
        if (k && inFlight.has(k)) { stats.deduped++; return inFlight.get(k); }
        let resolve;
        const promise = new Promise((r) => { resolve = r; });
        const job = { key: k, fn, resolve, promise,
          cancelled: () => !!(runOpts.signal?.aborted
            || runOpts.isCancelled?.()) };
        if (k) inFlight.set(k, promise);
        queue.push(job);
        pump();
        return promise;
      },
    };
  }
  // Persistent aggregate playback metrics (local only): success /
  // no-source / cache-hit rates, failover recovery, extraction
  // outcomes and median TTFF from real sessions. Pure model —
  // the app persists the returned object; corrupt/legacy input
  // sanitizes to a clean v1 record instead of throwing at boot.
  const PLAYBACK_METRICS_VERSION = 1;
  const emptyPlaybackMetrics = () => ({ v: PLAYBACK_METRICS_VERSION,
    sessions: 0, confirmed: 0, failed: 0, noSource: 0,
    cacheHits: 0, cacheMisses: 0, failovers: 0, recovered: 0,
    extractOk: 0, extractFail: 0, candidates: 0, providers: 0,
    ttffSamples: [], updatedAt: null });
  function sanitizePlaybackMetrics(raw) {
    const out = emptyPlaybackMetrics();
    if (!raw || typeof raw !== "object") return out;
    for (const k of Object.keys(out)) {
      if (k === "v" || k === "ttffSamples" || k === "updatedAt") continue;
      const n = Number(raw[k]);
      if (Number.isFinite(n) && n > 0) out[k] = Math.floor(n);
    }
    out.ttffSamples = (Array.isArray(raw.ttffSamples) ? raw.ttffSamples : [])
      .filter((n) => Number.isFinite(Number(n)) && Number(n) >= 0)
      .map((n) => Math.round(Number(n))).slice(-100);
    out.updatedAt = Number(raw.updatedAt) || null;
    return out;
  }
  function recordPlaybackMetric(raw, event, data = {}, now = Date.now()) {
    const m = sanitizePlaybackMetrics(raw);
    const add = (k, n = 1) => { m[k] += Math.max(0, Number(n) || 0); };
    switch (event) {
      case "session": add("sessions"); break;
      case "cache-hit": add("cacheHits"); break;
      case "cache-miss": add("cacheMisses"); break;
      case "confirmed":
        add("confirmed");
        if (data.recovered) add("recovered");
        if (Number.isFinite(Number(data.ttffMs)) && data.ttffMs != null) {
          m.ttffSamples.push(Math.max(0, Math.round(Number(data.ttffMs))));
          m.ttffSamples = m.ttffSamples.slice(-100);
        }
        break;
      case "failed": add("failed"); break;
      case "no-source": add("noSource"); add("failed"); break;
      case "failover": add("failovers"); break;
      case "extract-ok": add("extractOk"); break;
      case "extract-fail": add("extractFail"); break;
      case "discovery":
        add("candidates", data.candidates); add("providers", data.providers);
        break;
      default: return m;
    }
    m.updatedAt = now;
    return m;
  }
  function summarizePlaybackMetrics(raw) {
    const m = sanitizePlaybackMetrics(raw);
    const rate = (a, b) => b > 0 ? Math.round((a / b) * 1000) / 1000 : null;
    const sorted = [...m.ttffSamples].sort((a, b) => a - b);
    return { ...m,
      playbackSuccessRate: rate(m.confirmed, m.sessions),
      noSourceRate: rate(m.noSource, m.sessions),
      cacheHitRate: rate(m.cacheHits, m.cacheHits + m.cacheMisses),
      extractionSuccessRate: rate(m.extractOk, m.extractOk + m.extractFail),
      failoverRecoveryRate: rate(m.recovered, m.failovers),
      medianTtffMs: sorted.length
        ? sorted[Math.floor(sorted.length / 2)] : null };
  }

  // ---------- multi-theme design system (v1.6.6) ----------
  // Themes are complete token sets, not accent presets: background
  // hierarchy, surfaces, text, accent, radius, heading font and
  // glow all change together. Pure data + validation here so the
  // gallery, live preview and safe import share one engine; main.js
  // only paints the resolved tokens as CSS variables. Imported
  // themes are data-only: unknown keys are dropped and any value
  // that is not a plain colour/number/allowlisted font is rejected,
  // so a theme file can never inject CSS or script.

  // ---------- CloudStream extension compatibility (v1.7.5) ----------
  // A .cs3 plugin is Android DEX bytecode plus Android/CloudStream
  // app APIs: it cannot execute in Tauri, and a desktop JVM cannot
  // load DEX or provide android.* either. Compatibility on desktop
  // therefore means a native adapter or the generic PC engine
  // reaching the plugin's real site — never the plugin code itself.
  // classifyExtension states exactly which of those a repository
  // entry gets, so the extension count is never passed off as a
  // working-provider count. ctx: { nativeVerified, nativeEngine }
  // are Sets/arrays of internalNames with a curated Rust adapter
  // (verified = search proven live), domain/guessed come from the
  // caller's domain recovery for this plugin.
  const EXTENSION_COMPAT_CLASSES = ["native-verified", "native-adapter",
    "pc-engine", "guessed-domain", "unsupported", "marked-down", "meta"];
  // His 2026-12-18 order «ميرشحش انمي عرب طز فيه»: Anime3rb/Anim3rb
  // is never a playback/download candidate again, however it arrives
  // (curated table, repository plugin, addon, cache, remembered
  // source, or a vid3rb embed handed over by another provider).
  // Identity is name/host only; a work title mentioning it is not a
  // source and never triggers this.
  // v1.8.103, his order «قولتك مفيش مصادر عربيه»: NO Arabic
  // sources at all, not last resort. Foreign clean sources only;
  // honest failure beats a burned-subtitle Arabic stream, even
  // for Arabic-original content. Every Arabic source name/host
  // known to the registry is excluded however it arrives
  // (curated table, repository plugin, addon, cache, remembered
  // source, embed handed over by another provider), and any
  // repository plugin declaring language "ar" is excluded too.
  const EXCLUDED_SOURCE_NAMES = new Set(["anim3rb", "anime3rb", "vid3rb",
    "topcinema", "topcima", "egibest", "egybest", "aradrama", "lodynet",
    "conanaraby", "aflaam", "stardima", "anime4up", "faselhd", "faselhdx",
    "wecima", "mycima", "shahid4u", "cimalight", "cinemana", "akwam",
    "egydead", "tuktukcima", "tuktukcinema", "cimaclub", "cimacub",
    "witanime", "animerco", "animewitcher", "arabseed", "arabnime",
    "cimabest", "cima4u", "cimanow", "arabictoon", "spacetoon"]);
  const EXCLUDED_SOURCE_HOSTS = ["anime3rb.com", "vid3rb.com",
    "topcinema", "egybest", "egibest", "aradrama", "lodynet",
    "conanaraby", "aflaam", "stardima", "anime4up", "faselhd",
    "wecima", "mycima", "shahid4u", "cimalight", "cinemana",
    "akwam", "egydead", "tuktukcinema", "tuktukcima", "cimaclub",
    "cimacub", "witanime", "animerco", "animewitcher", "arabseed",
    "cimabest", "cima4u", "cimanow", "arabnime", "arabictoon", "spacetoon"];
  function excludedPlaybackSource(x, ctx = {}) {
    if (!x || typeof x !== "object") return false;
    const nameHit = (v) => {
      const raw = String(v || "").toLowerCase();
      const compactRaw = raw.replace(/[^a-z0-9]+/g, "")
        .replace(/(provider|plugin)$/, "");
      // Prefix match (v1.8.123): "TopCinema HD"/"AkwamHD" renames
      // must not slip the no-Arabic rule.
      for (const t of EXCLUDED_SOURCE_NAMES)
        if (compactRaw === t || compactRaw.startsWith(t)) return true;
      const compact = raw.replace(/[أإآ]/g, "ا")
        .replace(/[^a-z0-9\u0600-\u06FF]+/g, "")
        .replace(/(provider|plugin)$/, "");
      return EXCLUDED_SOURCE_NAMES.has(compact)
        || compact.includes("عربانمي") || compact.includes("انميعرب");
    };
    if (String(x.language || "").toLowerCase() === "ar"
        && (x.internalName || x.tvTypes || x.tv_types || x.domain
          || x.source || x.provider || x.label || x.url || x.rawUrl))
      return true;
    if (String(x.sourceLang || "").toLowerCase() === "ar") return true;
    if ([x.internalName, x.name, x.source, x.label, x.provider]
        .some(nameHit)) return true;
    const hostHit = (v) => {
      const raw = String(v || "").trim().toLowerCase();
      if (!raw) return false;
      let host = raw.replace(/^www\./, "");
      try { host = new URL(raw).hostname.replace(/^www\./, ""); }
      catch { host = host.split(/[/?#]/)[0].split("@").pop().split(":")[0]; }
      if (EXCLUDED_SOURCE_HOSTS.some((h) => host === h
          || host.endsWith("." + h)
          || host.split(".").some((label) => label === h
            || label.startsWith(h)))) return true;
      // Proxy URLs carry the origin in a query value.
      try {
        for (const val of new URL(raw).searchParams.values())
          if (hostHit(val)) return true;
      } catch { /* not a URL */ }
      return false;
    };
    return [x.domain, x.baseUrl, x.url, x.rawUrl, x.referer, ctx.domain]
      .some(hostHit);
  }
  function classifyExtension(pl, ctx = {}) {
    const name = String(pl?.internalName || "");
    const inSet = (v) => !!v && (typeof v.has === "function"
      ? v.has(name) : Array.isArray(v) && v.includes(name));
    const metadataReadable = !!(name && (pl.name || pl.description
      || pl.iconUrl || pl.language || (pl.tvTypes || []).length));
    const base = { internalName: name, metadataReadable,
      // Plugin code is never executed on desktop, in any class.
      codeExecutable: false, requiresJvm: false,
      searchPath: "none", playablePath: false };
    if (excludedPlaybackSource(pl, ctx))
      return { ...base, compatClass: "unsupported", excluded: true };
    if (name === "MegaProvider")
      return { ...base, compatClass: "meta", searchPath: "meta" };
    if (pl?.status != null && +pl.status === 0)
      return { ...base, compatClass: "marked-down" };
    if (inSet(ctx.nativeVerified))
      return { ...base, compatClass: "native-verified",
        searchPath: "native", playablePath: true };
    if (inSet(ctx.nativeEngine))
      return { ...base, compatClass: "native-adapter",
        searchPath: "native", playablePath: true };
    if (ctx.domain && !ctx.guessed)
      return { ...base, compatClass: "pc-engine",
        searchPath: "generic", playablePath: true };
    if (ctx.domain && ctx.guessed)
      return { ...base, compatClass: "guessed-domain",
        searchPath: "generic-guessed", playablePath: true };
    // No native adapter and no recoverable site: only executing the
    // Android plugin could serve it, which desktop cannot do.
    return { ...base, compatClass: "unsupported", requiresJvm: true };
  }
  // Aggregate audit over classified entries (classifyExtension
  // results). `reachable` counts only classes with a real search
  // path on this machine; guessed domains are reported separately
  // because a slug.com guess is not evidence the site exists.
  function extensionCompatibilitySummary(classified) {
    const counts = Object.fromEntries(
      EXTENSION_COMPAT_CLASSES.map((c) => [c, 0]));
    for (const c of classified || [])
      if (c && c.compatClass in counts) counts[c.compatClass]++;
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    const reachable = counts["native-verified"] + counts["native-adapter"]
      + counts["pc-engine"];
    return { total, counts, reachable,
      line: `extension-compat total=${total} native=${counts["native-verified"] + counts["native-adapter"]} pc-engine=${counts["pc-engine"]} guessed=${counts["guessed-domain"]} unsupported=${counts.unsupported} down=${counts["marked-down"]}` };
  }

  // ---------- dead-source domain health (v1.8.14) ----------
  // His Sources sheet was a wall of "Site did not respond" rows:
  // hundreds of repository plugins, ~half on an invented slug.com
  // domain, were re-hunted on every Play even after failing the
  // same way yesterday. A domain that does not respond now rests
  // (cooldown) instead of burning hunt slots forever, and guessed
  // domains — which may not exist at all — rest far longer and
  // are capped per hunt. Outcomes: "ok" (site answered with a
  // usable search page), "useless" (answered, but no usable
  // results: HTTP error / empty search templates), "fail" (no
  // answer: timeout/DNS/TLS). Offline failures record nothing —
  // his connection being down is not the site's fault.
  const DOMAIN_HEALTH_MAX = 600;
  const domainKey = (d) => String(d || "").toLowerCase()
    .replace(/^www\./, "").trim();
  // A 403 or a Cloudflare challenge is a WALL, not a death. Resting a
  // domain for 12 hours (7 days when guessed) because it answered a
  // datacenter with a challenge benched working providers for a week and
  // looked to him exactly like sources that are dead. `blocked` gets a
  // short cool-down, no failure counted, and the outcome is stored so a
  // bench can be told apart from a death after the fact.
  const BLOCKED_COOLDOWN_MS = 15 * 60e3;
  const BLOCKED_COOLDOWN_GUESSED_MS = 60 * 60e3;
  function domainCooldownMs(fails, guessed, outcome) {
    const H = 3600e3, D = 24 * H;
    if (outcome === "blocked")
      return guessed ? BLOCKED_COOLDOWN_GUESSED_MS : BLOCKED_COOLDOWN_MS;
    if (guessed) return outcome === "useless" ? 7 * D : 30 * D;
    if (outcome === "useless") return 12 * H;
    return fails <= 1 ? 6 * H : fails === 2 ? D
      : fails === 3 ? 3 * D : 7 * D;
  }
  // What a provider answer actually was. 403/429/451 and the shapes a
  // challenge takes are `blocked`; an HTTP error or an empty search page
  // is `useless`; anything else (DNS, TLS, timeout) is `fail`.
  function domainOutcomeFor(status, text) {
    const code = Number(status) || 0;
    if (code === 403 || code === 429 || code === 451) return "blocked";
    // Any other HTTP status is an answer, not silence.
    if (code >= 400) return "useless";
    const t = String(text || "");
    if (/\b(403|429|451)\b/.test(t)) return "blocked";
    if (/just a moment|checking your browser|cf-mitigated|challenge|captcha|access denied|too many requests|blocked by/i.test(t))
      return "blocked";
    if (/HTTP \d|No results|responded with \d{3}/i.test(t)) return "useless";
    return "fail";
  }
  function recordDomainHealth(store, domain, outcome, opts = {}) {
    const key = domainKey(domain);
    const now = opts.now ?? Date.now();
    const out = { ...(store && typeof store === "object" ? store : {}) };
    if (!key || opts.online === false) return out;
    const prev = out[key] || {};
    if (outcome === "ok") {
      out[key] = { fails: 0, lastOk: now, lastTry: now,
        guessed: !!opts.guessed, until: 0, outcome: "ok" };
    } else if (outcome === "blocked") {
      // No failure counted: a wall is not the provider's fault and must
      // not push it toward the dead tiers.
      out[key] = { fails: prev.fails || 0, lastOk: prev.lastOk || 0,
        lastTry: now, guessed: !!opts.guessed,
        until: now + domainCooldownMs(prev.fails || 0, !!opts.guessed, "blocked"),
        outcome: "blocked" };
    } else {
      const fails = (prev.fails || 0) + 1;
      out[key] = { fails, lastOk: prev.lastOk || 0, lastTry: now,
        guessed: !!opts.guessed,
        until: now + domainCooldownMs(fails, !!opts.guessed, outcome),
        outcome };
    }
    // Bounded + self-cleaning: drop entries untouched for 90 days,
    // then the oldest beyond the cap.
    const keys = Object.keys(out)
      .filter((k) => now - (out[k].lastTry || 0) < 90 * 24 * 3600e3)
      .sort((a, b) => (out[b].lastTry || 0) - (out[a].lastTry || 0));
    const kept = {};
    for (const k of keys.slice(0, DOMAIN_HEALTH_MAX)) kept[k] = out[k];
    return kept;
  }
  function domainResting(store, domain, now = Date.now()) {
    const rec = store?.[domainKey(domain)];
    return !!rec && (rec.until || 0) > now;
  }
  // Split a hunt's extensions into what actually runs: resting
  // (cooling down after dead answers) and deferred (guessed
  // domains beyond this hunt's cap, rotated least-recently-tried
  // first so the cap does not starve the same tail forever).
  // Real-domain plugins keep their ranked order; a guessed domain
  // that once answered ok is proven and exempt from the cap.
  function planExtensionHunt(exts, health, opts = {}) {
    const now = opts.now ?? Date.now();
    // Deep hunt (v1.8.24): after every found candidate failed, the
    // user is staring at a spinner -- resting/deferred sources get
    // their chance instead of an instant "all servers failed" with
    // only two attempts tried (his Dec 16 log).
    const guessedCap = opts.guessedCap ?? (opts.deep ? 64 : 24);
    const run = [], resting = [], deferred = [], guessed = [];
    for (const ext of exts || []) {
      if (!ext?.domain) { deferred.push(ext); continue; }
      if (!opts.deep && domainResting(health, ext.domain, now)) {
        resting.push(ext); continue;
      }
      const proven = (health?.[domainKey(ext.domain)]?.lastOk || 0) > 0;
      if (ext.guessed && !proven) guessed.push(ext);
      else run.push(ext);
    }
    guessed.sort((a, b) =>
      (health?.[domainKey(a.domain)]?.lastTry || 0)
      - (health?.[domainKey(b.domain)]?.lastTry || 0));
    run.push(...guessed.slice(0, guessedCap));
    deferred.push(...guessed.slice(guessedCap));
    return { run, resting, deferred };
  }
  // v1.8.183 (sources engine): an empty first hunt is not the end of the
  // sources. planExtensionHunt parks every domain that failed recently as
  // resting, so the first hunt asks only the sources that are not resting:
  // his Odyssey film run planned 3 providers and 6 extensions against 73
  // resting, and the two sources that did carry the film (Pencurimovie,
  // Filmo) were reached only by the deep pass, after he pressed Retry by
  // hand. The deep pass releases resting and deferred sources, so this
  // decides when a play that ended with nothing runs it once by itself.
  // Never from inside the deep pass (that would loop), never for a
  // background prefetch (browsing must not stack hunts), and never while
  // this work's own hunt is still answering (its tail may still land).
  function deepRescueNeeded(opts = {}) {
    if (!opts.invoke) return false;
    if (opts.deep) return false;
    if (opts.background) return false;
    if (Number(opts.candidates) > 0) return false;
    if (opts.pending) return false;
    return true;
  }

  // ---------- unified repository manager (v1.8.20) ----------
  // One canonical registry model for every repository index:
  // identity is the normalized index URL, each entry keeps its
  // provenance, a malformed/empty refresh never replaces the last
  // known good index, and a disabled repository is excluded from
  // hunts without being deleted. Extension code (.cs3 DEX) is
  // never executed — classifyExtension above stays the authority
  // on what an entry can actually do on desktop.
  const REPO_PLUGIN_CAP = 2000;
  function normalizeRepoUrl(u) {
    let s = String(u || "").trim();
    if (/^cloudstreamrepo:\/\//i.test(s))
      s = "https://" + s.replace(/^cloudstreamrepo:\/\//i, "");
    try {
      const url = new URL(s);
      if (!/^https?:$/.test(url.protocol)) return "";
      url.hash = "";
      return (url.origin + url.pathname.replace(/\/+$/, "")
        + url.search).toLowerCase();
    } catch { return ""; }
  }
  const repoVersionNum = (v) => {
    const n = parseFloat(String(v ?? "").replace(/[^0-9.]/g, ""));
    return Number.isFinite(n) ? n : 0;
  };
  // Validate + normalize one fetched index. Entries without an
  // internalName, with unsafe icon URLs, or beyond the cap are
  // rejected (counted, never silently kept); duplicates inside
  // one index keep the highest version.
  function normalizeRepositoryIndex(repo, opts = {}) {
    const now = opts.now ?? Date.now();
    const url = normalizeRepoUrl(repo?.url);
    if (!url || !Array.isArray(repo?.plugins))
      return { ok: false, reason: "malformed-index", rejected: 0 };
    const byName = new Map();
    let rejected = 0;
    for (const pl of repo.plugins) {
      const name = String(pl?.internalName || "").trim();
      if (!name || byName.size >= REPO_PLUGIN_CAP && !byName.has(name)) {
        rejected++; continue;
      }
      const icon = /^https?:\/\//i.test(String(pl.iconUrl || ""))
        ? String(pl.iconUrl) : undefined;
      const entry = { name: String(pl.name || name).slice(0, 120),
        internalName: name, version: pl.version,
        language: pl.language, status: pl.status,
        description: pl.description
          ? String(pl.description).slice(0, 200) : undefined,
        tvTypes: Array.isArray(pl.tvTypes)
          ? pl.tvTypes.filter((x) => typeof x === "string").slice(0, 12)
          : undefined,
        iconUrl: icon };
      const prev = byName.get(name);
      if (!prev || repoVersionNum(entry.version)
          >= repoVersionNum(prev.version)) byName.set(name, entry);
    }
    return { ok: true, rejected, repo: {
      name: String(repo.name || "Repository").slice(0, 120),
      description: repo.description
        ? String(repo.description).slice(0, 300) : undefined,
      url, plugins: [...byName.values()],
      enabled: repo.enabled !== false,
      addedAt: repo.addedAt || now, updatedAt: now,
      status: "ok", lastError: null, failures: 0, nextRetryAt: 0 } };
  }
  function repositoryBackoffMs(failures) {
    const H = 3600e3;
    return failures <= 1 ? H : failures === 2 ? 6 * H
      : failures === 3 ? 24 * H : 7 * 24 * H;
  }
  // Refresh merge: a failed/malformed/empty fetch keeps the last
  // known good plugins and records health + retry time instead of
  // wiping the repository; a good fetch preserves user state
  // (enabled, addedAt) while replacing the index.
  function mergeRepositoryRefresh(old, fetched, opts = {}) {
    const now = opts.now ?? Date.now();
    const norm = fetched ? normalizeRepositoryIndex(fetched,
      { now }) : { ok: false, reason: opts.error || "fetch-failed" };
    if (norm.ok && norm.repo.plugins.length)
      return { ...norm.repo, enabled: old?.enabled !== false,
        addedAt: old?.addedAt || now, updatedAt: now };
    const failures = (old?.failures || 0) + 1;
    return { ...(old || {}),
      name: old?.name || fetched?.name || "Repository",
      url: normalizeRepoUrl(old?.url || fetched?.url),
      plugins: old?.plugins || [], enabled: old?.enabled !== false,
      addedAt: old?.addedAt || now,
      updatedAt: old?.updatedAt || 0, status: "error",
      lastError: norm.ok ? "empty-index" : norm.reason,
      failures, nextRetryAt: now + repositoryBackoffMs(failures) };
  }
  function repositoryHealth(repo, now = Date.now()) {
    if (!repo) return "unknown";
    if (repo.enabled === false) return "disabled";
    if (repo.status === "error" || repo.lastError) return "error";
    if (!(repo.plugins || []).length) return "empty";
    if (repo.updatedAt && now - repo.updatedAt > 7 * 24 * 3600e3)
      return "stale";
    return "ok";
  }
  // Cross-repository aggregation: one entry per internalName from
  // enabled repositories (highest version wins), provenance kept
  // for every repository that carries it.
  function aggregateExtensions(repos) {
    const byName = new Map();
    for (const repo of repos || []) {
      if (!repo || repo.enabled === false) continue;
      for (const pl of repo.plugins || []) {
        const name = String(pl?.internalName || "").trim();
        if (!name) continue;
        const prov = { repoUrl: normalizeRepoUrl(repo.url),
          repoName: repo.name || "", version: pl.version };
        const prev = byName.get(name);
        if (!prev) byName.set(name, { ...pl, provenance: [prov] });
        else {
          prev.provenance.push(prov);
          if (repoVersionNum(pl.version)
              > repoVersionNum(prev.version))
            byName.set(name, { ...pl, provenance: prev.provenance });
        }
      }
    }
    return [...byName.values()];
  }

  const THEME_FONTS = {
    grotesque: "'Bricolage Grotesque',Manrope,Cairo,system-ui,sans-serif",
    manrope: "Manrope,Cairo,system-ui,sans-serif",
    serif: "Georgia,'Times New Roman',Cairo,serif",
    mono: "ui-monospace,Consolas,'Courier New',monospace",
    rounded: "'Segoe UI Rounded','Trebuchet MS',Manrope,Cairo,sans-serif",
  };
  const THEME_TOKEN_KEYS = ["bg","bg2","card","elev","accent","accent2",
    "deep","text","muted","soft","line","onAccent","glow"];
  const THEMES = [
    { id:"obsidian", name:"Obsidian", kind:"dark", font:"grotesque", radius:14,
      desc:"Premium cinematic charcoal, crimson signal.",
      tokens:{ bg:"#101012",bg2:"#151518",card:"#202024",elev:"#28282D",
        accent:"#F04452",accent2:"#B92D40",deep:"#761D2C",text:"#F2EEEE",
        muted:"#A3A3AB",soft:"#CFCBCC",line:"rgba(255,255,255,.07)",
        onAccent:"#FFFFFF",glow:"rgba(240,68,82,.35)" } },
    { id:"midnight", name:"Midnight", kind:"dark", font:"grotesque", radius:16,
      desc:"Deep navy night with a calm luminous blue.",
      tokens:{ bg:"#0A1120",bg2:"#0E1730",card:"#16213C",elev:"#1E2C4E",
        accent:"#5B8CFF",accent2:"#3D6BDB",deep:"#16294F",text:"#EAF0FF",
        muted:"#93A5C8",soft:"#C3D0EC",line:"rgba(160,190,255,.12)",
        onAccent:"#FFFFFF",glow:"rgba(91,140,255,.35)" } },
    { id:"dracula", name:"Dracula", kind:"dark", font:"mono", radius:10,
      desc:"Purple surfaces, pink and cyan accents.",
      tokens:{ bg:"#282A36",bg2:"#21222C",card:"#343746",elev:"#44475A",
        accent:"#FF79C6",accent2:"#BD93F9",deep:"#3B2E5E",text:"#F8F8F2",
        muted:"#B6BDDD",soft:"#D6DAF0",line:"rgba(248,248,242,.10)",
        onAccent:"#282A36",glow:"rgba(255,121,198,.32)" } },
    { id:"nord", name:"Nord", kind:"dark", font:"manrope", radius:12,
      desc:"Muted blue-grey Scandinavian calm.",
      tokens:{ bg:"#2E3440",bg2:"#272C36",card:"#3B4252",elev:"#434C5E",
        accent:"#88C0D0",accent2:"#5E81AC",deep:"#2C3E55",text:"#ECEFF4",
        muted:"#B4C0D4",soft:"#D8DEE9",line:"rgba(216,222,233,.11)",
        onAccent:"#2E3440",glow:"rgba(136,192,208,.30)" } },
    { id:"catppuccin", name:"Catppuccin Mocha", kind:"dark", font:"rounded", radius:18,
      desc:"Warm pastel dark, lavender and peach.",
      tokens:{ bg:"#1E1E2E",bg2:"#181825",card:"#313244",elev:"#45475A",
        accent:"#CBA6F7",accent2:"#F5C2E7",deep:"#4A3566",text:"#CDD6F4",
        muted:"#B2B9D6",soft:"#BAC2DE",line:"rgba(205,214,244,.10)",
        onAccent:"#1E1E2E",glow:"rgba(203,166,247,.32)" } },
    { id:"paper", name:"Paper & Ink", kind:"light", font:"serif", radius:8,
      desc:"Warm paper, ink type, editorial light.",
      tokens:{ bg:"#F4EFE6",bg2:"#EDE5D8",card:"#FBF7EE",elev:"#FFFFFF",
        accent:"#B92D40",accent2:"#8E1F30",deep:"#E8DCC8",text:"#211D18",
        muted:"#6E6455",soft:"#4A4238",line:"rgba(33,29,24,.13)",
        onAccent:"#FFFFFF",glow:"rgba(185,45,64,.22)" } },
    { id:"amoled", name:"AMOLED", kind:"dark", font:"grotesque", radius:14,
      desc:"True black, separated surfaces, no noise.",
      tokens:{ bg:"#000000",bg2:"#050505",card:"#0D0D0F",elev:"#17171B",
        accent:"#F04452",accent2:"#B92D40",deep:"#3D0A12",text:"#FFFFFF",
        muted:"#9A9AA3",soft:"#D8D3D4",line:"rgba(255,255,255,.10)",
        onAccent:"#FFFFFF",glow:"rgba(240,68,82,.28)" } },
    { id:"cyberpunk", name:"Cyberpunk", kind:"dark", font:"mono", radius:6,
      desc:"Dark neon: cyan and magenta, kept readable.",
      tokens:{ bg:"#0B0B18",bg2:"#0F0F24",card:"#161632",elev:"#1F1F45",
        accent:"#00E5FF",accent2:"#FF2E9E",deep:"#2A0A3D",text:"#EAFBFF",
        muted:"#9AA8D8",soft:"#C9E8F5",line:"rgba(0,229,255,.16)",
        onAccent:"#06121A",glow:"rgba(0,229,255,.40)" } },
    { id:"rose", name:"Rosé", kind:"dark", font:"serif", radius:20,
      desc:"Muted rose and plum on warm dark.",
      tokens:{ bg:"#1D141B",bg2:"#241922",card:"#2E202B",elev:"#3A2936",
        accent:"#E58CA5",accent2:"#C25E7E",deep:"#4A2438",text:"#F7ECEF",
        muted:"#BFA3AD",soft:"#E3CBD3",line:"rgba(247,236,239,.09)",
        onAccent:"#2A121C",glow:"rgba(229,140,165,.30)" } },
    { id:"forest", name:"Forest", kind:"dark", font:"grotesque", radius:14,
      desc:"Deep green surfaces, botanical calm.",
      tokens:{ bg:"#0E1712",bg2:"#12201A",card:"#1A2C22",elev:"#233A2D",
        accent:"#4CC38A",accent2:"#2F9E6E",deep:"#123526",text:"#EAF5EE",
        muted:"#97B3A2",soft:"#C7DDCF",line:"rgba(234,245,238,.09)",
        onAccent:"#0B1F14",glow:"rgba(76,195,138,.30)" } },
  ];
  const themeById = (id) => THEMES.find((t) => t.id === id) || null;
  const THEME_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$|^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(?:,\s*(?:0|1|0?\.\d+)\s*)?\)$/;
  function validateTheme(raw) {
    // Returns { ok, theme } or { ok:false, error }. Missing tokens
    // fall back to Obsidian at resolve time; present-but-invalid
    // values reject the whole file (never half-apply a bad theme).
    if (!raw || typeof raw !== "object" || Array.isArray(raw))
      return { ok: false, error: "not-an-object" };
    if (raw.version !== undefined && raw.version !== 1)
      return { ok: false, error: "unsupported-version" };
    const id = String(raw.id || "custom").toLowerCase();
    if (!/^[a-z0-9-]{2,32}$/.test(id) || themeById(id))
      return { ok: false, error: "bad-id" };
    const name = String(raw.name || "").trim().slice(0, 48);
    if (!name || /[<>{};]/.test(name)) return { ok: false, error: "bad-name" };
    const kind = raw.kind === "light" ? "light" : "dark";
    const font = THEME_FONTS[raw.font] ? raw.font : "grotesque";
    let radius = 14;
    if (raw.radius !== undefined) {
      if (typeof raw.radius !== "number" || !Number.isFinite(raw.radius)
          || raw.radius < 0 || raw.radius > 28)
        return { ok: false, error: "bad-radius" };
      radius = Math.round(raw.radius);
    }
    const src = raw.tokens;
    if (!src || typeof src !== "object" || Array.isArray(src))
      return { ok: false, error: "no-tokens" };
    const tokens = {};
    for (const k of THEME_TOKEN_KEYS) {
      if (src[k] === undefined) continue;
      const v = String(src[k]).trim();
      if (!THEME_COLOR_RE.test(v)) return { ok: false, error: "bad-token:" + k };
      tokens[k] = v;
    }
    if (!tokens.bg || !tokens.text || !tokens.accent)
      return { ok: false, error: "missing-core-tokens" };
    return { ok: true, theme: { id, name, kind, font, radius,
      desc: String(raw.desc || "").replace(/[<>{}]/g, "").slice(0, 90),
      tokens, custom: true, version: 1 } };
  }
  function shadeHex(hex, amt) {
    const m = String(hex).match(/^#([0-9a-fA-F]{6})$/);
    if (!m) return hex;
    const n = parseInt(m[1], 16);
    const f = (c) => Math.max(0, Math.min(255,
      Math.round(amt > 0 ? c + (255 - c) * amt : c * (1 + amt))));
    const r = f(n >> 16), g = f((n >> 8) & 255), b = f(n & 255);
    return "#" + [r, g, b].map((c) => c.toString(16).padStart(2, "0")).join("");
  }
  function resolveTheme(id, customRaw, overrides = {}) {
    // Unknown id or invalid custom data falls back to Obsidian —
    // the app must always paint, whatever is in storage.
    let theme = themeById(id);
    if (!theme && id === "custom" && customRaw) {
      let parsed = customRaw;
      if (typeof customRaw === "string") {
        try { parsed = JSON.parse(customRaw); } catch { parsed = null; }
      }
      const v = parsed && validateTheme(parsed);
      if (v && v.ok) theme = v.theme;
    }
    if (!theme) theme = THEMES[0];
    const tokens = { ...THEMES[0].tokens, ...theme.tokens };
    const o = overrides && typeof overrides === "object" ? overrides : {};
    if (typeof o.accent === "string" && THEME_COLOR_RE.test(o.accent)) {
      tokens.accent = o.accent;
      tokens.accent2 = shadeHex(o.accent, -0.22);
      tokens.deep = shadeHex(o.accent, theme.kind === "light" ? 0.72 : -0.62);
    }
    if (o.bgIntensity === "deeper") tokens.bg = shadeHex(tokens.bg, -0.35);
    if (o.bgIntensity === "softer") tokens.bg = shadeHex(tokens.bg,
      theme.kind === "light" ? -0.05 : 0.07);
    if (o.contrast === "high") {
      tokens.muted = tokens.soft;
      tokens.line = theme.kind === "light"
        ? "rgba(33,29,24,.28)" : "rgba(255,255,255,.20)";
    }
    // v1.7.7 (UI/UX Pro Max pass): text-bearing accent fills get a
    // derived token guaranteed >=4.5:1 against onAccent. White on
    // the identity red #F04452 is only 3.71:1, so filled buttons /
    // badges / the active nav pill use accentFill (the better of
    // accent/accent2, shaded until it passes) while the accent
    // itself stays the signal colour for icons, rings and text.
    {
      const on = tokens.onAccent;
      // Prefer the accent itself when it already passes (theme
      // identity); only fall back to accent2 / shading when not.
      let fill = tokens.accent;
      if ((contrastRatio(fill, on) || 0) < 4.5
          && (contrastRatio(tokens.accent2, on) || 0)
            > (contrastRatio(fill, on) || 0))
        fill = tokens.accent2;
      // Shade away from the text colour: dark text -> lighten fill.
      const dir = (contrastRatio(on, "#000000") || 0)
        > (contrastRatio(on, "#FFFFFF") || 0) ? -0.08 : 0.08;
      for (let i = 0; i < 16 && (contrastRatio(fill, on) || 0) < 4.5; i++)
        fill = shadeHex(fill, dir);
      tokens.accentFill = fill;
    }
    const radius = o.radius === "sharp" ? 6 : o.radius === "round" ? 22
      : theme.radius;
    const font = THEME_FONTS[o.font] ? o.font : theme.font;
    const scale = [90, 100, 110].includes(+o.fontScale) ? +o.fontScale : 100;
    const animMs = o.anim === "calm" ? 320 : o.anim === "snappy" ? 110 : 200;
    return { id: theme.id, name: theme.name, kind: theme.kind,
      custom: !!theme.custom, tokens, radius, font,
      fontHead: THEME_FONTS[font], fontScale: scale, animMs };
  }
  function contrastRatio(a, b) {
    const lum = (hex) => {
      const m = String(hex).match(/^#([0-9a-fA-F]{6})$/);
      if (!m) return null;
      const n = parseInt(m[1], 16);
      const f = (c) => { c /= 255;
        return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
      return 0.2126 * f(n >> 16) + 0.7152 * f((n >> 8) & 255)
        + 0.0722 * f(n & 255);
    };
    const la = lum(a), lb = lum(b);
    if (la === null || lb === null) return null;
    const [hi, lo] = la > lb ? [la, lb] : [lb, la];
    return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
  }


  // v1.8.4 Google consent gate: once Drive consent is known
  // missing for an account, automatic sync must stop retrying
  // (his log repeated drive-consent-needed); a manual Sync now /
  // fresh sign-in may retry, and a different account is never
  // gated by the previous account's consent state.
  function syncConsentGate(state = {}, account = "", manual = false,
      now = Date.now()) {
    // v1.8.27 (his Dec 16 log): manual Sync now was pressed three
    // times in 13s and each press re-ran the doomed Drive call,
    // toast and log line. Consent cannot appear by re-syncing --
    // only Reconnect mints it -- so a manual press inside the
    // cooldown after a known consent failure is answered locally
    // (reason manual-cooldown: show the consent toast, no network,
    // no log spam). After the cooldown a manual press retries.
    if (manual) {
      const mine = [state.consentAccount, state.consentEmail]
        .map((a) => String(a || "").trim().toLowerCase()).filter(Boolean);
      const aliases = new Set([].concat(account || [])
        .map((a) => String(a || "").trim().toLowerCase()).filter(Boolean));
      for (const a of [...aliases])
        if (a.includes("@") && !a.startsWith("google-email:"))
          aliases.add("google-email:" + a);
      // Only the same account is cooled down; a switched account
      // syncs immediately.
      // v1.8.28: no time expiry — consent cannot appear by
      // waiting or re-syncing, only Reconnect (new token) or an
      // account change clears this. Manual presses are answered
      // locally until then.
      if (state.consentNeeded && Number(state.consentAt) > 0
          && mine.some((m) => aliases.has(m)
            || (m.includes("@") && aliases.has("google-email:" + m))))
        return { allowed: false, reason: "manual-cooldown" };
      return { allowed: true, reason: "manual" };
    }
    // v1.8.24: his log repeated drive-consent-needed on auto sync
    // even though the gate existed -- the stored consent identity
    // was a legacy google-email: alias (or lived in a library
    // namespace snapshot) while the live account now names itself
    // google:<subject>. Match ANY alias of the same account:
    // namespace id, google-email:<email>, or the bare email.
    const aliases = new Set([].concat(account || [])
      .map((a) => String(a || "").trim().toLowerCase()).filter(Boolean));
    for (const a of [...aliases])
      if (a.includes("@") && !a.startsWith("google-email:"))
        aliases.add("google-email:" + a);
    const stored = [state.consentAccount, state.consentEmail]
      .map((a) => String(a || "").trim().toLowerCase()).filter(Boolean);
    if (state.consentNeeded && stored.some((s) => aliases.has(s)
        || (s.includes("@") && aliases.has("google-email:" + s))))
      return { allowed: false, reason: "drive-consent-needed" };
    return { allowed: true, reason: "ok" };
  }

  // v1.8.15 poster quality (his screenshot: anime posters low
  // quality, title text cropped/missing, no title treatment).
  // Root causes: AniList items paint coverImage.large (230px) and
  // extraLarge (460px) sat in poster_alt_url as a failure fallback
  // only — it never upgraded a painted poster; and AniList
  // bannerImage is a 1900x400 strip stretched over a 72vh hero.
  // artUpgradeUrl names the sharper twin of the painted image so
  // the details poster/backdrop sharpen in place after first paint
  // (cards keep the light size — a grid of extraLarge covers would
  // starve his line). Persisted items that only kept the large
  // cover still derive extraLarge from the AniList CDN path.
  function artUpgradeUrl(item, first, backdrop = false) {
    const url = String(first || "");
    if (!url) return null;
    if (backdrop) {
      // Item 11: hero/details backdrop sharpens small -> medium
      // only. Large measured 477,783B and competed with the
      // posters; medium is the ceiling now.
      if (url.includes("/background/small/"))
        return url.replace("/background/small/", "/background/medium/");
      return null;
    }
    const alt = item?.poster_alt_url;
    if (alt && alt !== url) return alt;
    const ani = url.match(/^(https?:\/\/[^/]*anilist\.co\/.*\/cover\/)(?:large|medium)\/(.+)$/);
    if (ani) return `${ani[1]}extraLarge/${ani[2]}`;
    const mal = url.match(/^(https?:\/\/cdn\.myanimelist\.net\/images\/(?:anime|manga)\/\d+\/\d+)(\.(?:jpe?g|png|webp))$/i);
    if (mal && !mal[1].endsWith("l")) return `${mal[1]}l${mal[2]}`;
    if (url.includes("/poster/small/"))
      return url.replace("/poster/small/", "/poster/medium/");
    return null;
  }
  // AniList banner strips (1900x400) are not full backdrops: they
  // get a shorter hero and lose hero ranking to a real backdrop.
  function isStripBanner(url) {
    return /anilist\.co\/.*\/banner\//.test(String(url || ""));
  }

  // v1.8.5 discovery: deterministic hero ranking + season catalog.
  const ANIME_SEASONS = ["WINTER", "SPRING", "SUMMER", "FALL"];
  function currentAnimeSeason(now = new Date()) {
    const d = now instanceof Date ? now : new Date(now);
    return { season: ANIME_SEASONS[Math.floor(d.getMonth() / 3)],
      year: d.getFullYear() };
  }
  function seasonAnimeTitle(season, year, lang = "en") {
    const ar = { WINTER: "شتاء", SPRING: "ربيع", SUMMER: "صيف", FALL: "خريف" };
    const en = { WINTER: "Winter", SPRING: "Spring", SUMMER: "Summer", FALL: "Fall" };
    return lang === "ar" ? `أنميات ${ar[season] || season} ${year}`
      : `${en[season] || season} ${year} Anime`;
  }
  function heroScore(item, opts = {}) {
    if (!item?.id || !item.title) return -Infinity;
    const rating = Math.min(10, Math.max(0, parseFloat(item.rating) || 0));
    const votes = Math.max(0, +(item.votes ?? item.voteCount ?? item.popularity) || 0);
    const year = parseInt(String(item.year || "").slice(0, 4), 10) || 0;
    const nowYear = opts.nowYear || new Date().getFullYear();
    const age = year ? Math.max(0, nowYear - year) : 30;
    const prefs = opts.preferredGenres || {};
    const pref = (item.genres || []).reduce((n, g) => n + (+prefs[g] || 0), 0);
    return (item.backdrop_url
        ? (isStripBanner(item.backdrop_url) ? 22 : 34)
        : item.poster_url ? 14 : -30)
      + (item.logo_url ? 5 : 0)
      + Math.min(18, String(item.overview || "").length / 18)
      + rating * 4 + Math.min(16, Math.log10(votes + 1) * 4)
      + Math.max(0, 10 - age * 0.55)
      + Math.min(12, pref * 2)
      + ((item.genres || []).length ? 3 : 0);
  }
  function selectHeroes(items, opts = {}) {
    const limit = opts.limit || 5;
    const pool = dedupeMedia((items || []).filter((i) => i?.overview));
    pool.sort((a, b) => heroScore(b, opts) - heroScore(a, opts)
      || String(a.title).localeCompare(String(b.title))
      || String(a.id).localeCompare(String(b.id)));
    const picked = [], genreUse = new Map(), typeUse = new Map();
    while (picked.length < limit && pool.length) {
      let best = null, bestScore = -Infinity;
      for (const item of pool) {
        const overlap = (item.genres || [])
          .reduce((n, g) => n + (genreUse.get(g) || 0), 0);
        const score = heroScore(item, opts) - overlap * 7
          - (typeUse.get(item.media_type || "") || 0) * 4;
        if (score > bestScore) { best = item; bestScore = score; }
      }
      picked.push(best); pool.splice(pool.indexOf(best), 1);
      for (const g of best.genres || []) genreUse.set(g, (genreUse.get(g) || 0) + 1);
      typeUse.set(best.media_type || "", (typeUse.get(best.media_type || "") || 0) + 1);
    }
    return picked;
  }
  function mergePagedItems(existing, incoming) {
    const seen = new Set(), out = [];
    for (const item of [...(existing || []), ...(incoming || [])]) {
      const key = canonicalMediaId(item) || String(item?.title || "").toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key); out.push(item);
    }
    return out;
  }
  function filterSeasonCatalog(items, f = {}, now = Date.now()) {
    const q = String(f.query || "").trim().toLowerCase();
    const startMs = (i) => {
      const d = Date.parse(i.startDate || i.released || "");
      return Number.isFinite(d) ? d : 0;
    };
    let out = mergePagedItems([], items).filter((i) => {
      if (f.genre && f.genre !== "any" && !(i.genres || []).includes(f.genre)
          && !(i.tags || []).includes(f.genre)) return false;
      if (f.format && f.format !== "any" && i.format !== f.format) return false;
      if (q && ![i.title, i.nativeTitle, i.romajiTitle]
          .some((x) => String(x || "").toLowerCase().includes(q))) return false;
      const st = String(i.status || "").toUpperCase();
      if (f.status === "airing" && st !== "RELEASING") return false;
      if (f.status === "upcoming" && st !== "NOT_YET_RELEASED") return false;
      if (f.status === "finished" && st !== "FINISHED") return false;
      if (f.status === "new") {
        const at = startMs(i);
        if (!at || at > now || now - at > 45 * 86400000) return false;
      }
      return true;
    });
    const byTitle = (a, b) => String(a.title).localeCompare(String(b.title));
    const sorts = {
      popularity: (a, b) => (+b.popularity || 0) - (+a.popularity || 0) || byTitle(a, b),
      rating: (a, b) => (parseFloat(b.rating) || 0) - (parseFloat(a.rating) || 0)
        || (+b.popularity || 0) - (+a.popularity || 0) || byTitle(a, b),
      recent: (a, b) => startMs(b) - startMs(a) || byTitle(a, b),
      next: (a, b) => (a.nextAiring?.at || Infinity) - (b.nextAiring?.at || Infinity)
        || byTitle(a, b),
      title: byTitle,
    };
    return out.sort(sorts[f.sort] || sorts.popularity);
  }
  // Real quality choices for the player picker. Candidate labels
  // alone hid the picker whenever discovery knew only one quality,
  // even when the current HLS stream itself carried several
  // renditions. Merge candidate qualities, actual HLS levels and
  // the decoded height; never invent a quality nobody returned.
  function qualityOptions(input = {}) {
    const byQuality = new Map();
    const ensure = (quality) => {
      const q = Math.round(Number(quality) || 0);
      if (!q) return null;
      if (!byQuality.has(q)) byQuality.set(q, { quality: q,
        candidateIndexes: [], levelIndex: -1, bitrate: 0,
        inStream: false, current: false });
      return byQuality.get(q);
    };
    (input.candidates || []).forEach((c, idx) => {
      if (c?.failureCategory) return; // judged failed: never offered
      const q = Number(c?.verifiedQuality) || Number(c?.qualityNum)
        || parseInt(c?.quality, 10) || 0;
      const opt = ensure(q);
      if (opt) opt.candidateIndexes.push(idx);
    });
    (input.levels || []).forEach((level, idx) => {
      const opt = ensure(level?.height);
      if (!opt) return;
      const bitrate = Number(level?.bitrate) || 0;
      opt.inStream = true;
      if (opt.levelIndex < 0 || bitrate > opt.bitrate) {
        opt.levelIndex = idx;
        opt.bitrate = bitrate;
      }
    });
    const current = ensure(input.currentHeight);
    if (current) { current.current = true; current.inStream = true; }
    return [...byQuality.values()].sort((a, b) => b.quality - a.quality);
  }

  // Episode metadata/art enrichment (v1.8.12): AniList items arrive
  // with synthetic "Episode N" rows and no stills, and Cinemeta
  // sometimes repeats one series image for every episode. These
  // pure helpers merge real per-episode rows (AniList
  // streamingEpisodes / Jikan / TVMaze) without ever replacing a
  // real title or a distinct still that is already present.
  const genericEpisodeName = (name, episode) => {
    const n = String(name || "").trim();
    return !n || new RegExp(`^(episode|ep\\.?|الحلقة)\\s*${episode}$`, "i").test(n);
  };
  function streamingEpisodeRow(row) {
    const raw = String(row?.title || "").replace(/\s+/g, " ").trim();
    if (!raw) return null;
    let episode = null, name = null, m = null;
    if ((m = raw.match(/^s(\d+)[:.\s-]*e(\d+)\s*[-–—:]\s*(.+)$/i))) {
      episode = +m[2]; name = m[3];
    } else if ((m = raw.match(/^(?:episode|ep\.?|#)\s*(\d+)\s*[-–—:]\s*(.+)$/i))) {
      episode = +m[1]; name = m[2];
    } else if ((m = raw.match(/^(.+?)\s*[-–—]\s*(?:episode|ep\.?)\s*(\d+)$/i))) {
      name = m[1]; episode = +m[2];
    } else return null; // unnumbered rows cannot be mapped safely
    name = String(name || "").trim();
    if (!episode || episode < 1) return null;
    return { season: 1, episode,
      name: genericEpisodeName(name, episode) ? null : name,
      thumbnail_url: row.thumbnail || row.thumbnail_url || null };
  }
  function episodeArtNeeds(episodes, item = {}) {
    const eps = Array.isArray(episodes) ? episodes : [];
    const counts = new Map();
    for (const e of eps)
      if (e?.thumbnail_url) counts.set(e.thumbnail_url, (counts.get(e.thumbnail_url) || 0) + 1);
    let missingArt = 0, genericNames = 0, missingOverview = 0;
    for (const e of eps) {
      const own = e.thumbnail_url && e.thumbnail_url !== item.poster_url
        && e.thumbnail_url !== item.backdrop_url
        && (counts.get(e.thumbnail_url) || 0) < 3;
      if (!own) missingArt++;
      if (genericEpisodeName(e.name, e.episode)) genericNames++;
      if (!e.overview) missingOverview++;
    }
    return { total: eps.length, missingArt, genericNames, missingOverview,
      needed: eps.length > 0 && (missingArt > 0 || genericNames > 0) };
  }
  // A source that describes more episodes than the work has is not
  // describing this work. Cinemeta's entry for the Yani Neko series
  // keeps the mini's 24 specials beside the series' own 12 episodes,
  // and those specials carry the mini's titles; merged onto the series
  // they named every episode after the mini. A list that runs past the
  // work's own count is rejected whole rather than trimmed, because the
  // rows that would survive are exactly the ones that collide.
  function rowsForWork(rows, item = {}) {
    const list = Array.isArray(rows) ? rows : [];
    const total = +(item?.episodesTotal || 0)
      || (Array.isArray(item?.episodes) ? item.episodes.length : 0);
    if (!(total > 0) || !list.length) return list;
    let max = 0;
    for (const r of list) max = Math.max(max, +r?.episode || 0);
    if (max <= total) return list;
    // A source that runs past the work's own count is filing something
    // else beside it: Cinemeta keeps the Yani Neko specials (24 rows in
    // season 0) next to the series' own twelve (season 1). Rejecting the
    // list whole kept the mini's titles out and threw the stills away
    // with them, which is how a row of episodes ends up with empty
    // plates. The list is now cut by season instead: a row survives when
    // the work has that season, so the specials stay out and the art
    // stays in.
    // What the work itself holds, season by season: a row survives when the
    // work has that season and an episode with that number in it. A row past
    // the work's count in a season it does hold is not this work's row
    // either, which is the chained-specials case.
    const counts = new Map();
    for (const e of (Array.isArray(item?.episodes) ? item.episodes : [])) {
      const season = +e?.season || 0, ep = +e?.episode || 0;
      if (ep > (counts.get(season) || 0)) counts.set(season, ep);
    }
    if (!counts.size) return [];
    return list.filter((r) => {
      const season = +r?.season || 0, ep = +r?.episode || 0;
      return counts.has(season) && ep >= 1 && ep <= counts.get(season);
    });
  }
  function mergeEpisodeMetadata(episodes, rows, item = {}) {
    const eps = (Array.isArray(episodes) ? episodes : []).map((e) => ({ ...e }));
    const byKey = new Map();
    for (const r of rows || []) {
      const season = +r?.season || 0, episode = +r?.episode || 0;
      if (episode < 1) continue;
      const key = season + ":" + episode;
      const prev = byKey.get(key) || {};
      byKey.set(key, { ...prev, ...Object.fromEntries(
        Object.entries(r).filter(([, v]) => v != null && v !== "")) });
    }
    const counts = new Map();
    for (const e of eps)
      if (e.thumbnail_url) counts.set(e.thumbnail_url, (counts.get(e.thumbnail_url) || 0) + 1);
    // Names the sources actually carry, per episode, so a stored name
    // that every source contradicts can be corrected: a work stored
    // while its titles were wrong kept them forever, because a name
    // that is not generic was never replaced.
    const normName = (n) => String(n || "").trim().toLowerCase().replace(/\s+/g, " ");
    // Which sources offered a different name for this episode. Counted
    // by source, not by wording: two sources agreeing with each other
    // and disagreeing with what we hold is the evidence a stored name
    // is stale; one source alone is not.
    const offered = new Map();
    for (const r of rows || []) {
      const episode = +r?.episode || 0;
      if (episode < 1 || !r?.name || genericEpisodeName(r.name, episode)) continue;
      const key = (+r.season || 0) + ":" + episode;
      const byName = offered.get(key) || new Map();
      const name = normName(r.name);
      const srcs = byName.get(name) || new Set();
      srcs.add(r._src || "unknown");
      byName.set(name, srcs);
      offered.set(key, byName);
    }
    let changed = 0;
    // Audit trail for the log: a name we hold that the sources do not
    // agree with. Disputed names that were corrected are counted; the
    // ones left alone are kept with what was offered, so a wrong title
    // is a line in the log before it is a surprise on his screen.
    let renamed = 0;
    const disputed = [];
    for (const e of eps) {
      const r = byKey.get((+e.season || 0) + ":" + (+e.episode || 0));
      if (!r) continue;
      const before = JSON.stringify(e);
      if (r.name && genericEpisodeName(e.name, e.episode)) e.name = r.name;
      else if (r.name) {
        // Two or more sources disagree with the name we hold: it is
        // stale, and the row's own name replaces it. One source alone
        // never rewrites a name, so a single odd list cannot do this.
        const byName = offered.get((+e.season || 0) + ":" + (+e.episode || 0));
        if (byName && !byName.has(normName(e.name))) {
          const srcs = new Set();
          for (const set of byName.values()) for (const src of set) srcs.add(src);
          const offeredName = [...byName.keys()][0] || "";
          if (srcs.size >= 2) { e.name = r.name; renamed++; }
          else if (disputed.length < 5) disputed.push({ season: +e.season || 0,
            episode: +e.episode || 0, held: e.name, offered: offeredName,
            sources: srcs.size });
        }
      }
      const ownThumb = e.thumbnail_url && e.thumbnail_url !== item.poster_url
        && e.thumbnail_url !== item.backdrop_url
        && (counts.get(e.thumbnail_url) || 0) < 3;
      if (r.thumbnail_url && !ownThumb) e.thumbnail_url = r.thumbnail_url;
      if (r.overview && !e.overview) e.overview = r.overview;
      if (r.released && !e.released) e.released = r.released;
      if (r.rating != null && !(+e.rating > 0)) e.rating = r.rating;
      if (r.runtime && !e.runtime) e.runtime = r.runtime;
      if (JSON.stringify(e) !== before) changed++;
    }
    return { episodes: eps, changed, renamed, disputed };
  }
  // Union of two episode lists, keyed by season+episode. A details
  // fetch may hold more rows than the copy we kept, and the copy we
  // kept may hold richer rows (a name or a still learned earlier), so
  // neither side is simply overwritten: every row either side has is
  // kept, the held copy wins where both carry the same field, and the
  // incoming copy fills the gaps. A merge can only grow the list.
  function mergeEpisodeLists(held, incoming) {
    const byKey = new Map();
    const fields = ["name", "overview", "thumbnail_url", "released",
      "rating", "runtime", "id"];
    const put = (e, fromHeld) => {
      const season = +e?.season || 0, episode = +e?.episode || 0;
      if (!(episode >= 1)) return;
      const key = season + ":" + episode;
      const prev = byKey.get(key);
      if (!prev) { byKey.set(key, { ...e, season, episode }); return; }
      const win = fromHeld ? e : prev, lose = fromHeld ? prev : e;
      const merged = { ...lose, ...win };
      for (const f of fields)
        if (merged[f] == null || merged[f] === "") merged[f] = lose[f] ?? win[f];
      byKey.set(key, merged);
    };
    for (const e of held || []) put(e, true);
    for (const e of incoming || []) put(e, false);
    return [...byKey.values()].sort((a, b) => a.season - b.season
      || a.episode - b.episode);
  }
  // Two local stores keep whole works, episode lists included
  // (mivo-anime-library, mivo-work-status). A write that carries a
  // shorter list than the copy already stored would shrink what the
  // next page reads, so the stored rows are carried into the write:
  // they keep their own fields, the new copy adds rows and fills gaps,
  // and the list can only grow. A stale short list is corrected by the
  // next details fetch (openSeasonEntry merges on open).
  function carryStoredEpisodes(stored, next) {
    if (!next) return next;
    const held = Array.isArray(stored?.episodes) ? stored.episodes : [];
    const mine = Array.isArray(next.episodes) ? next.episodes : [];
    if (!held.length) return next;
    if (!mine.length) return { ...next, episodes: held.map((e) => ({ ...e })) };
    const merged = mergeEpisodeLists(held, mine);
    // Only skip the write when the stored rows add nothing at all.
    const same = merged.length === mine.length && merged.every((e, i) => {
      const m = mine[i];
      return m && e.season === m.season && e.episode === m.episode
        && Object.keys(e).every((k) => e[k] === m[k]);
    });
    return same ? next : { ...next, episodes: merged };
  }
  // A season's rows can be partly scheduled rather than aired, and the
  // page used to print one number with no way to tell which it was
  // (his Steel Ball Run page read "12 episodes" beside a source that
  // holds 24, of which 12 had aired). A day of tolerance matches the
  // download dialog, which already treats tomorrow's episode as aired.
  function seasonAiringCounts(episodes, now = Date.now()) {
    const rows = Array.isArray(episodes) ? episodes : [];
    let aired = 0, scheduled = 0;
    for (const e of rows) {
      const at = Date.parse(e?.released || "");
      if (Number.isFinite(at) && at > now + 86400000) scheduled++;
      else aired++;
    }
    return { total: rows.length, aired, scheduled };
  }
  // Naming a part whose season TVMaze does not file (his Steel Ball
  // Run: TVMaze keeps it as its own show, so season 6 of the parent had
  // no name and the page fell back to "Series - Season 6"). The part
  // name is sitting in the season's own first episode - Cinemeta calls
  // S6E1 "STEEL BALL RUN" - so it is used when it reads as a name
  // rather than an ordinary episode title. A generic first episode
  // ("Episode 1", "Pilot") keeps the existing fallback.
  const GENERIC_EPISODE_TITLE =
    /^(?:episode|ep|ep\.?|part|chapter|vol|volume|cour|pilot|premiere|special)\s*[0-9ivx]*$/i;
  const SMALL_WORDS = new Set(["a", "an", "and", "as", "at", "but", "by",
    "for", "in", "of", "on", "or", "the", "to", "with", "from"]);
  const titleCaseShouting = (text) => {
    const t = String(text || "").trim();
    if (!t || /[a-z]/.test(t)) return t; // already mixed or lower case
    return t.toLowerCase().split(/\s+/).map((w, i) =>
      (i > 0 && SMALL_WORDS.has(w)) ? w
        : w.replace(/^([^\p{L}]*)(\p{L})/u, (m, pre, c) => pre + c.toUpperCase()))
      .join(" ");
  };
  // A season's first episode names the part when it is a real title and
  // not the series' own name repeated back.
  function partNameFromEpisode(title, seriesTitle) {
    const t = String(title || "").trim();
    if (!t || GENERIC_EPISODE_TITLE.test(t)) return null;
    if (!/\p{L}{2}/u.test(t)) return null;
    const norm = (x) => String(x || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    if (seriesTitle && norm(t) === norm(seriesTitle)) return null;
    return titleCaseShouting(t) || null;
  }
  // A separately filed TVMaze show only names this season when its own
  // premiere sits inside the season's air window - otherwise a namesake
  // would hijack the heading.
  function tvmazePartAccepted(show, episodes) {
    const premiered = Date.parse(show?.premiered || "");
    if (!Number.isFinite(premiered)) return false;
    const dates = (Array.isArray(episodes) ? episodes : [])
      .map((e) => Date.parse(e?.released || "")).filter(Number.isFinite);
    if (!dates.length) return false;
    const first = Math.min(...dates), last = Math.max(...dates);
    return premiered >= first - 30 * 86400000 && premiered <= last + 30 * 86400000;
  }
  // Diagnostic (v1.8.64): a details payload's episode shape, one line.
  // His Stone Ocean page held six rows of a 38-episode season and the
  // only way to see that was to compare the page against the source by
  // hand; with this line the app log names the short list itself.
  // An episode with no season number must be placed, not parked. One
  // source knows seasons, another returns a flat list, and the merge
  // kept both: the flat ones landed in season 0, which nobody can see,
  // and a title whose real season had sixteen episodes rendered as a
  // season of one beside a season he was actually watching (his
  // Re: Zero screenshot, S3E16 above a "Season 3 · 1 episode" list).
  // Place them by episode-number adjacency first, then by the one
  // season that can hold them; never leave the bulk in the unknown
  // bucket, and report it when it cannot be resolved.
  function assignUnnumberedSeasons(episodes, opts = {}) {
    // Numbers out, whatever came in: a string season is the same season,
    // and every consumer downstream compares numerically.
    const list = Array.isArray(episodes)
      ? episodes.map((e) => ({ ...e, season: Number(e?.season) || 0,
          episode: Number(e?.episode) || 0 }))
      : [];
    if (!list.length) return { episodes: list, moved: 0, remaining: 0 };
    const numbered = list.filter((e) => +e?.season >= 1);
    let loose = list.filter((e) => !(+e?.season >= 1));
    if (!loose.length) return { episodes: list, moved: 0, remaining: 0 };
    const seasons = [...new Set(numbered.map((e) => +e.season))].sort((a, b) => a - b);
    const has = new Map(seasons.map((sv) => [sv, new Set(
      numbered.filter((e) => +e.season === sv).map((e) => +e.episode))]));
    let moved = 0;
    const looseAtStart = loose.length;
    const tally = new Map(); // `${rule}:${season}` -> count
    // A loose list longer than every numbered season, sharing numbers
    // with one, is not a straggler set: it is a second list filed under
    // the same entry. Yani Neko's Cinemeta entry keeps the 24 mini
    // episodes in season 0 and the 12 television episodes in season 1;
    // chaining the minis in wrote a mini title on every episode card of
    // the series. Those rows stay where the source put them (specials),
    // and the work's own season keeps its own names.
    const biggestSeason = Math.max(0, ...[...has.values()].map((set) => set.size));
    const named = new Map(numbered.map((e) => [`${+e.season}:${+e.episode}`,
      String(e?.name || "").trim().toLowerCase()]));
    let overlap = 0;
    let differing = 0;
    for (const e of loose) {
      for (const sv of seasons) {
        if (!has.get(sv).has(+e.episode)) continue;
        overlap++;
        const mine = String(e?.name || "").trim().toLowerCase();
        const theirs = named.get(`${sv}:${+e.episode}`) || "";
        if (mine && theirs && mine !== theirs) differing++;
        break;
      }
    }
    const separateList = seasons.length > 0 && loose.length > biggestSeason
      && differing >= 2 && differing * 2 > overlap;
    // 1) adjacency: an episode that sits next to a known number in
    // exactly one season belongs to that season.
    for (let pass = 0; pass < 8 && !separateList && loose.length; pass++) {
      const still = [];
      for (const e of loose) {
        const n = +e.episode;
        const fits = seasons.filter((sv) => has.get(sv).has(n - 1)
          || has.get(sv).has(n + 1));
        if (fits.length === 1) {
          e.season = fits[0]; has.get(fits[0]).add(n); moved++;
          const k = `adjacency:${fits[0]}`;
          tally.set(k, (tally.get(k) || 0) + 1);
        } else still.push(e);
      }
      if (still.length === loose.length) break;
      loose = still;
    }
    // 2) what is left belongs to the season that can hold it: the one
    // he is on, else the shortest numbered season (the one a flat list
    // is almost always describing).
    // Season 0 is two different things: specials the source really
    // filed as 0, and episodes whose season never arrived. A handful
    // beside a full season list is specials (Jujutsu Kaisen: 7 of 67);
    // the bulk of the list is a merge failure (Re: Zero: 16 of 41).
    // Judged on what arrived loose, not on what adjacency has already
    // placed: a flat season that adjacency half-fixed is still a merge
    // failure, and must not be left half-hidden.
    const smallMinority = looseAtStart * 3 < list.length;
    if (!separateList && loose.length && seasons.length && !smallMinority) {
      const counts = new Map(seasons.map((sv) => [sv, has.get(sv).size]));
      const target = Number(opts.currentSeason) >= 1 && counts.has(+opts.currentSeason)
        ? +opts.currentSeason
        : [...counts.entries()].sort((a, b) => a[1] - b[1])[0][0];
      for (const e of loose) {
        e.season = target; moved++;
        const k = `shortest-season:${target}`;
        tally.set(k, (tally.get(k) || 0) + 1);
      }
      loose = [];
    }
    // Placement can collide with a row that already carried a season
    // (a flat list repeating 1..16 beside a numbered 16). One row per
    // season:episode, and the numbered copy keeps its fields.
    const byKey = new Map();
    for (const e of list) {
      const k = `${+e.season || 0}:${+e.episode || 0}`;
      const prev = byKey.get(k);
      if (!prev) { byKey.set(k, e); continue; }
      const win = (+prev.season >= 1) ? prev : e;
      const lose = win === prev ? e : prev;
      const merged = { ...lose, ...win };
      for (const f of ["name", "overview", "thumbnail_url", "released", "rating", "runtime"])
        if (merged[f] == null || merged[f] === "") merged[f] = lose[f] ?? win[f];
      byKey.set(k, merged);
    }
    return {
      episodes: [...byKey.values()].sort((a, b) => (+a.season || 0) - (+b.season || 0)
        || (+a.episode || 0) - (+b.episode || 0)),
      moved,
      remaining: loose.length,
      // What was inferred and from what: an inferred season is a guess
      // by design, and this line is how a wrong one is seen in the log
      // instead of being reported back as a bad screen.
      log: [...tally.entries()].sort().map(([k, n]) => {
        const [rule, season] = k.split(":");
        return `${rule}=${n}->${season}`;
      }).join(" "),
    };
  }
  // The unknown bucket must never hold most of the episodes: when it
  // does, that is a merge failure, and it says so in one line.
  function unassignedBulkLine(item) {
    const eps = Array.isArray(item?.episodes) ? item.episodes : [];
    if (!eps.length) return null;
    const loose = eps.filter((e) => !(+e?.season >= 1)).length;
    if (loose < 3 || loose * 2 < eps.length) return null;
    return `ep-season-bulk unassigned=${loose} of=${eps.length}`;
  }
  function episodeShapeLine(item) {
    const eps = Array.isArray(item?.episodes) ? item.episodes : [];
    if (!eps.length) return `details ${item?.id || "?"} episodes=0`;
    const by = new Map();
    for (const e of eps) {
      const season = +e?.season || 0;
      by.set(season, (by.get(season) || 0) + 1);
    }
    const parts = [...by.entries()].sort((a, b) => a[0] - b[0])
      .map(([season, n]) => `S${season}:${n}`).join(" ");
    return `details ${item?.id || "?"} episodes=${eps.length} ${parts}`;
  }
  function overviewPlan(text, limit = 360) {
    const clean = String(text || "").replace(/\s+/g, " ").trim();
    if (clean.length <= limit) return { text: clean, collapsed: clean, needsToggle: false };
    const cut = clean.slice(0, limit);
    const at = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf(" "));
    return { text: clean, collapsed: cut.slice(0, at > 180 ? at + 1 : limit).trim() + "…",
      needsToggle: true };
  }


  /* ---- v1.8.37 dub / subtitle / episode-art helpers (pure) ---- */
  // Automatic subtitles follow the user's own choice exactly:
  // "off" stays off, the chosen language auto-loads when a real
  // hit exists, and a missing chosen language never silently
  // substitutes another one (the panel still offers what exists).
  function autoSubtitleLang(choice, hits) {
    const want = String(choice || "ar").toLowerCase();
    if (!want || want === "off") return null;
    return hits && Array.isArray(hits[want]) && hits[want].length
      ? want : null;
  }
  // Anime embed URLs name their audio variant in the path
  // (…/stream/mal/9253/5/dub, …/stream/s-2/123/sub). The direct
  // CDN stream extraction returns carries no such marker, so the
  // kind must be read from the embed before it is lost. HiAnime's
  // dub servers are the English dub; an unknown host's bare /dub
  // only proves "a dub", so the provider's language decides.
  function dubKindFromEmbedUrl(url, sourceLang) {
    let path = "";
    try { const u = new URL(String(url || ""));
      path = (u.hostname + u.pathname + u.search + u.hash).toLowerCase();
    } catch { path = String(url || "").toLowerCase(); }
    const seg = path.split(/[^a-z0-9]+/).filter(Boolean);
    if (!seg.includes("dub") && !seg.includes("dubbed")) return null;
    if (/zokoanime|megaplay|hianime/.test(path)) return "en";
    const lang = String(sourceLang || "").toLowerCase();
    return lang && lang !== "original" ? lang : "en";
  }
  // Cinemeta episode rows for an AniList work (resolved IMDb id):
  // a single-cour AniList list maps onto the Cinemeta season whose
  // premiere year or episode count matches, mirroring the TVMaze
  // guard — no match stays honest-empty instead of wrong stills.
  function cinemetaEpisodeRows(episodes, item = {}) {
    const rows = (Array.isArray(episodes) ? episodes : [])
      .filter((e) => +e?.episode >= 1 && +e?.season >= 1);
    if (!rows.length) return [];
    const seasons = [...new Set(rows.map((e) => +e.season))];
    const single = [...new Set((item.episodes || [])
      .map((e) => +e.season))].length === 1;
    let mapSeason = null, offset = 0;
    // Split-cour entry (v1.8.38): "Season 3 Part 2" rows are
    // S3E13..E22 renumbered 1..10. The old year match found
    // season 3 and mapped episodes 1..22 onto the part's
    // 1..10, so Part 1 titles/stills labelled Part 2 rows.
    const partMap = single ? seasonPartMapping(rows, item) : null;
    if (partMap) { mapSeason = partMap.season; offset = partMap.offset; }
    else if (single && seasons.length > 1) {
      const wantYear = parseInt(String(item.year || "").slice(0, 4), 10);
      const wantCount = (item.episodes || []).length;
      mapSeason = seasons.find((s) => rows.some((e) => +e.season === s
          && parseInt(String(e.released || "").slice(0, 4), 10) === wantYear))
        || seasons.find((s) => rows.filter((e) => +e.season === s).length
            === wantCount)
        || null;
      if (!mapSeason) return [];
    } else if (single && seasons.length === 1) mapSeason = seasons[0];
    const wantCount = (item.episodes || []).length;
    return rows
      .filter((e) => (mapSeason == null || +e.season === mapSeason)
        && +e.episode > offset
        && (!offset || !wantCount || +e.episode <= offset + wantCount))
      .map((e) => ({ season: mapSeason == null ? +e.season : 1,
        episode: +e.episode - offset,
        name: e.name && !genericEpisodeName(e.name, +e.episode)
          ? e.name : null,
        overview: e.overview || null,
        thumbnail_url: e.thumbnail_url || null,
        released: e.released || null,
        rating: +e.rating > 0 ? +e.rating : null }));
  }

  /* ---- v1.8.23 UI report helpers (pure) ---- */
  // First-run welcome shows only for a genuinely fresh install:
  // an existing settings blob means an existing user, who must
  // never be nagged with onboarding after an update.
  function shouldShowWelcome(input) {
    const o = input || {};
    if (o.onboarded) return false;
    // A blob that explicitly carries onboarded:false means the
    // welcome was shown but never completed (language picked, or
    // Google sign-in cancelled) — show it again. A blob without
    // the key is a pre-welcome existing user: never nag them.
    if (o.onboardedKnown) return true;
    return !o.hadSettings;
  }
  // Runtime in the UI language: Arabic users saw raw "24 min"
  // inside an otherwise Arabic meta line (UI report 2026-12-16).
  function runtimeLabelFor(minutes, lang) {
    const m = Math.round(Number(minutes));
    if (!Number.isFinite(m) || m <= 0) return null;
    if (lang === "ar") {
      if (m < 60) return m + " دقيقة";
      const h = Math.floor(m / 60), r = m % 60;
      return r ? h + " س " + r + " د" : h + " س";
    }
    if (m < 60) return m + " min";
    const h = Math.floor(m / 60), r = m % 60;
    return r ? h + "h " + r + "m" : h + "h";
  }

  // ---------- history identity, cleanup and resume points ----------
  // History identity is the title (IMDb id when present) + episode, never the
  // server/source that happened to play it. Legacy entries may carry the same
  // episode in different label formats ("S1 E1", "S1E1", "1x01") or an id
  // with extra decoration, so both parts are normalized before comparing.
  function normalizeHistoryId(id) {
    const s = String(id || "").trim().toLowerCase();
    const m = s.match(/tt\d+/);
    return m ? m[0] : s;
  }

  function normalizeEpisodeLabel(label) {
    const s = String(label || "").trim();
    if (!s) return "";
    const m = s.match(/s(?:eason)?\s*(\d+)\D{0,12}e(?:pisode)?\s*(\d+)/i) || s.match(/^(\d+)\s*x\s*(\d+)$/i);
    return m ? `S${parseInt(m[1], 10)} E${parseInt(m[2], 10)}` : s.toLowerCase();
  }

  function historyKeyOf(id, episodeLabel) {
    return `${normalizeHistoryId(id)}|${normalizeEpisodeLabel(episodeLabel)}`;
  }

  // One entry per title+episode, newest wins; an unlabeled entry for a series
  // that has episode entries is a leftover from a server attempt, not a watch.
  function dedupeHistory(list) {
    const valid = (Array.isArray(list) ? list : []).filter((h) => h?.item?.id);
    const labeled = new Set(valid.filter((h) => normalizeEpisodeLabel(h.item.episode_label))
      .map((h) => normalizeHistoryId(h.item.id)));
    const best = new Map();
    for (const h of valid) {
      const id = normalizeHistoryId(h.item.id), ep = normalizeEpisodeLabel(h.item.episode_label);
      if (!ep && labeled.has(id)) continue;
      const k = `${id}|${ep}`, prev = best.get(k);
      if (!prev || (h.at || 0) > (prev.at || 0)) best.set(k, h);
    }
    return [...best.values()].sort((a, b) => (b.at || 0) - (a.at || 0));
  }

  // A position below this is noise from a mis-click, not a place to resume.
  const RESUME_MIN_SEC = 5;
  // Within this of the end, or this fraction of the runtime, counts as finished.
  const FINISHED_TAIL_SEC = 20;
  const FINISHED_RATIO = 0.97;

  function isFinishedProgress(pos, dur) {
    const p = Number(pos), d = Number(dur);
    return Number.isFinite(p) && d > 0 && (p > d - FINISHED_TAIL_SEC || p / d > FINISHED_RATIO);
  }

  function shouldStoreResume(pos, dur) {
    const p = Number(pos);
    if (!Number.isFinite(p) || p < RESUME_MIN_SEC) return false;
    return !isFinishedProgress(p, dur);
  }

  // ---------- audio (dub) detection ----------
  // What audio a found stream actually carries, from its labels. Explicit dub
  // markers only: Arabic sites mostly serve مترجم (subtitled, original audio),
  // which must never read as a dub.
  function audioKindOf(c, langs) {
    // v1.8.152: a dub is claimed only when the label says dub. A bare
    // language name is not a dub, a provider's declared audioLang alone
    // is not a dub, and a label that says subbed is never one - the
    // old first line returned audioLang before any of that was read,
    // which is how a title with no Arabic dub at all reported one.
    const early = `${c?.name || ""} ${c?.title || ""} ${c?.label || ""} ${c?.source || ""}`
      .toLowerCase()
      // A dub marker inside the URL counts too: providers put it in the
      // path, and dropping it would lose real dubs.
      + " " + decodeURIComponent(String(c?.rawUrl || c?.url || "")).toLowerCase()
        .replace(/https?:\/\/[^/]+/, " ").replace(/[^a-z\u0600-\u06FF]+/g, " ");
    const saysDub = /مدبلج|دبلجة|دبلجه|\bdub\b|dubbed|doblaje|doblado|dublado|dublaj|дубляж|吹替|더빙|พากย์|szinkron|dabing|lektor|doubl\u00e9|\bvf\b|озвучка|מדובב|دوبله/.test(early);
    const saysSub = /مترجم|\bsubbed\b|\bsubs?\b|subtitle/.test(early) && !saysDub;
    if (saysSub) return "original"; // a subtitle track is never audio
    if (!saysDub) return "original"; // nothing in the label claims audio
    if (c?.audioLang && c.audioLang !== "original") return c.audioLang;
    const txt = `${c?.name || ""} ${c?.title || ""} ${c?.label || ""} ${c?.source || ""} ${c?.quality || ""}`.toLowerCase();
    const urlTxt = decodeURIComponent(String(c?.rawUrl || c?.url || "")).toLowerCase()
      .replace(/https?:\/\/[^/]+/, " ").replace(/[^a-z\u0600-\u06FF]+/g, " ");
    const all = `${txt} ${urlTxt}`;
    const subOnly = /مترجم|\bsubbed\b|subtitle|\bsub\b/.test(txt) && !/مدبلج|دبلجة|dub/.test(txt);
    // Standalone native dub words are unambiguous on their own.
    const nativeDub = [[/مدبلج|دبلجة|دبلجه/,"ar"],[/دوبله/,"fa"],[/מדובב/,"he"],
      [/dublado|dublada/,"pt"],[/doblado|doblada/,"es"],[/doublé|doublage|\bvf\b/,"fr"],
      [/dublaj/,"tr"],[/吹替/,"ja"],[/더빙/,"ko"],[/พากย์/,"th"],[/szinkron/,"hu"],
      [/dabing/,"cs"],[/lektor/,"pl"],[/thuyết minh/,"vi"],[/sincronizat/,"ro"],
      [/дубльован/,"uk"],[/озвучка|озвучено|дубляж/,"ru"]];
    for (const [re, code] of nativeDub) if (re.test(all)) return code;
    const dubWord = "dub|dubbed|audio|voice|voiced|دبلجة|مدبلج|dublado|dublaj|дубляж|吹替|더빙|พากย์|szinkron|dabing|lektor|doblado|doublé|озвучка";
    for (const [code,, ,kw] of (langs || [])) {
      const re = new RegExp(`(${kw})[^\\n]{0,24}(${dubWord})|(${dubWord})[^\\n]{0,24}(${kw})`,"i");
      if (re.test(all)) return code;
    }
    // Flag markers in addon stream titles.
    const flags = {"🇸🇦":"ar","🇪🇬":"ar","🇬🇧":"en","🇺🇸":"en","🇫🇷":"fr","🇪🇸":"es","🇩🇪":"de","🇮🇹":"it","🇵🇹":"pt","🇧🇷":"pt","🇷🇺":"ru","🇹🇷":"tr","🇮🇷":"fa","🇮🇳":"hi","🇯🇵":"ja","🇰🇷":"ko","🇨🇳":"zh"};
    if (/dub|audio|مدبلج/.test(all))
      for (const [flag, code] of Object.entries(flags)) if (all.includes(flag)) return code;
    if (!subOnly && /\bdub(bed)?\b|dual[\s-]*audio/.test(all))
      return c?.sourceLang && c.sourceLang !== "original" ? c.sourceLang : "en";
    return "original";
  }

  function dubMatches(c, lang, langs) {
    return !!lang && audioKindOf(c, langs) === lang;
  }

  // Real audio options for this title: only kinds present among the found
  // streams, with how many servers carry each. Original audio first, then the
  // most common.
  function availableAudioKinds(candidates, langs) {
    const map = new Map();
    (candidates || []).forEach((c, i) => {
      const kind = audioKindOf(c, langs);
      if (!map.has(kind)) map.set(kind, { kind, count: 0, idx: i });
      map.get(kind).count++;
    });
    return [...map.values()].sort((a, b) =>
      (a.kind !== "original") - (b.kind !== "original") || b.count - a.count);
  }

  // ---- v1.8.51: what the stream actually is ----
  // His question was whether a provider gives original audio or a
  // translation, and the answer was measurable: read the moov of the
  // file itself instead of trusting a page label. Verified on two live
  // films on 2026-12-18 - Akwam's Up and Aflaam's The Bourne
  // Supremacy both carry tracks ['und', 'eng'], i.e. English original
  // audio, while Akwam's watch page carries no label at all and
  // Aflaam's page says مترجم. So the file is the evidence and the
  // label is only a hint.
  // This is the parser half: walk the ISO-BMFF boxes, find each trak's
  // handler type and its mdhd language. Pure, bounded, no network.
  function mp4TrackLangs(bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const readType = (o) => String.fromCharCode(u8[o], u8[o + 1], u8[o + 2], u8[o + 3]);
    const boxes = (start, end) => {
      const out = [];
      let p = start;
      while (p + 8 <= end) {
        let size = dv.getUint32(p);
        const type = readType(p + 4);
        let head = 8;
        if (size === 1) { // 64-bit size
          if (p + 16 > end) break;
          size = Number(dv.getBigUint64(p + 8));
          head = 16;
        } else if (size === 0) {
          size = end - p; // to the end of the file
        }
        if (size < head) break;
        // A box bigger than what we fetched (a moov with many tracks
        // can exceed a 512KB window) is still walked as far as the
        // bytes go: a partial moov still carries the early traks.
        const stop = Math.min(p + size, end);
        out.push({ type, start: p + head, end: stop });
        p += size;
      }
      return out;
    };
    const langOf = (mdhd) => {
      const ver = u8[mdhd.start];
      const off = mdhd.start + (ver === 0 ? 20 : 32);
      if (off + 2 > mdhd.end) return "";
      const v = (u8[off] << 8) | u8[off + 1];
      if (!v || v === 0x7fff) return "und";
      return String.fromCharCode(((v >> 10) & 0x1f) + 0x60,
        ((v >> 5) & 0x1f) + 0x60, (v & 0x1f) + 0x60);
    };
    const tracks = [];
    const moov = boxes(0, u8.byteLength).find((b) => b.type === "moov");
    if (!moov) return tracks;
    for (const trak of boxes(moov.start, moov.end).filter((b) => b.type === "trak")) {
      let handler = "", lang = "";
      for (const mdia of boxes(trak.start, trak.end).filter((b) => b.type === "mdia")) {
        for (const child of boxes(mdia.start, mdia.end)) {
          if (child.type === "mdhd") lang = langOf(child);
          if (child.type === "hdlr" && child.start + 12 <= child.end)
            handler = readType(child.start + 8); // after version+flags+pre_defined
        }
      }
      tracks.push({ handler, lang: lang || "und" });
    }
    return tracks;
  }
  // v1.8.59: the probe measures a length only for an HLS playlist; a
  // direct .mp4 answers with bytes and no duration, which made the
  // wrong-work gate a no-op on exactly the files it was written for
  // (his 494-second trailer for a 103-minute film). The moov header
  // carries the real length: mvhd's timescale and duration. Same box
  // walk as the audio-track reader, so a partial moov is read as far
  // as the bytes go. A fragmented file (mvhd duration 0) or a file
  // whose index is not in the window stays 0 = "not known", never a
  // guessed length.
  // v1.8.67: the same parse as mp4DurationSeconds, but it reports what
  // it actually read (timescale, raw duration, where the mvhd sat, and
  // the top-level box order) so a suspicious length can be explained
  // from the log instead of guessed at.
  function mp4MvhdInfo(bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
    if (u8.byteLength < 32) return null;
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const readType = (o) => String.fromCharCode(u8[o], u8[o + 1], u8[o + 2], u8[o + 3]);
    const boxes = (start, end) => {
      const out = [];
      let p = start;
      while (p + 8 <= end) {
        let size = dv.getUint32(p);
        const type = readType(p + 4);
        let head = 8;
        if (size === 1) {
          if (p + 16 > end) break;
          size = Number(dv.getBigUint64(p + 8));
          head = 16;
        } else if (size === 0) {
          size = end - p;
        }
        if (size < head) break;
        out.push({ type, start: p + head, end: Math.min(p + size, end) });
        p += size;
      }
      return out;
    };
    const top = boxes(0, u8.byteLength);
    const moov = top.find((b) => b.type === "moov");
    if (!moov) return { moovAt: -1, timescale: 0, duration: 0, at: -1,
      boxes: top.slice(0, 6).map((b) => b.type) };
    const mvhd = boxes(moov.start, moov.end).find((b) => b.type === "mvhd");
    if (!mvhd) return { moovAt: moov.start - 8, timescale: 0, duration: 0,
      at: -1, boxes: top.slice(0, 6).map((b) => b.type) };
    const ver = u8[mvhd.start];
    let timescale = 0, duration = 0;
    if (ver === 1) {
      timescale = dv.getUint32(mvhd.start + 20);
      duration = Number(dv.getBigUint64(mvhd.start + 24));
    } else {
      timescale = dv.getUint32(mvhd.start + 12);
      duration = dv.getUint32(mvhd.start + 16);
    }
    return { moovAt: moov.start - 8, timescale, duration, at: mvhd.start,
      boxes: top.slice(0, 6).map((b) => b.type) };
  }
  function mp4DurationSeconds(bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
    if (u8.byteLength < 32) return 0;
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const readType = (o) => String.fromCharCode(u8[o], u8[o + 1], u8[o + 2], u8[o + 3]);
    const boxes = (start, end) => {
      const out = [];
      let p = start;
      while (p + 8 <= end) {
        let size = dv.getUint32(p);
        const type = readType(p + 4);
        let head = 8;
        if (size === 1) {
          if (p + 16 > end) break;
          size = Number(dv.getBigUint64(p + 8));
          head = 16;
        } else if (size === 0) {
          size = end - p;
        }
        if (size < head) break;
        out.push({ type, start: p + head, end: Math.min(p + size, end) });
        p += size;
      }
      return out;
    };
    const moov = boxes(0, u8.byteLength).find((b) => b.type === "moov");
    if (!moov) return 0;
    const mvhd = boxes(moov.start, moov.end).find((b) => b.type === "mvhd");
    if (!mvhd) return 0;
    const ver = u8[mvhd.start];
    let timescale = 0, duration = 0;
    if (ver === 1) {
      if (mvhd.start + 32 > mvhd.end) return 0;
      timescale = dv.getUint32(mvhd.start + 20);
      duration = Number(dv.getBigUint64(mvhd.start + 24));
    } else {
      if (mvhd.start + 20 > mvhd.end) return 0;
      timescale = dv.getUint32(mvhd.start + 12);
      duration = dv.getUint32(mvhd.start + 16);
    }
    if (!timescale || !duration || duration === 0xffffffff) return 0;
    const sec = duration / timescale;
    return Number.isFinite(sec) && sec > 0 ? Math.round(sec) : 0;
  }
  // ISO-639-2 (what mdhd stores) to the two-letter codes the app uses
  // everywhere else. "und" is what a track says when nobody set a
  // language: not a claim, so it is dropped.
  const AUDIO_LANG_ALIASES = {
    eng: "en", ara: "ar", fre: "fr", fra: "fr", spa: "es", ger: "de",
    deu: "de", ita: "it", por: "pt", rus: "ru", tur: "tr", hin: "hi",
    urd: "ur", per: "fa", fas: "fa", jpn: "ja", kor: "ko", chi: "zh",
    zho: "zh", nld: "nl", dut: "nl", pol: "pl", swe: "sv", dan: "da",
    nor: "no", fin: "fi", cze: "cs", ces: "cs", hun: "hu", rum: "ro",
    ron: "ro", gre: "el", ell: "el", heb: "he", ind: "id", may: "ms",
    msa: "ms", tha: "th", vie: "vi", ukr: "uk", fil: "fil", tgl: "fil",
  };
  const AUDIO_LANG_NAMES = { english: "en", arabic: "ar",
    japanese: "ja", french: "fr", spanish: "es", german: "de",
    italian: "it", portuguese: "pt", russian: "ru", turkish: "tr",
    hindi: "hi", urdu: "ur", persian: "fa", korean: "ko",
    chinese: "zh", dutch: "nl", polish: "pl" };
  function audioLangCode(code) {
    // v1.8.127: HLS renditions name "en-US" / "English" /
    // "Japanese"; returning "" broke panel dedupe and showed
    // duplicate dub rows.
    const c = String(code || "").trim().toLowerCase();
    if (!c || c === "und" || c === "unk") return "";
    if (AUDIO_LANG_NAMES[c]) return AUDIO_LANG_NAMES[c];
    const head = c.split(/[-_]/)[0];
    return AUDIO_LANG_ALIASES[head] || (head.length === 2 ? head : "");
  }
  // The audio languages a file really carries, with the video tracks
  // dropped. An empty list means "not known yet", never "no audio".
  function audioLangsOfTracks(tracks) {
    return [...new Set((Array.isArray(tracks) ? tracks : [])
      .filter((t) => t && t.handler === "soun")
      .map((t) => String(t.lang || "und").toLowerCase()))];
  }
  // ---- v1.8.47: start fast, then climb ----
  // What the first frame costs is one fragment: at 3 Mbps a 1080p 10s
  // segment (5.07MB) is 16.7s, a 480p one (906KB) is 2.8s. hls.js seeds
  // its bandwidth estimate from abrEwmaDefaultEstimate and picks the
  // starting rendition from it, so the seed is the lever - seed it with
  // what fits the start budget and the player opens on a rendition whose
  // first fragment lands inside that budget, then the real measurement
  // replaces the seed. A line measured fast enough for the top rendition
  // seeds above it and starts there, so a fast line is never made worse.
  // v1.8.68: what to seed the auto start pick with. The remembered value
  // is a MEASUREMENT of the line, never a seed itself: a 9-13Mbps line
  // measured 11Mbps, and seeding that picks the 9-13Mbps rendition whose
  // fragments are 10-17MB - at 11Mbps a 17MB fragment still takes 15s to
  // arrive, which is exactly the wait he is complaining about. One
  // fragment is the cost of the first frame and fragment size scales with
  // bitrate, so start at a quarter of the measured line: on his line that
  // is 2.5-2.75Mbps, roughly a 3MB fragment, about 2.5s. The climb takes
  // it up once the buffer proves the line. Returns 0 when nothing has been
  // measured, so the caller can fall back to its own default.
  // v1.8.72: the seed needs a HISTORY, not one number. His 1.8.70 log
  // seeded every play at 400kbps - the clamp floor - while the fragments
  // it loaded measured 2689, 9668 and 7092kbps, because the one writer
  // that could run without fragment stats stored the seed itself and
  // wrote the floor back for the next play. A single low or missing
  // sample can no longer pin the next play to the floor: the seed is the
  // median of the recent samples, so one bad reading is outvoted.
  const BW_SAMPLES_MAX = 5;
  const BW_SAMPLE_MIN_BPS = 100000;
  const BW_SAMPLE_MAX_BPS = 200000000;
  function bwSamplePush(list, bps, at, opts = {}) {
    const v = Math.round(Number(bps) || 0);
    const when = Number(at) || 0;
    const lo = Number(opts.minBps) > 0 ? Number(opts.minBps) : BW_SAMPLE_MIN_BPS;
    const hi = Number(opts.maxBps) > 0 ? Number(opts.maxBps) : BW_SAMPLE_MAX_BPS;
    const keep = Number(opts.keep) > 0 ? Number(opts.keep) : BW_SAMPLES_MAX;
    const windowMs = Number(opts.windowMs) > 0 ? Number(opts.windowMs)
      : 6 * 3600 * 1000;
    const prev = (Array.isArray(list) ? list : [])
      .filter((s) => s && Number(s.bps) > 0
        && when - (Number(s.at) || 0) <= windowMs);
    if (!(v >= lo && v <= hi)) return prev;
    prev.push({ bps: v, at: when });
    return prev.slice(-keep);
  }
  function bwSampleMedian(list) {
    const vals = (Array.isArray(list) ? list : [])
      .map((s) => Number(s?.bps) || 0).filter((v) => v > 0)
      .sort((a, b) => a - b);
    if (!vals.length) return 0;
    const mid = vals.length >> 1;
    return vals.length % 2 ? vals[mid]
      : Math.round((vals[mid - 1] + vals[mid]) / 2);
  }
  // The lane belongs to the title, not to the button that was pressed.
  // A title that has episodes plays an episode; a film plays as a film.
  // His 1.8.144 log: the home hero's Play sent a series down the film
  // lane with ep=-, hunted film servers for it, and ended in
  // could-not-play while the anime providers that did answer were found
  // 100ms earlier and never tried. Pure, so every entry point (hero,
  // card, detail, deep link) gets the same answer and a test can hold it.
  function laneEpisode(item, episode, opts = {}) {
    if (episode) return episode;
    const eps = (Array.isArray(item?.episodes) ? item.episodes : [])
      .filter((e) => e && Number.isFinite(+e.episode));
    const looksSeries = item?.media_type === "series" || eps.length > 0
      || !!item?.episode_label;
    if (!looksSeries || !eps.length) return null;
    const want = opts.want || null;
    const hit = want && eps.find((e) => +e.season === want.season
      && +e.episode === want.episode);
    // Play opens the work, not its special: season-0/E0 rows are
    // only the pick when no regular episode exists (EP-A04).
    const regular = eps.filter((e) => +e.season >= 1 && +e.episode >= 1);
    const pool = regular.length ? regular : eps;
    const pick = hit || pool.slice().sort((a, b) =>
      ((+a.season || 0) - (+b.season || 0))
      || ((+a.episode || 0) - (+b.episode || 0)))[0];
    return { ...pick, label: `S${pick.season} E${pick.episode}` };
  }
  function startSeedBps(measuredBps, opts = {}) {
    const bw = Number(measuredBps) || 0;
    if (!(bw > 0)) return 0;
    // v1.8.83 (D8): a divisor of 4 and a 400kbps floor seeded a measured
    // 2Mbps line at 477kbps - under the 480p rung - so Auto opened at 176p
    // and looked awful. A measured line is a floor on what it can carry,
    // so the seed keeps 33% headroom, not 75%, and never starts under
    // 700kbps; a weak (playlist) sample is divided wider at the call site.
    const div = Number(opts.divisor) > 0 ? Number(opts.divisor) : 1.5;
    // v1.8.85: the floor must never seed ABOVE the measurement itself.
    // His 2026-12-18 log measured 346kbps (weak playlist samples) and
    // the 600kbps weak-pool floor seeded 600kbps anyway, so the first
    // fragment was sized for a line nearly twice as fast as the one
    // measured. The floor still lifts a healthy measurement off the
    // bottom rung; it just cannot invent bandwidth.
    const lo = Math.min(bw,
      Number(opts.minBps) > 0 ? Number(opts.minBps) : 700000);
    const hi = Number(opts.maxBps) > 0 ? Number(opts.maxBps) : 4000000;
    return Math.round(Math.max(lo, Math.min(hi, bw / div)));
  }
  function startBudgetEstimate(bwBps, opts = {}) {
    const bw = Number(bwBps) || 0;
    const fragSec = Number(opts.fragSec) > 0 ? Number(opts.fragSec) : 6;
    const budgetSec = Number(opts.budgetSec) > 0 ? Number(opts.budgetSec) : 2;
    if (!bw) {
      const down = Number(opts.downlinkMbps) || 0;
      // One default, one place: navigator.connection.downlink when
      // present (capped), else 500kbps. Never an 800kbps literal.
      return down > 0 ? Math.max(250000, Math.min(4000000, Math.round(down * 1000000 / 1.5))) : 500000;
    }
    const target = bw * (budgetSec / fragSec);
    // hls.js compares the estimate against bitrate * abrBandWidthFactor
    // (0.8 by default), so divide it back out to land on the intended level.
    const factor = Number(opts.factor) > 0 ? Number(opts.factor) : 0.8;
    return Math.max(250000, Math.min(8000000, Math.round(target / factor)));
  }
  // The rendition to jump to once the line has actually been measured:
  // the highest one the measurement supports with headroom.
  // v1.8.68: which rendition auto mode starts on. The highest one the
  // seed can pay for at the ABR safety factor, else the lowest rendition
  // rather than the top: his 1080p start on a 519kbps line is what this
  // exists to prevent. Pure so it can be tested without a player.
  function startLevelPick(levels, seedBps, factor = 0.8) {
    const list = Array.isArray(levels) ? levels : [];
    if (!list.length) return -1;
    const pick = climbLevel(list, seedBps, factor);
    return pick >= 0 ? pick : 0;
  }
  // v1.8.85: a pinned quality is a ceiling, not the start level. His
  // 2026-12-18 log pinned 1080p (settings.quality) on a line measured
  // at 346kbps: the first fragment was 1778KB, ttff was 37543ms and
  // rebuffering totalled 22771ms. Auto already starts on the rendition
  // the seed pays for and climbs; a pin now does the same under its
  // ceiling (hls.js autoLevelCapping), so the first frame is fast and
  // ABR still reaches the pinned height when the line can carry it.
  // Returns { pinned, start } level indexes, -1 when nothing matches.
  function pinnedStartLevel(levels, wantHeight, seedBps, factor = 0.8) {
    const list = Array.isArray(levels) ? levels : [];
    const want = Number(wantHeight) || 0;
    if (!list.length || !want) return { pinned: -1, start: -1 };
    let pinned = -1;
    list.forEach((l, i) => {
      if (!l?.height || l.height > want) return;
      if (pinned < 0 || l.height > list[pinned].height
          || (l.height === list[pinned].height
            && (l.bitrate || 0) > (list[pinned].bitrate || 0)))
        pinned = i;
    });
    if (pinned < 0) return { pinned: -1, start: -1 };
    const under = list.filter((l) => l?.height && l.height <= want);
    const seed = Number(seedBps) || 0;
    let start = -1, startBr = 0;
    if (seed > 0) list.forEach((l, i) => {
      if (!l?.height || l.height > want) return;
      const br = Number(l.bitrate) || 0;
      if (br > seed * factor) return;
      if (start < 0 || br > startBr) { start = i; startBr = br; }
    });
    if (start < 0) {
      // Seed pays for none of them: the lowest rendition under the
      // ceiling, never the pinned top itself.
      start = list.indexOf(under.reduce((a, b) =>
        (Number(b.bitrate) || Infinity) < (Number(a.bitrate) || Infinity)
          ? b : a));
    }
    return { pinned, start };
  }
  // v1.8.85: whether a queued background prep may drain. The aged
  // override (v1.8.83 D1) existed so a prep parked by a dead player
  // shell still ran; his 2026-12-18 log shows it also firing every
  // ~5s DURING playback with no buffer cushion, starting provider
  // hunts that competed with the stream on a weak line (rebuffer
  // count=4 totalMs=22771 in the same window). Age may override a
  // missing cushion only when nothing is actually playing, and it
  // never overrides a hunt already in flight (two hunts at once is
  // the flood the queue exists to prevent).
  function prepDrainDecision(s = {}) {
    const inflight = Number(s.inflight) || 0;
    const cushion = !!s.cushion;
    const playing = !!s.playing;
    const aged = (Number(s.queuedAgeMs) || 0)
      >= (Number(s.maxWaitMs) > 0 ? Number(s.maxWaitMs) : 4000);
    // v1.8.132: aged prep for the title on screen drains even
    // behind a stale inflight tail when nothing is playing —
    // prepHitRate was 0 in his log because details prep queued
    // behind the previous title's hunt tail forever.
    if (aged && !playing) return "aged";
    if (inflight > 0) return "blocked-inflight";
    if (cushion) return aged ? "aged" : "drain";
    if (aged && !playing) return "aged";
    // v1.8.95: hard age cap during playback — cushion never forms
    // on a rebuffering weak line, so next-episode prep starved for
    // the whole film (repeated prep-drain-blocked in his log).
    // Drain after 60s unless a rebuffer just happened.
    const ageMs = Number(s.queuedAgeMs) || 0;
    const sinceRebuffer = Number(s.msSinceRebuffer);
    if (ageMs >= 60000 && (!Number.isFinite(sinceRebuffer)
        || sinceRebuffer >= 15000)) return "aged";
    return "blocked-cushion";
  }
  function climbLevel(levels, bwBps, factor = 0.8) {
    const list = Array.isArray(levels) ? levels : [];
    if (!list.length) return -1;
    const bw = Number(bwBps) || 0;
    if (!bw) return -1;
    let best = -1, bestBr = 0;
    list.forEach((l, i) => {
      const br = Number(l?.bitrate) || 0;
      if (!br || br > bw * factor) return;
      if (br > bestBr) { best = i; bestBr = br; }
    });
    return best;
  }
  // ---------- plugin site recovery (v1.8.4x) ----------
  // A .cs3 plugin is a zip of Android DEX. The site a plugin talks to
  // is a string literal inside that DEX, so the desktop can learn where
  // a repository entry really points without executing one instruction
  // of it: parse the archive, read the URL literals, and keep the host
  // that matches the plugin's own name. The archive is read in memory
  // and never written to disk; only the recovered host is stored.
  // Measured 2026-12-17 on the 179 extensions of the seeded starter
  // repositories: a site host is present in 173 of them, while only 81
  // had a domain recoverable from icon/description and 98 were guessed
  // as <slug>.com — dead for Akwam (akwam.com), 5TV (5tv.com),
  // CimaClub (cimaclub.com) and Carateen, where the DEX carried the
  // live site (akwam.ss, 5tv.rest, cimacub.com, carateen.tv).
  const PLUGIN_HOST_REJECT = [
    // file hosts the plugins use to serve episodes
    "gofile.io", "mega.nz", "4shared.com", "mediafire.com", "krakenfiles.com",
    "drive.google.com", "drive.usercontent.google.com", "pixeldrain.com",
    "mixdrop.co", "streamtape.com", "dood.", "upstream.to", "videa.hu",
    "lolololu.website", "ok.ru", "vk.com", "dailymotion.com", "vimeo.com",
    // code hosting, CDNs, libraries
    "github.com", "githubusercontent.com", "githubassets.com", "gitlab.com",
    "jsdelivr.net", "unpkg.com", "cdnjs.cloudflare.com", "cloudflare.com",
    "cloudfront.net", "bootstrapcdn.com", "fontawesome.com", "jquery.com",
    "googleapis.com", "gstatic.com", "google.com", "googletagmanager.com",
    "google-analytics.com", "doubleclick.net", "googlesyndication.com",
    "fonts.g", "schema.org", "w3.org", "apache.org", "json-schema.org",
    "kotlinlang.org", "jetbrains.com", "android.com", "androidx", "oracle.com",
    "square.github.io", "okhttp", "reactivex.io", "npmjs.com", "gradle.org",
    // social, chat, donations, analytics
    "youtube.com", "youtu.be", "ytimg.com", "facebook.com", "fbcdn.net",
    "instagram.com", "twitter.com", "x.com", "t.me", "telegram.org",
    "whatsapp.com", "discord.gg", "discord.com", "patreon.com", "paypal.com",
    "buymeacoffee.com", "ko-fi.com", "sentry.io", "bugsnag.com", "gravatar.com",
    "blogspot.com", "wordpress.com", "medium.com", "imgur.com", "cloudinary.com",
    "tmdb.org", "imdb.com", "anilist.co", "myanimelist.net",
    // ad networks the plugins reference
    "adsterra", "propellerads", "popads", "exoclick", "hilltopads", "mgid.com",
  ];
  function pluginHostRejected(host) {
    const h = String(host || "").toLowerCase().replace(/^www\./, "");
    if (!h || h.indexOf(".") < 0) return true;
    if (!/^[a-z0-9.\-]+$/.test(h)) return true;
    return PLUGIN_HOST_REJECT.some((r) => h === r || h.endsWith("." + r)
      || (r.endsWith(".") ? h.indexOf(r) >= 0 : h.indexOf(r) >= 0 && r.length > 6));
  }
  // Longest-common-subsequence ratio: "cimaclub" vs "cimacub" = 0.875,
  // "animerco" vs "animerco" = 1, "anime4up" vs "anime4up" = 1. Cheap
  // and bounded, and it is the signal that separates a plugin's own
  // site from the embed hosts it also carries.
  function pluginNameRatio(a, b) {
    const x = String(a || ""), y = String(b || "");
    if (!x || !y) return 0;
    if (x === y) return 1;
    const m = x.length, n = y.length;
    if (Math.min(m, n) / Math.max(m, n) < 0.5) return 0;
    let prev = new Array(n + 1).fill(0), cur = new Array(n + 1).fill(0);
    for (let i = 1; i <= m; i++) {
      for (let j = 1; j <= n; j++)
        cur[j] = x[i - 1] === y[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
      const t = prev; prev = cur; cur = t;
    }
    return prev[n] / Math.max(m, n);
  }
  const pluginSlug = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  // Every host a DEX mentions, with how often it mentions it.
  function pluginHostCandidates(blobs) {
    const counts = new Map();
    for (const bytes of blobs || []) {
      if (!bytes || !bytes.length) continue;
      let text = "";
      for (let i = 0; i < bytes.length; i += 0x8000)
        text += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      const re = /https?:\/\/([a-z0-9][a-z0-9.\-]{1,90}\.[a-z]{2,12})(?![a-z0-9.\-])/gi;
      let m;
      while ((m = re.exec(text))) {
        const host = m[1].toLowerCase().replace(/^www\./, "");
        if (pluginHostRejected(host)) continue;
        counts.set(host, (counts.get(host) || 0) + 1);
      }
    }
    return [...counts.entries()].map(([host, count]) => ({ host, count }));
  }
  // Choose the plugin's own site: a host whose name matches the plugin
  // wins; otherwise the most repeated accepted host (a site's own base
  // URL appears in the code more than a one-off embed link). Nothing is
  // chosen on a single mention with no name match.
  function pickPluginDomain(candidates, meta = {}) {
    const tokens = [meta.internalName, meta.name].map(pluginSlug).filter((t) => t.length >= 3);
    const iconHost = String(meta.iconUrl || "").toLowerCase().replace(/^https?:\/\//, "").split("/")[0];
    const text = String(meta.description || "").toLowerCase();
    let best = null;
    for (const c of candidates || []) {
      const labels = c.host.split(".").slice(0, -1);
      let name = 0;
      for (const t of tokens)
        for (const l of labels) {
          const r = pluginNameRatio(t, l);
          if (r > name) name = r;
        }
      const score = name * 100
        + (iconHost && c.host === iconHost ? 30 : 0)
        + (text.indexOf(c.host) >= 0 ? 15 : 0)
        + Math.min(c.count, 5);
      const row = { host: c.host, count: c.count, name, score };
      if (!best || row.score > best.score) best = row;
    }
    if (!best) return null;
    // One accepted host in the whole archive with nothing competing is
    // the site by elimination (a plugin that only ever names one URL);
    // a single mention among several is not evidence of anything.
    const confidence = best.name >= 0.72 ? "name"
      : (best.count >= 2 ? "frequent"
        : ((candidates || []).length === 1 ? "sole" : null));
    if (!confidence) return null;
    return { domain: best.host, confidence, score: Math.round(best.score) };
  }
  // Minimal ZIP reader: central directory -> entry bytes. Plugins are
  // small (16-190 KB measured) and never zip64.
  function zipDirectory(bytes) {
    if (!bytes || bytes.length < 22) return null;
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let eocd = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 66000); i--)
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) return null;
    const count = dv.getUint16(eocd + 10, true);
    let off = dv.getUint32(eocd + 16, true);
    const out = [];
    for (let i = 0; i < count && off + 46 <= bytes.length; i++) {
      if (dv.getUint32(off, true) !== 0x02014b50) break;
      const method = dv.getUint16(off + 10, true);
      const csize = dv.getUint32(off + 20, true);
      const nameLen = dv.getUint16(off + 28, true);
      const extraLen = dv.getUint16(off + 30, true);
      const commentLen = dv.getUint16(off + 32, true);
      const localOff = dv.getUint32(off + 42, true);
      const name = String.fromCharCode.apply(null, bytes.subarray(off + 46, off + 46 + nameLen));
      out.push({ name, method, csize, localOff });
      off += 46 + nameLen + extraLen + commentLen;
    }
    return out;
  }
  async function zipEntryBytes(bytes, entry) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (dv.getUint32(entry.localOff, true) !== 0x04034b50) return null;
    const nameLen = dv.getUint16(entry.localOff + 26, true);
    const extraLen = dv.getUint16(entry.localOff + 28, true);
    const start = entry.localOff + 30 + nameLen + extraLen;
    const raw = bytes.subarray(start, start + entry.csize);
    if (entry.method === 0) return raw;
    if (entry.method !== 8 || typeof DecompressionStream === "undefined") return null;
    try {
      const stream = new Blob([raw]).stream()
        .pipeThrough(new DecompressionStream("deflate-raw"));
      return new Uint8Array(await new Response(stream).arrayBuffer());
    } catch { return null; }
  }
  // Whole recovery from archive bytes: DEX entries only (a plugin's
  // resources are images and strings, never its site list).
  async function pluginDomainFromArchive(bytes, meta = {}) {
    const dir = zipDirectory(bytes);
    if (!dir) return null;
    const dex = dir.filter((e) => /(^|\/)classes\d*\.dex$/i.test(e.name)).slice(0, 4);
    if (!dex.length) return null;
    const blobs = [];
    for (const e of dex) {
      const b = await zipEntryBytes(bytes, e);
      if (b && b.length) blobs.push(b);
    }
    const candidates = pluginHostCandidates(blobs);
    const pick = pickPluginDomain(candidates, meta);
    if (!pick) return null;
    return { ...pick, candidates: candidates.sort((a, b) => b.count - a.count).slice(0, 5) };
  }

  // ---------- the pool grows itself (v1.8.53) ----------
  // A repository plugin proves itself the same way a person would: it
  // answers, it hands a playable stream, it does it again. Three wins
  // and its recovered site is promoted from "one more entry in a pool
  // of two hundred" to a source that ranks with the natives. Nothing
  // here is a guess about quality: the store only ever counts what
  // actually played.
  const PLUGIN_SPEC_VERSION = 1;
  const PLUGIN_WIN_THRESHOLD = 3;
  function recordPluginWin(store, internal, info = {}, opts = {}) {
    const key = String(internal || "").trim().toLowerCase();
    if (!key) return store;
    const now = opts.now ?? Date.now();
    const threshold = Number(opts.threshold) || PLUGIN_WIN_THRESHOLD;
    const prev = (store && store[key]) || {};
    const wins = (Number(prev.wins) || 0) + 1;
    const next = {
      v: PLUGIN_SPEC_VERSION,
      domain: info.domain || prev.domain || null,
      wins,
      promoted: wins >= threshold || !!prev.promoted,
      t: now,
    };
    const all = { ...(store || {}), [key]: next };
    // Bounded and self-cleaning, like every other store here: a source
    // that has not played for 90 days is not evidence of anything.
    const keys = Object.keys(all)
      .filter((k) => now - (all[k]?.t || 0) < 90 * 24 * 3600e3)
      .sort((a, b) => (all[b]?.wins || 0) - (all[a]?.wins || 0))
      .slice(0, 2500);
    const kept = {};
    for (const k of keys) kept[k] = all[k];
    return kept;
  }
  const isPromotedSpec = (store, internal) =>
    !!(store && store[String(internal || "").trim().toLowerCase()]?.promoted);
  // A promoted plugin is a head of the extension pool, not a member of
  // the tail: it keeps its place ahead of every unproven entry while
  // the relative order inside each group is untouched.
  function orderExtensionsByPromotion(exts, store) {
    const list = Array.isArray(exts) ? exts : [];
    const marked = list.map((x, i) => ({
      x: { ...x, promoted: isPromotedSpec(store, x?.internalName) }, i }));
    marked.sort((a, b) => (b.x.promoted ? 1 : 0) - (a.x.promoted ? 1 : 0) || a.i - b.i);
    return marked.map((m) => m.x);
  }
  // The host a search actually landed on. A provider whose base 301s to
  // a new domain answers with result URLs on the new host, so the site
  // tells us its current address every time it moves - no redirect
  // plumbing needed, and no mirror list to keep by hand.
  function learnedHostFromResults(results, requestedDomain) {
    const want = String(requestedDomain || "").toLowerCase().replace(/^www\./, "");
    const list = Array.isArray(results) ? results : [];
    for (const r of list) {
      let host = "";
      try { host = new URL(String(r?.url || "")).hostname.toLowerCase().replace(/^www\./, ""); }
      catch { continue; }
      if (!host || host === want) continue;
      if (pluginHostRejected(host)) continue;
      // A move to a different SITE (an embed host, a CDN) is not a
      // move of the site itself. These sites move across TLDs all the
      // time (carateen.com -> carateen.tv, akwam.com -> akwam.ss,
      // 5tv.com -> 5tv.rest), so the test is the site's own name, not
      // the registrable domain: same label, or close enough to be the
      // same name with a letter changed (cimaclub -> cimacub).
      const siteLabel = (h) => h.split(".").slice(-2, -1)[0] || "";
      const a = siteLabel(host), b = siteLabel(want);
      if (a && b && (a === b || pluginNameRatio(a, b) >= 0.72)) return host;
    }
    return null;
  }
  // Which sources actually hand a direct MP4. Measured on a real watch
  // page: a faststart MP4 renders from its first few hundred KB while
  // an HLS candidate needs a whole segment, so a source that gives one
  // is worth a lane earlier than one that does not. Counted, never
  // assumed, and bounded like every other store.
  function recordDirectMp4(store, name, opts = {}) {
    const key = String(name || "").trim().toLowerCase();
    if (!key) return store;
    const now = opts.now ?? Date.now();
    const prev = (store && store[key]) || { n: 0, t: 0 };
    const all = { ...(store || {}), [key]: { n: (prev.n || 0) + 1, t: now } };
    const keys = Object.keys(all)
      .filter((k) => now - (all[k]?.t || 0) < 90 * 24 * 3600e3)
      .sort((a, b) => (all[b]?.n || 0) - (all[a]?.n || 0))
      .slice(0, 500);
    const kept = {};
    for (const k of keys) kept[k] = all[k];
    return kept;
  }
  const directMp4Count = (store, name) =>
    Number(store?.[String(name || "").trim().toLowerCase()]?.n) || 0;

  // ---------- person works (the "Works by X" page) ----------
  // The works query used to multiply each work by its release-date and
  // instance-of statements and then spend a row LIMIT on that product,
  // so a director with 40 credits came back as a handful of titles and
  // most of the rest were dropped for arriving as bare Q-ids. The query
  // below groups by the work item, so the limit counts works, and every
  // per-work value is folded with an aggregate. Labels come from the
  // in-query label service when it answers, and from a batched entity
  // call for whatever it leaves as a Q-id, so nothing is dropped just
  // because the label service is having a bad day.
  const WORKS_LIMIT = 200;
  const WORK_SERIES_TYPES = /Q5398426|Q1259759|Q15416/;
  const wikidataIdOf = (uri) => {
    const tail = String(uri || "").trim().split("/").pop();
    return /^Q\d+$/.test(tail) ? tail : null;
  };
  const personWorksQuery = (qid, limit) => {
    const q = String(qid || "").trim();
    if (!/^Q\d+$/.test(q)) throw new Error("not a wikidata item id: " + qid);
    const asked = parseInt(limit, 10);
    const cap = Math.min(Math.max(Number.isFinite(asked) ? asked : WORKS_LIMIT, 1), WORKS_LIMIT);
    return `SELECT ?work ?imdb ?image ?title ?year ?types WHERE {
  {
    SELECT ?work (SAMPLE(?imdbRaw) AS ?imdb) (SAMPLE(?imageRaw) AS ?image)
           (MIN(?dateRaw) AS ?firstDate)
           (GROUP_CONCAT(DISTINCT ?typeRaw; separator=" ") AS ?types)
           (SAMPLE(?workLabel) AS ?title) WHERE {
      ?work wdt:P345 ?imdbRaw.
      { ?work wdt:P161 wd:${q} } UNION { ?work wdt:P57 wd:${q} }
      UNION { ?work wdt:P58 wd:${q} }
      OPTIONAL { ?work wdt:P577 ?dateRaw. }
      OPTIONAL { ?work wdt:P31 ?typeRaw. }
      OPTIONAL { ?work wdt:P18 ?imageRaw. }
      SERVICE wikibase:label { bd:serviceParam wikibase:language "en,en". }
    } GROUP BY ?work
    ORDER BY DESC(?firstDate)
    LIMIT ${cap}
  }
  BIND(YEAR(?firstDate) AS ?year)
}`;
  };
  const worksRowsFromBindings = (bindings) => {
    const rows = [], pending = [], seen = new Set();
    for (const b of Array.isArray(bindings) ? bindings : []) {
      const imdb = b?.imdb?.value;
      if (!/^tt\d+$/.test(imdb || "") || seen.has(imdb)) continue;
      seen.add(imdb);
      const qid = wikidataIdOf(b?.work?.value);
      const label = b?.title?.value;
      const title = label && !/^Q\d+$/.test(label) ? label : null;
      rows.push({ qid, imdb, title,
        year: b?.year?.value ? String(b.year.value) : null,
        media_type: WORK_SERIES_TYPES.test(b?.types?.value || "") ? "series" : "movie",
        poster_url: b?.image?.value || null });
      if (!title && qid) pending.push(qid);
    }
    return { rows, pending: [...new Set(pending)] };
  };
  const workItemOf = (row, name) => ({ id: row.imdb, title: row.title,
    year: row.year, media_type: row.media_type,
    kind: row.media_type === "series" ? "Series" : "Movie",
    rating: null, overview: null,
    poster_url: row.poster_url || null, backdrop_url: null,
    genres: [], cast: [name], directors: [], writers: [],
    trailer_youtube_id: null, logo_url: null });
  const applyWorkLabels = (rows, labels, name) => {
    const out = [];
    for (const r of Array.isArray(rows) ? rows : []) {
      const title = r.title || (r.qid ? labels?.[r.qid] : null);
      if (!title) continue;
      out.push(workItemOf({ ...r, title }, name));
    }
    return out.sort((a, b) => (parseInt(b.year, 10) || 0) - (parseInt(a.year, 10) || 0));
  };
  // A name is only followed to a Wikidata item when a hit's label matches
  // it exactly (case-insensitive). Otherwise the first hit is some other
  // person with a similar name, and the page offers the real alternatives
  // instead of following it. Several people can share one exact label
  // (Christopher Nolan is a filmmaker and also an Irish poet; John
  // Williams is a composer, a guitarist and an actor), so among exact
  // label matches the one with a film/TV role is preferred and the rest
  // stay on the page as a switch. Disambiguation pages are never people.
  const PERSON_FILM_ROLE = /film|movie|director|actor|actress|screenwrit|cinematograph|producer|television|animator|documentary/i;
  const pickPersonEntity = (hits, name) => {
    const want = String(name || "").trim().toLowerCase();
    const list = (Array.isArray(hits) ? hits : [])
      .filter((h) => h && /^Q\d+$/.test(String(h.id || "")))
      .map((h) => ({ id: h.id, label: String(h.label || h.match?.text || "").trim(),
        description: String(h.description || "") }))
      .filter((h) => h.label && !/disambiguation/i.test(h.description));
    const exact = list.filter((h) => h.label.toLowerCase() === want);
    if (exact.length === 1) return { qid: exact[0].id, label: exact[0].label, alternatives: [] };
    if (exact.length > 1) {
      const best = exact.find((h) => PERSON_FILM_ROLE.test(h.description)) || exact[0];
      return { qid: best.id, label: best.label,
        alternatives: exact.filter((h) => h.id !== best.id).slice(0, 4) };
    }
    return { qid: null, label: null, alternatives: list.slice(0, 5) };
  };

  // ---------- burned-brand memory (v1.8.74) ----------
  // Which STREAMS carry a site's mark burned into the pixels, so a
  // clean source can be tried first. Requirement 1 of his player list:
  // the picture must be clean, and clean beats quality.
  //
  // Evidence this is built on (sampled 2026-12-18): Akwam serves its
  // own files from its CDN, named
  // "Gladiator.2000.720p.BluRay.AKWAM.mp4", and a white اكوام mark is
  // burned into the top-right corner at 480p AND 720p, still there 15
  // minutes into the film. So (a) a signed filename is real evidence,
  // (b) the verdict belongs to the FILE, never to the provider: a
  // clean original and a branded dub from one provider are two
  // different streams, which is why identity carries the audio kind
  // and the height.
  //
  // Two strengths, deliberately kept apart:
  //   "label"  - a brand token in the filename/label, or a known
  //              branded host. A hint: it only breaks near-ties.
  //   "pixels" - the corner sampler saw the mark. Evidence: it ranks
  //              below every clean candidate whatever its quality.
  const BRAND_MEMORY_VERSION = 1;
  // Brand tokens as they appear inside file slugs and labels. Matched
  // against a normalized slug (non-alphanumerics stripped), so
  // "Gladiator.2000.720p.BluRay.AKWAM.mp4" -> "gladiator2000720pblurayakwam".
  const BRAND_TOKENS = [
    "akwam", "faselhd", "egybest", "egibest", "mycima", "wecima",
    "shahid4u", "shahid4u", "cimalight", "cinemana", "egydead",
    "tuktukcinema", "tuktukcima", "cimaclub", "cimacub", "aradrama",
    "lodynet", "anime4up", "witanime", "animerco", "animewitcher",
    "topcinema", "topcineema", "stardima", "conanaraby", "aflaam",
    "arabseed", "anim3rb", "anime3rb", "arabnime",
    // Frame evidence: LATANIME.ORG watermark on his Ranma frame
    // (2026-12-20); animeultima watermark on AnimeGG sub frames
    // (2026-12-18). Both are burned marks, rule 1 dirty.
    "latanime", "animeultima",
  ];
  const BRAND_TOKEN_SET = new Set(BRAND_TOKENS);
  // Hosts known to serve one brand's own re-encodes. Seeded only from
  // evidence, never from a guess: dl365s.com is the CDN the Akwam
  // watch pages hand out, and the files it served carried the mark.
  const BRAND_HOSTS = { "dl365s.com": "akwam" };
  const brandSlug = (s) => String(s || "").toLowerCase()
    .replace(/[^a-z0-9\u0600-\u06FF]+/g, "");
  function brandTokensIn(text) {
    const slug = brandSlug(text);
    if (!slug) return [];
    const hits = [];
    for (const tok of BRAND_TOKEN_SET) if (slug.includes(tok)) hits.push(tok);
    return hits;
  }
  function brandHostToken(candidate) {
    let host = "";
    try {
      host = new URL(candidate?.rawUrl || candidate?.url || "")
        .hostname.toLowerCase().replace(/^www\./, "");
    } catch { return null; }
    for (const [h, brand] of Object.entries(BRAND_HOSTS))
      if (host === h || host.endsWith("." + h)) return brand;
    return null;
  }
  // Stable per-stream identity: host + a hash of the path (query is
  // dropped: signed URLs rotate, the file does not) + audio kind +
  // height. This is what keeps a clean original and a branded dub
  // apart, and what makes a verdict survive a re-signed URL.
  function streamIdentity(candidate) {
    let host = "", path = "";
    try {
      const u = new URL(candidate?.rawUrl || candidate?.url || "");
      host = u.hostname.toLowerCase().replace(/^www\./, "");
      path = u.pathname || "";
    } catch { /* identity from labels only */ }
    let h = 2166136261;
    for (let i = 0; i < path.length; i++) {
      h ^= path.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    const audio = String(candidate?.audioLang || "original").toLowerCase()
      .replace(/[^a-z]/g, "") || "original";
    const height = Number(candidate?.verifiedQuality || candidate?.qualityNum) || 0;
    return `${host}|${h.toString(36)}|${audio}|${height}`;
  }
  const brandMemoryRecord = (mem, candidate) => {
    const key = streamIdentity(candidate);
    return (mem && mem.streams && mem.streams[key]) || null;
  };
  // What we know about one candidate right now. `branded` is the
  // answer to "is this a branded stream"; `strength` says how sure.
  function brandSignal(candidate, mem) {
    const stored = brandMemoryRecord(mem, candidate);
    const why = [];
    const hostTok = brandHostToken(candidate);
    const labelHits = brandTokensIn(`${candidate?.rawUrl || candidate?.url || ""} `
      + `${candidate?.title || ""} ${candidate?.name || ""} ${candidate?.label || ""}`);
    if (hostTok) why.push("host:" + hostTok);
    if (labelHits.length) why.push("label:" + labelHits[0]);
    const token = (hostTok || labelHits[0]) || (stored && stored.token) || null;
    // What the sampler SAW outranks any filename: a brand token in a
    // path is a hint, the pixels are the answer. So a stored pixels
    // verdict decides on its own, in both directions.
    if (stored && stored.strength === "pixels") {
      if (stored.verdict === "branded")
        return { branded: true, strength: "pixels", token: token || stored.token,
          why: ["pixels", ...why] };
      return { branded: false, strength: null, token: null,
        why: ["clean-seen", ...why] };
    }
    if (hostTok || labelHits.length)
      return { branded: true, strength: "label", token, why };
    // A remembered label hint (learned when the stream first played)
    // still counts, at hint strength.
    if (stored && stored.verdict === "branded")
      return { branded: true, strength: "label", token: stored.token,
        why: ["label-memory", ...why] };
    return { branded: false, strength: null, token: null, why };
  }
  // Immutable write. A pixels verdict always replaces a label hint;
  // a label hint never overwrites a pixels verdict.
  function recordBrandVerdict(mem, candidate, verdict, opts = {}) {
    const base = (mem && mem.streams) ? { ...mem, streams: { ...mem.streams } }
      : { v: BRAND_MEMORY_VERSION, streams: {} };
    if (verdict !== "branded" && verdict !== "clean") return base;
    const key = streamIdentity(candidate);
    const prev = base.streams[key] || null;
    const strength = opts.strength === "pixels" ? "pixels" : "label";
    if (prev && prev.strength === "pixels" && strength === "label") return base;
    const now = Number(opts.now) || Date.now();
    base.streams[key] = {
      verdict, strength,
      token: opts.token || (prev && prev.token) || null,
      host: String((() => { try { return new URL(candidate?.rawUrl || candidate?.url || "").hostname; } catch { return ""; } })()),
      seen: ((prev && prev.seen) || 0) + 1,
      at: now,
      // Evidence pointer for the release pack: the saved corner crops
      // the sampler wrote when it judged this stream.
      evidence: opts.evidence || (prev && prev.evidence) || null,
    };
    return base;
  }
  function pruneBrandMemory(mem, now = Date.now(), maxAgeMs = 90 * 24 * 3600 * 1000) {
    const streams = {};
    for (const [k, v] of Object.entries((mem && mem.streams) || {})) {
      if (!v) continue;
      if (Number(v.at) && now - Number(v.at) > maxAgeMs && v.strength !== "pixels") continue;
      streams[k] = v;
    }
    return { v: BRAND_MEMORY_VERSION, streams };
  }

  // ---------- burned-in subtitles (item 7) ----------
  // His clarification, 2026-12-18: "clean" means no site mark AND no
  // subtitles burned into the picture. This is the opposite signal to
  // a watermark - not static edges in a corner, but text that appears,
  // changes with dialogue and goes away again.
  //
  // Guarantee it can never convict our own subtitles: the sampler reads
  // the VIDEO ELEMENT's pixels (drawImage(video, ...)), which are the
  // decoded frames. Our tracks are HTML text cues in a separate layer,
  // and every control we draw is DOM, so none of it can reach the
  // canvas. That is structural, not a promise to be careful.
  const HARDSUB = {
    bandTop: 0.62, bandBot: 0.94,   // lower third of the picture
    cols: 48, rows: 10,             // occupancy signature
    residualThr: 28,                // high-pass residual that counts as "ink"
    inkMin: 0.0015, inkMax: 0.035,  // share of the band
    minComponents: 4,
    presentRatio: 0.45,             // share of samples with text
    minOffTransitions: 2,           // text -> gone -> text
    changeThr: 0.30,                // signature distance between samples
    positionIou: 0.5,
    minSamples: 8, minWatchMs: 45000,
    sampleMs: 1500,
  };
  function hardsubBandBox(w, h, band = HARDSUB) {
    const y0 = Math.round(h * band.bandTop);
    const y1 = Math.round(h * band.bandBot);
    return { x: 0, y: y0, w, h: Math.max(1, y1 - y0) };
  }
  // One look at the band. `luma` is the band downscaled to cols x rows
  // of cells... no: it is the band at (w,h) resolution, and the
  // signature is built from it.
  function hardsubSample(luma, w, h, opts = {}) {
    const band = { ...HARDSUB, ...opts };
    if (!luma || w < 8 || h < 4) return { present: false, ink: 0, components: 0 };
    // 5x5 local mean via a summed-area table, residual = detail.
    // (A sliding window was wrong here once: the running sum lagged the
    // window and every smooth gradient read as ink.)
    const sat = new Float64Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) {
      let rowSum = 0;
      for (let x = 0; x < w; x++) {
        rowSum += luma[y * w + x];
        sat[(y + 1) * (w + 1) + (x + 1)] = sat[y * (w + 1) + (x + 1)] + rowSum;
      }
    }
    const boxMean = (x, y) => {
      const x1 = Math.max(0, x - 2), y1 = Math.max(0, y - 2);
      const x2 = Math.min(w, x + 3), y2 = Math.min(h, y + 3);
      const area = (x2 - x1) * (y2 - y1);
      const sum = sat[y2 * (w + 1) + x2] - sat[y1 * (w + 1) + x2]
        - sat[y2 * (w + 1) + x1] + sat[y1 * (w + 1) + x1];
      return sum / area;
    };
    const mask = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const at = y * w + x;
        mask[at] = Math.abs(luma[at] - boxMean(x, y)) >= band.residualThr ? 1 : 0;
      }
    }
    let ink = 0, minX = w, maxX = -1, minY = h, maxY = -1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (!mask[y * w + x]) continue;
      ink++;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
    // Letter-like components: small connected blobs, not one big shape.
    const seen = new Uint8Array(w * h);
    let components = 0;
    const stack = [];
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i] || seen[i]) continue;
      stack.length = 0; stack.push(i); seen[i] = 1;
      let size = 0, bw = 0, bh = 0, bx0 = 1e9, by0 = 1e9;
      while (stack.length) {
        const cur = stack.pop(); size++;
        const cx = cur % w, cy = (cur - cx) / w;
        if (cx < bx0) bx0 = cx; if (cy < by0) by0 = cy;
        if (cx > bw) bw = cx; if (cy > bh) bh = cy;
        for (const [dx, dy] of [[1,0],[-1,0],[0,1],[0,-1]]) {
          const nx = cx + dx, ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const nat = ny * w + nx;
          if (mask[nat] && !seen[nat]) { seen[nat] = 1; stack.push(nat); }
        }
      }
      const cw = bw - bx0 + 1, chh = bh - by0 + 1;
      // A letter is compact and small; a scene edge is long or huge.
      if (size >= 4 && size <= 400 && cw <= 40 && chh <= 40) components++;
    }
    const share = ink / (w * h);
    const present = components >= band.minComponents
      && share >= band.inkMin && share <= band.inkMax;
    // Occupancy signature: where in the band the ink sits.
    const sig = new Float32Array(band.cols * band.rows);
    const cw2 = Math.max(1, Math.floor(w / band.cols));
    const ch2 = Math.max(1, Math.floor(h / band.rows));
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (!mask[y * w + x]) continue;
      const c = Math.min(band.cols - 1, Math.floor(x / cw2));
      const r = Math.min(band.rows - 1, Math.floor(y / ch2));
      sig[r * band.cols + c] += 1;
    }
    const cell = cw2 * ch2;
    for (let i = 0; i < sig.length; i++) sig[i] = Math.min(1, sig[i] / cell);
    return {
      present, ink: share, components,
      box: ink ? { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 } : null,
      sig: Array.from(sig),
    };
  }
  // How different two looks are, measured on the ink pattern only:
  // the difference relative to the ink they share, so a brighter or
  // darker frame does not read as different text. Identical text scores
  // near 0, a different line scores high.
  const sigDistance = (a, b) => {
    if (!a || !b || a.length !== b.length) return 1;
    let diff = 0, union = 0;
    for (let i = 0; i < a.length; i++) {
      diff += Math.abs(a[i] - b[i]);
      union += Math.max(a[i], b[i]);
    }
    if (union <= 1e-6) return 0;
    return Math.min(1, diff / union);
  };
  const boxIou = (a, b) => {
    if (!a || !b) return 0;
    const x1 = Math.max(a.x, b.x), y1 = Math.max(a.y, b.y);
    const x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h);
    const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
    const union = a.w * a.h + b.w * b.h - inter;
    return union > 0 ? inter / union : 0;
  };
  // The verdict. Three values, and "unknown" is never "clean".
  function hardsubVerdict(samples, opts = {}) {
    const cfg = { ...HARDSUB, ...opts };
    const list = (Array.isArray(samples) ? samples : [])
      .filter((s) => s && Number.isFinite(s.at))
      .sort((a, b) => a.at - b.at);
    if (list.length < cfg.minSamples)
      return { verdict: "unknown", reason: "too-few-samples", samples: list.length };
    const watched = list[list.length - 1].at - list[0].at;
    if (watched < cfg.minWatchMs)
      return { verdict: "unknown", reason: "too-short", samples: list.length, watched };
    const text = list.filter((s) => s.present);
    const ratio = text.length / list.length;
    // Off-transitions: text present, then absent, then present again.
    let offs = 0;
    for (let i = 1; i < list.length; i++)
      if (list[i - 1].present && !list[i].present) offs++;
    let changes = 0, positions = 0, pairs = 0;
    for (let i = 1; i < text.length; i++) {
      pairs++;
      if (sigDistance(text[i - 1].sig, text[i].sig) >= cfg.changeThr) changes++;
      if (boxIou(text[i - 1].box, text[i].box) >= cfg.positionIou) positions++;
    }
    const changeRatio = pairs ? changes / pairs : 0;
    const positionRatio = pairs ? positions / pairs : 0;
    const base = { samples: list.length, watched, presentRatio: ratio,
      offTransitions: offs, changeRatio, positionRatio };
    if (ratio >= cfg.presentRatio && offs >= cfg.minOffTransitions
        && changeRatio >= 0.5 && positionRatio >= 0.5)
      return { verdict: "hardsubbed", reason: "dialogue-cadence", ...base };
    // Text on screen that never changes or never leaves is a bug, a
    // ticker or signage: that is not a clean picture either, and we
    // cannot tell dialogue from it.
    if (ratio >= cfg.presentRatio)
      return { verdict: "unknown", reason: "static-or-continuous-text", ...base };
    if (ratio <= 0.15 && offs === 0)
      return { verdict: "clean", reason: "no-text-over-full-watch", ...base };
    return { verdict: "unknown", reason: "inconclusive", ...base };
  }

  // ---------- the evidence export (v1.8.75) ----------
  // One on-demand file that carries the proof off the machine: the
  // TTFF numbers as a report, and every brand verdict with its crop
  // reference but WITHOUT the crop bytes (the PNGs travel as their own
  // files, so the summary stays small enough to read).
  function evidenceExportSummary({ brandRecords = [], ttffSamples = [],
    targetMs, ceilingMs, now } = {}) {
    const report = ttffBudgetReport(ttffSamples, { targetMs, ceilingMs });
    const records = (Array.isArray(brandRecords) ? brandRecords : [])
      .filter((r) => r && typeof r === "object")
      .map((r) => {
        const { crop, ...rest } = r;
        return { ...rest, hasCrop: !!crop };
      });
    const branded = records.filter((r) => r.verdict === "branded").length;
    return {
      exportedAt: Number(now) || null,
      ttff: report,
      brand: {
        judged: records.length,
        branded,
        clean: records.filter((r) => r.verdict === "clean").length,
        records,
      },
    };
  }

  // ---------- the start deadline (v1.8.74, requirement 3) ----------
  // His numbers: 3s is the target, 10s is the line that must never be
  // crossed. The app already marks every stage from click to first
  // frame (TTFF_STAGES); this is the policy that spends the remaining
  // budget instead of discovering until the line is crossed. It never
  // invents a wait: every action either keeps what is already in hand
  // or drops something.
  const START_DEADLINE = { targetMs: 3000, ceilingMs: 10000,
    // What a committed candidate still needs to show a frame after
    // player init: manifest + first segment + decode. Measured shapes
    // on this line have been 1.2-4s; 1500 is the floor the plan
    // reserves before it stops taking new discovery.
    reserveMs: 1500 };
  function startDeadlinePlan({ elapsedMs = 0, stage = "click", haveStream = false,
    haveCleanStream = null, haveVerifiedCleanStream = false,
    remainingCandidates = 0, stalledMs = 0,
    targetMs, ceilingMs, reserveMs } = {}) {
    // Strict clean: a dirty-only hand (branded/hardsub) does not
    // commit while the hunt may still deliver a clean foreign
    // stream. Callers that do not classify pass haveCleanStream
    // null and keep the old behaviour exactly.
    const cleanInHand = haveCleanStream === null ? haveStream
      : !!haveCleanStream;
    const dirtyOnlyWait = haveStream && !cleanInHand
      && remainingCandidates > 0;
    const target = Number(targetMs) || START_DEADLINE.targetMs;
    const ceiling = Number(ceilingMs) || START_DEADLINE.ceilingMs;
    const reserve = Number.isFinite(reserveMs) ? Number(reserveMs) : START_DEADLINE.reserveMs;
    const elapsed = Math.max(0, Number(elapsedMs) || 0);
    const left = ceiling - elapsed;
    const committed = stage === "candidateSelected" || stage === "playerInit"
      || stage === "manifestParsed" || stage === "firstSegment";
    const overTarget = elapsed > target;
    // Past the line with nothing to show. If the search is still
    // running there IS something left to find, and calling that a
    // give-up is what ended a playable title in 1.8.76; so a pending
    // hunt keeps waiting (and says it is over target), and only a hunt
    // with nothing left to find gives up.
    if (left <= 0) {
      if (committed) return { action: "switch", why: "ceiling-reached",
        budgetMs: 0, overTarget };
      // Past the ceiling a dirty-only hand still waits for a
      // clean stream while providers are answering, bounded by
      // the same stall rule — clean beats faster, but not forever.
      if (dirtyOnlyWait && (Number(stalledMs) || 0) < 4000
          && elapsed < ceiling + 7000)
        return { action: "continue", why: "waiting-for-clean",
          budgetMs: 0, overTarget: true };
      if (haveStream) return { action: "commit-now", why: "ceiling-reached",
        budgetMs: 0, overTarget };
      // v1.8.85 (D2): a hunt that is still ANSWERING keeps a little more
      // time; one that has gone quiet does not. `stalledMs` is the age of
      // the last real sign of progress, so a stuck provider cannot hold the
      // shell past the ceiling.
      const stalled = Number(stalledMs) || 0;
      // Playfix: extraction still in flight past the ceiling is not
      // a verdict. Giving up here painted GOT/Attack black while
      // the stream that would have played landed seconds later
      // into the cache with no player left to receive it. Keep
      // waiting while anyone is still hunting, bounded by the
      // hunt's own 30s late-answer window.
      if (remainingCandidates > 0 && elapsed <= ceiling + 20000)
        return { action: "continue",
          why: stalled < 4000 ? "over-ceiling-but-hunting"
            : "over-ceiling-extraction-pending",
          budgetMs: 0, overTarget: true };
      return { action: "give-up", why: "ceiling-reached", budgetMs: 0, overTarget };
    }
    // v1.8.121 fast commit: a VERIFIED-clean stream in hand commits
    // immediately, however early. Waiting out target-reserve for a
    // possibly better candidate spent up to 1.5s of the 3s budget on
    // discovery while manifest+segment still needed their time; the
    // hunt keeps filling behind playback and the late clean/quality
    // upgrade still switches seamlessly. Unknown streams keep the
    // old reserve wait (clean beats faster), dirty keeps waiting.
    if (!committed && haveStream && haveVerifiedCleanStream)
      return { action: "commit-now", why: "verified-clean-fast-commit",
        budgetMs: Math.max(0, target - elapsed), overTarget };
    // v1.8.87 strict ceiling: with a stream already in hand,
    // discovery may not spend the frame's reserve inside the 3s
    // target either. Commit at target-reserve so manifest + first
    // segment + decode still fit under the ceiling; the hunt keeps
    // filling in behind playback (late clean upgrade included).
    // No stream in hand: nothing to commit, hunt continues - a
    // title must still play even when 3s is physically impossible
    // on a cold hunt, and the ttff verdict says over, honestly.
    if (!committed && haveStream && elapsed >= target - reserve
        && !dirtyOnlyWait)
      return { action: "commit-now", why: "first-frame-ceiling",
        budgetMs: Math.max(0, target - elapsed), overTarget };
    // Discovery may not eat the time a committed candidate needs.
    if (!committed && left <= reserve) {
      if (haveStream && !dirtyOnlyWait) return { action: "commit-now", why: "discovery-would-eat-the-frame",
        budgetMs: left, overTarget };
      if (remainingCandidates <= 0) return { action: "give-up", why: "no-stream-and-no-budget",
        budgetMs: left, overTarget };
    }
    if (committed && left <= 0)
      return { action: "switch", why: "ceiling-reached", budgetMs: 0, overTarget };
    return { action: "continue", why: overTarget ? "over-target" : "within-target",
      budgetMs: left, overTarget };
  }
  // Racing the hunt against the ceiling, as a testable unit.
  //
  // The rule it encodes (learned from his 1.8.76 log, 2026-12-18): the
  // ceiling decides when to COMMIT to a stream already in hand, never
  // when to abandon the search. A hunt that is still in flight may
  // resolve with candidates after the ceiling, and a title must play.
  // So: commit-now is acted on, give-up never is, and the hunt's own
  // promise is the only thing that can end the wait empty.
  function raceWithDeadline({ hunt, live, plan, now = () => Date.now(),
    setTimer = (fn, ms) => setTimeout(fn, ms), tickMs = 150,
    onEvent = () => {} } = {}) {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (v) => { if (!settled) { settled = true; resolve(v); } };
      Promise.resolve(hunt).then((list) => {
      // A hunt that resolves empty while live candidates exist
      // (late extraction) must hand those over, not discard them.
      let liveNow = [];
      try { liveNow = (typeof live === "function" ? live() : []) || []; } catch {}
      finish(list?.length ? list : liveNow);
    }).catch(() => finish([]));
      const tick = () => {
        if (settled) return;
        let liveNow = [];
        try { liveNow = (typeof live === "function" ? live() : []) || []; }
        catch { liveNow = []; }
        let decision = { action: "continue" };
        try { decision = (typeof plan === "function" ? plan({ live: liveNow }) : null) || decision; }
        catch { decision = { action: "continue" }; }
        if (decision.action === "commit-now" && liveNow.length) {
          onEvent({ action: "commit-now", live: liveNow.length, at: now() });
          finish(liveNow);
          return;
        }
        // v1.8.85 (D2): give-up was never acted on. The plan could decide
        // it and the race kept waiting for the hunt promise, so the real
        // ceiling was the hunt cap (12-20s) while the shell said ten. A
        // give-up ends the WAIT with nothing, and the hunt is left running:
        // it fills the cache behind the fail state, so the retry is fast.
        if (decision.action === "give-up") {
          onEvent({ action: "give-up", why: decision.why,
            live: liveNow.length, at: now() });
          finish([]);
          return;
        }
        onEvent({ action: decision.action, live: liveNow.length, at: now() });
        setTimer(tick, tickMs);
      };
      setTimer(tick, tickMs);
    });
  }

  // The release number: what the recorded TTFF samples actually say.
  // samples are the ms from his click to the first frame.
  function ttffBudgetReport(samples, opts = {}) {
    const target = Number(opts.targetMs) || START_DEADLINE.targetMs;
    const ceiling = Number(opts.ceilingMs) || START_DEADLINE.ceilingMs;
    const num = (x) => {
      if (typeof x === "number") return x;
      if (x && typeof x === "object") {
        const v = x.total ?? x.ttff;
        return typeof v === "number" ? v : NaN;
      }
      if (typeof x === "string" && x.trim() !== "") return Number(x);
      return NaN; // null, undefined, booleans: not a measurement
    };
    const list = (Array.isArray(samples) ? samples : [])
      .map(num)
      .filter((x) => Number.isFinite(x) && x >= 0)
      .sort((a, b) => a - b);
    if (!list.length) return { count: 0, p50: null, p90: null, worst: null,
      underTarget: 0, overCeiling: 0, target, ceiling };
    const at = (p) => list[Math.min(list.length - 1, Math.floor(p * list.length))];
    return {
      count: list.length,
      p50: at(0.5), p90: at(0.9), worst: list[list.length - 1],
      underTarget: list.filter((x) => x <= target).length,
      overCeiling: list.filter((x) => x > ceiling).length,
      target, ceiling,
    };
  }

  // ---------- every subtitle, not one (v1.8.74, requirement 2) ----------
  // The player used to reduce a language's hits to ONE file
  // (bestSubHit took the first, or the first whose release matched the
  // title) and the panel listed languages, not files. He asked for all
  // of them. This is the menu model: every file the services returned,
  // per language, plus the tracks the stream itself carries, each with
  // the index that identifies exactly that file.
  function subtitleMenu({ hits = {}, embedded = [], offLabel = null } = {}) {
    const rows = [];
    if (offLabel != null) rows.push({ kind: "off", label: offLabel });
    for (const tr of Array.isArray(embedded) ? embedded : []) {
      if (!tr) continue;
      rows.push({ kind: "embedded", index: Number(tr.index) || 0,
        lang: String(tr.lang || "").slice(0, 8) || null,
        label: String(tr.name || tr.lang || "").trim() || null });
    }
    for (const [lang, list] of Object.entries(hits || {})) {
      const files = (Array.isArray(list) ? list : []).map((h, i) => ({
        kind: "file", lang, index: i,
        // What distinguishes two files of one language is the release
        // name, then the service, then the order they arrived in.
        release: String(h?.release || h?.name || "").trim() || null,
        source: h?.source || (h?.file_id ? "opensubtitles" : null),
        encoding: h?.encoding || null,
      }));
      if (!files.length) continue;
      rows.push({ kind: "lang", lang, count: files.length, files });
    }
    return rows;
  }
  // The file a row refers to, by exact index. Null when the index is
  // not a file of that language - never a silent fallback to the first
  // one, which is the behaviour he complained about.
  function subtitleHitAt(hits, lang, index) {
    const list = (hits && hits[lang]) || [];
    const i = Number(index);
    if (!Array.isArray(list) || !Number.isInteger(i) || i < 0 || i >= list.length) return null;
    return list[i];
  }
  // A release label short enough for a menu row, without pretending to
  // know more than the file says.
  function subtitleFileLabel(file, fallback = "") {
    const rel = String(file?.release || "").replace(/\s+/g, " ").trim();
    if (rel) return rel.length > 64 ? rel.slice(0, 61) + "..." : rel;
    const src = String(file?.source || "").trim();
    return src || fallback;
  }

  // ---------- the corner auditor (v1.8.74, requirement 1/6) ----------
  // The pixel half of the brand model. Deliberately conservative:
  // it can only say "branded" on strong evidence, "clean" only after a
  // long baseline, and "unknown" for everything else - and unknown
  // demotes nothing.
  //
  // Why it needs a long baseline: measured 2026-12-18 on real and
  // synthetic clips, a few frames 0.5s apart cannot tell a small
  // semi-transparent mark from ordinary detailed footage. The real
  // Akwam 720p mark scored 1-2 flagged cells (the same as a clean
  // control) because the mark is semi-transparent and encoder grain
  // moves every pixel, while clean 1080p foliage scored 85 false
  // positives. Over minutes the background changes completely and only
  // a burned mark survives, so that is when the verdict is taken.
  const BRAND_AUDIT = {
    cornerFx: 0.26, cornerFy: 0.20, cell: 6,
    // What a mark actually is, measured 2026-12-18 on a real Akwam
    // 720p file against a clean 1080p control: an EDGE that is in the
    // same place in every sample. The earlier rule (a cell whose mean
    // luma barely moves) could not see the real mark at all - it
    // scored 2 cells on the branded file and 2 on the clean one,
    // because a semi-transparent mark lets the background move
    // through it. Persistent edges scored 126 pixels / cluster 9 on
    // the branded file and 0 / 0 on the clean one.
    edgeThr: 60,        // |gx|+|gy| on 0-255 luma
    minEdgePx: 3,       // persistent edge pixels for a cell to count
    staticStd: 3.0, minContrast: 10.0, minCluster: 6,
    // The picture must actually be moving, or the corner proves nothing
    // (a still shot looks exactly like a logo).
    minMotion: 0.15,
    longBaselineMs: 60000,
  };
  // Letterbox: the rows that carry picture, not black bars. A mark can
  // only sit inside the picture, and a bar would otherwise read as a
  // huge "static" region.
  function pictureBand(rowLuma, threshold = 14) {
    const rows = Array.from(rowLuma || []);
    let top = -1, bot = -1;
    for (let i = 0; i < rows.length; i++) if (rows[i] > threshold) { top = i; break; }
    for (let i = rows.length - 1; i >= 0; i--) if (rows[i] > threshold) { bot = i; break; }
    if (top < 0 || bot <= top) return { top: 0, bot: Math.max(0, rows.length - 1) };
    return { top, bot };
  }
  function cornerBoxes(w, h, band = null, opts = {}) {
    const fx = opts.fx ?? BRAND_AUDIT.cornerFx;
    const fy = opts.fy ?? BRAND_AUDIT.cornerFy;
    const top = band ? band.top : 0;
    const bot = band ? band.bot : h - 1;
    const ph = Math.max(1, bot - top + 1);
    const cw = Math.max(1, Math.round(w * fx));
    const ch = Math.max(1, Math.round(ph * fy));
    return {
      TL: { x: 0, y: top, w: cw, h: ch },
      TR: { x: w - cw, y: top, w: cw, h: ch },
      BL: { x: 0, y: bot - ch + 1, w: cw, h: ch },
      BR: { x: w - cw, y: bot - ch + 1, w: cw, h: ch },
    };
  }
  // Biggest 4-neighbour cluster of flagged cells.
  function maxCluster(flags, hc, wc) {
    const seen = new Uint8Array(hc * wc);
    let best = 0;
    for (let i = 0; i < hc; i++) for (let j = 0; j < wc; j++) {
      const at = i * wc + j;
      if (!flags[at] || seen[at]) continue;
      let count = 0;
      const stack = [at];
      seen[at] = 1;
      while (stack.length) {
        const cur = stack.pop();
        count++;
        const ci = Math.floor(cur / wc), cj = cur % wc;
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const ni = ci + di, nj = cj + dj;
          if (ni < 0 || nj < 0 || ni >= hc || nj >= wc) continue;
          const nat = ni * wc + nj;
          if (flags[nat] && !seen[nat]) { seen[nat] = 1; stack.push(nat); }
        }
      }
      if (count > best) best = count;
    }
    return best;
  }
  // One corner across samples: cells whose cell-mean barely moves but
  // which still carry contrast.
  function auditCorner(corner, cell = BRAND_AUDIT.cell, opts = {}) {
    const cw = corner.w, ch = corner.h;
    const hc = Math.floor(ch / cell), wc = Math.floor(cw / cell);
    if (hc < 2 || wc < 2) return { cells: 0, cluster: 0, hc, wc, edgePx: 0 };
    const edgeThr = opts.edgeThr ?? BRAND_AUDIT.edgeThr;
    const minEdgePx = opts.minEdgePx ?? BRAND_AUDIT.minEdgePx;
    // An edge in every sample at the same pixel is a mark. A moving
    // picture cannot keep an edge in one place; a burned logo cannot
    // move.
    const persistent = new Uint8Array(cw * ch).fill(1);
    for (const luma of corner.samples) {
      for (let y = 0; y < ch; y++) {
        for (let x = 0; x < cw; x++) {
          const at = y * cw + x;
          if (!persistent[at]) continue;
          const xl = x > 0 ? luma[at - 1] : luma[at];
          const xr = x < cw - 1 ? luma[at + 1] : luma[at];
          const yu = y > 0 ? luma[at - cw] : luma[at];
          const yd = y < ch - 1 ? luma[at + cw] : luma[at];
          const g = Math.abs(xr - xl) + Math.abs(yd - yu);
          if (g < edgeThr) persistent[at] = 0;
        }
      }
    }
    let edgePx = 0;
    for (let i = 0; i < persistent.length; i++) edgePx += persistent[i];
    const flags = new Uint8Array(hc * wc);
    for (let i = 0; i < hc; i++) for (let j = 0; j < wc; j++) {
      let n = 0;
      for (let y = i * cell; y < (i + 1) * cell; y++)
        for (let x = j * cell; x < (j + 1) * cell; x++) n += persistent[y * cw + x];
      if (n >= minEdgePx) flags[i * wc + j] = 1;
    }
    let cells = 0;
    for (let k = 0; k < flags.length; k++) cells += flags[k];
    return { cells, cluster: maxCluster(flags, hc, wc), hc, wc, edgePx };
  }

  // The whole audit. samples: [{ at, motion, corners: { TL: {w,h,samples:[luma,...]} } }]
  // motion is the fraction of a downscaled full frame that changed.
  function auditBrand(samples, opts = {}) {
    const list = (Array.isArray(samples) ? samples : [])
      .filter((s) => s && s.corners && Number.isFinite(s.at))
      .sort((a, b) => a.at - b.at);
    const need = opts.minSamples || 3;
    if (list.length < need) return { verdict: "unknown", reason: "too-few-samples" };
    const baseline = list[list.length - 1].at - list[0].at;
    const moving = list.some((s) => Number(s.motion) >= (opts.minMotion ?? BRAND_AUDIT.minMotion));
    if (!moving) return { verdict: "unknown", reason: "still-picture", baseline };
    // -1, not 0: a corner with NO flagged cells is still a corner that
    // was judged. Starting at 0 meant every corner lost the comparison,
    // best.corner stayed null, and a genuinely clean stream came back
    // "unknown / no-corners" - so it could never be recorded as clean.
    // Found by running this rule against a real clean file (2026-12-18).
    let best = { corner: null, cells: 0, cluster: -1 };
    for (const name of ["TL", "TR", "BL", "BR"]) {
      const per = list.map((s) => s.corners[name]).filter(Boolean);
      if (per.length < need) continue;
      const c = auditCorner({ w: per[0].w, h: per[0].h,
        samples: per.map((p) => p.luma) }, opts.cell);
      if (c.cluster > best.cluster) best = { corner: name, ...c };
    }
    if (!best.corner) return { verdict: "unknown", reason: "no-corners", baseline };
    if (best.cluster >= (opts.minCluster ?? BRAND_AUDIT.minCluster))
      return { verdict: "branded", reason: "persistent-edge-mark", corner: best.corner,
        cluster: best.cluster, cells: best.cells, edgePx: best.edgePx, baseline };
    if (baseline >= (opts.longBaselineMs ?? BRAND_AUDIT.longBaselineMs))
      return { verdict: "clean", reason: "no-mark-over-long-baseline",
        corner: best.corner, cluster: best.cluster, cells: best.cells,
        edgePx: best.edgePx, baseline };
    return { verdict: "unknown", reason: "short-baseline-clean",
      corner: best.corner, cluster: best.cluster, cells: best.cells, baseline };
  }
  // Clean-first budget (his D2 answer, 2026-12-18): 3s is the target,
  // 10s is the line that must never be crossed, and cleanliness may
  // spend the difference - but only what is actually left, and only if
  // the fallback still starts inside the ceiling. A clean attempt that
  // would push the first frame past the ceiling is not taken: he gets
  // the branded one at once instead.
  const CLEAN_FIRST = { targetMs: 3000, ceilingMs: 10000, fallbackReserveMs: 1200 };
  function planCleanFirst({ ranked = [], brandOf = null, elapsedMs = 0,
    cleanEstimateMs = 0, fallbackEstimateMs = 0, targetMs, ceilingMs,
    reserveMs } = {}) {
    const target = Number(targetMs) || CLEAN_FIRST.targetMs;
    const ceiling = Number(ceilingMs) || CLEAN_FIRST.ceilingMs;
    const reserve = Number.isFinite(reserveMs) ? Number(reserveMs)
      : CLEAN_FIRST.fallbackReserveMs;
    const list = Array.isArray(ranked) ? ranked.filter(Boolean) : [];
    if (!list.length) return { action: "none", why: "no-candidates" };
    const sigOf = (c) => {
      if (typeof brandOf !== "function") return { branded: false };
      try { return brandOf(c) || { branded: false }; } catch { return { branded: false }; }
    };
    const first = list[0];
    const firstSig = sigOf(first);
    if (!firstSig.branded) return { action: "play", candidate: first,
      why: "lead-is-clean", budgetMs: 0 };
    // The lead is branded. Is there a clean one at all?
    const clean = list.find((c) => c !== first && !sigOf(c).branded);
    if (!clean) return { action: "play", candidate: first,
      why: "no-clean-alternative", budgetMs: 0 };
    const elapsed = Math.max(0, Number(elapsedMs) || 0);
    // What is left before the ceiling, minus what the fallback needs to
    // still produce a first frame.
    const budget = ceiling - elapsed - reserve - (Number(fallbackEstimateMs) || 0);
    const need = Math.max(0, Number(cleanEstimateMs) || 0);
    if (budget <= 0 || need > budget)
      return { action: "play", candidate: first, why: "clean-would-cross-ceiling",
        budgetMs: Math.max(0, budget), cleanCandidate: clean };
    return { action: "try-clean", candidate: clean, fallback: first,
      why: elapsed + need <= target ? "within-target" : "spending-clean-budget",
      budgetMs: budget };
  }

  // CORS plan. The repo already warns (main.js:12592) that forcing
  // CORS mode on every proxy stream risks preflight breakage for no
  // benefit, so it is set only for the local proxy (which answers
  // Access-Control-Allow-Origin: * on every response) and only when
  // the auditor needs it, and a media error then retries the same
  // stream once without CORS instead of failing over.
  function brandCorsPlan({ url, auditing, audio8d } = {}) {
    const proxied = /mivo-stream\.localhost/i.test(String(url || ""));
    const cors = !!(auditing && proxied) || !!audio8d;
    return { cors, retryWithoutCorsOnError: !!(cors && !audio8d), proxied };
  }

  return { canonicalMediaId, canonicalEpisodeId, dedupeMedia,
    workTitles, sameSearchWork, withAltTitles, preferCatalogueLabel,
    BRAND_MEMORY_VERSION, BRAND_TOKENS, BRAND_HOSTS,
    brandSlug, brandTokensIn, brandHostToken, streamIdentity,
    brandMemoryRecord, brandSignal, recordBrandVerdict, pruneBrandMemory,
    BRAND_AUDIT, pictureBand, cornerBoxes, auditCorner, maxCluster,
    auditBrand, brandCorsPlan, CLEAN_FIRST, planCleanFirst,
    subtitleMenu, subtitleHitAt, subtitleFileLabel,
    START_DEADLINE, startDeadlinePlan, ttffBudgetReport, raceWithDeadline,
    evidenceExportSummary,
    HARDSUB, hardsubBandBox, hardsubSample, hardsubVerdict, sigDistance, boxIou,
    WORKS_LIMIT, personWorksQuery, worksRowsFromBindings,
    applyWorkLabels, pickPersonEntity,
    adultContentReason, isAdultContent, filterAdultContent,
    isAdultPlugin, isAdultCandidate,
    animationKind, isAnimeWork, isAnimationWork, isAnimatedWork, navPush,
    ANIME_LIB_STATUSES, animeLibStatus, animeMatches, sortAnime,
    seasonsOf, seasonSummary, seasonIndexEntry, isDerivedSeason,
    seasonSelectorPlan, seasonPageArt,
    expandSeasonEntries, dedupeCatalogEntries, relationKind, isSeasonRelation,
    relationGroup, groupRelatedWorks, honestMatch,
    normalizeSource, dedupeSources, createRegistry,
    selectSource, PlaybackSession, DEFAULT_POLICY,
    titleMatchScore, resultMatchScore, explicitEpisodeNumbers, durationMismatch, explicitSeasonOf, seasonPartOf, episodeIdentityConflict, seasonPartMapping, franchiseCore, franchiseOrderKey, compareFranchiseOrder, normalizeEpisodes, slimStoredItem, coreTitle, huntTitleQueries, huntQueryPlan,
    huntLaneTargetMs, resultSlugTitle, dubQueries,
    bayesianRate, serverHealthScore,
    mmrRerank, interleaveByHost,
    configFingerprint, discoveryCacheKey, summarizeReadiness, nextEpisodeOf, nextEpisodeTarget,
    preparationIdentity, probeVerdict, preparationPhase,
    pickValidationCandidate, validationPlan, reorderUntriedTail, preparationAccepts,
    createFullscreenSequencer, createPlaybackSessions,
    createLazyScriptLoader, scrubGoogleAccount, accountNamespaceId,
    libraryNamespacePlan, createBoundedCache, createSingleFlight,
    libraryHash, mergeStatusStore, withTimeout,
    mergeTombstones, diffTombstones, filterTombstoned,
    sourceIdentity, canonicalServerLabel, canonicalServerKey,
    mergeServerStats, decideHlsRecovery, stallTimeoutMs,
    stallDeadlineMs, stallProgressDeadline, failoverOrderAfterStall,
    firstFrameGateActive,
    clampSeekTarget, audioTrackIndexForLang, fragmentSample,
    TTFF_STAGES, createPlaybackTiming, normalizeAnimeThemes,
    keepLateAnswer, searchBudgetMs, WEBVIEW_BUDGET_MS, WEBVIEW_MARGIN_MS,
    enrichmentGateActive,
    rememberHostOf, rememberedSourceEntry, orderProvidersForTitle,
    providerSpeedClass, planProviderOrder, hlsFragmentTimeoutMs,
    mp4TrackLangs, mp4DurationSeconds, mp4MvhdInfo, audioLangsOfTracks, audioLangCode, AUDIO_LANG_ALIASES,
    trailerEvidence,
    laneEpisode, startBudgetEstimate, startSeedBps, climbLevel, startLevelPick,
    pinnedStartLevel, prepDrainDecision,
    startupBudgetMs, isAutoQualityValue,
    bwSamplePush, bwSampleMedian,
    youtubeTrailerEmbedUrl, huntShouldStop, releaseState, huntCommitState, freshHuntNew, prepStuckStage,
    tvTypesMatchTitle, tvmazeSearchTitles, pickTvmazeSeason,
    sideStoryItems, ageFromDates, sanitizeCharacterAge,
    sanitizeCharacterFacts, castLookupEligible, charBioPlan,
    favoriteEpisodeKey,
    normalizeFavoriteEpisode, normalizeFavoriteEpisodes,
    toggleFavoriteEpisode, sourcePriorityScore,
    toastFamily, shouldShowToast,
    streamUrlExpiry, candidateCacheDecision, candidateMetadata,
    mergeCandidatePublish, createTimerBag,
    viewportPrefetchPlan, laneReleaseMs, summarizeTtffSamples,
    SERVER_MEMORY_VERSION, decayServerStats, migrateServerMemory,
    pruneServerMemory, streamProtocol, serverScopeKeys,
    classifyPlaybackFailure, recordServerMemory, applyHuntOutcome,
    recordHuntMemory, serverReliability,
    providerReliability, planServerTiers, serverMemoryDiagnostics,
    arabicTokens, arabicTitleMatches, arabicQueryVariants,
    formatLabel, playerFullscreenPlan,
    nativeEofVerdict, nativeTrackSelected, panelShrunkRect,
    failureReasonCategory, failureAttribution, sourceAttemptLine, hlsFailureStage, formatPenalty,
    classifyStreamResponse, validateHlsPlaylist, validateDashManifest,
    sanitizeStreamHeaders, headerContextKey, validSessionId,
    stripCandidateSecrets, sanitizeCandidateForCache, candidateState, mapBounded, isNonTransientFailure, syncConsentGate, currentAnimeSeason, seasonAnimeTitle,
    heroScore, selectHeroes, mergePagedItems, filterSeasonCatalog, overviewPlan, qualityOptions,
    artUpgradeUrl, isStripBanner,
    genericEpisodeName, streamingEpisodeRow, episodeArtNeeds, mergeEpisodeMetadata,
    rowsForWork,
    normalizeTrackLanguages, formatErrorDiagnostic, formatLogLine, safeLogUrl,
    classifyExtractFailure, filmSourceState, filmSourcePolicy,
    createDedupedTaskPool, PLAYBACK_METRICS_VERSION,
    sanitizePlaybackMetrics, recordPlaybackMetric,
    summarizePlaybackMetrics,
    EXTENSION_COMPAT_CLASSES, classifyExtension, excludedPlaybackSource,
    extensionCompatibilitySummary,
    PLUGIN_HOST_REJECT, pluginHostRejected, pluginNameRatio,
    PLUGIN_WIN_THRESHOLD, recordPluginWin, isPromotedSpec,
    orderExtensionsByPromotion, learnedHostFromResults,
    recordDirectMp4, directMp4Count,
    pluginHostCandidates, pickPluginDomain, zipDirectory, zipEntryBytes,
    pluginDomainFromArchive,
    recordDomainHealth, domainOutcomeFor, domainResting, domainKey, planExtensionHunt, deepRescueNeeded,
    normalizeRepoUrl, normalizeRepositoryIndex, mergeRepositoryRefresh,
    repositoryBackoffMs, repositoryHealth, aggregateExtensions,
    THEMES, THEME_FONTS, themeById, validateTheme,
    resolveTheme, contrastRatio, shadeHex,
    shouldShowWelcome, runtimeLabelFor,
    autoSubtitleLang, dubKindFromEmbedUrl, cinemetaEpisodeRows,
    normalizeHistoryId, normalizeEpisodeLabel, historyKeyOf, dedupeHistory,
    mergeEpisodeLists, carryStoredEpisodes, seasonAiringCounts,
    partNameFromEpisode, tvmazePartAccepted, titleCaseShouting,
    mergeEpisodeLists,
    episodeShapeLine, assignUnnumberedSeasons, unassignedBulkLine,
    isFinishedProgress, shouldStoreResume, RESUME_MIN_SEC, FINISHED_TAIL_SEC, FINISHED_RATIO,
    audioKindOf, dubMatches, availableAudioKinds, durationMismatchDetail };
});
