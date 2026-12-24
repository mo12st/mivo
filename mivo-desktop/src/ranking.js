// Source ranking: which found stream is tried first.
//
// The policy that decides the order the player attempts sources in: a chosen dub
// first, then a composite of quality, a remembered preference, bounded server
// reputation, native-over-embed, a probe-validated candidate, seekability, a
// container WebView2 can decode, and discovery order - then host interleaving so
// failover does not retry the same dead host.
//
// Pure policy: everything it reads from the app (the adult filter, the quality
// score, server memory, dub matching, the format penalty, host interleaving) is
// passed in, so the ordering can be tested without a player.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MivoRanking = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // Arabic providers are excluded upstream entirely (his
  // 2026-12-19 order: no Arabic sources at all); this group only
  // classifies presumed-dirty if one ever slips through. The classification stays factual: every
  // provider in src-tauri/src/lib.rs declares its own language
  // ("ar" | "en"), the list below is exactly the ones that say "ar",
  // and tests/v1844.test.js fails if the list and the table ever
  // disagree, so the group can never drift silently. The ORDER is the
  // policy; the GROUP is the fact.
  const ARABIC_PROVIDERS = [
    // language: "ar" in the provider table
    "topcinema", "egibest", "aradrama", "lodynet",
    "conanaraby", "aflaam", "stardima", "anime4up", "faselhd",
    "wecima", "mycimaprovider", "shahid4u", "cimalight", "cinemana",
    "akwam", "egydead", "tuktukcima", "cimaclub", "witanime",
    "animerco", "animewitcher",
  ];
  const ARABIC_SET = new Set(ARABIC_PROVIDERS);
  function providerGroup(name) {
    // Compact + prefix (v1.8.123): "TopCinema HD" / "AkwamHD" are
    // the same Arabic provider with a suffix, not a foreign source.
    const key = String(name || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
    if (!key) return "foreign";
    for (const t of ARABIC_SET) if (key === t || key.startsWith(t)) return "ar";
    return "foreign";
  }
  // Rank 0 goes out first. Foreign providers are 0, Arabic 1: an
  // Arabic source only leads when nothing foreign is available, which
  // is the reliability call he made.
  function groupRank(name) {
    return providerGroup(name) === "ar" ? 1 : 0;
  }

  // How much a label/host brand hint costs. Bounded on purpose: one
  // quality step is hundreds of qScore points, so a hint can only
  // reorder candidates that were otherwise equal.
  const BRAND_HINT_PENALTY = 120;

  // ---- clean picture is a ranking tier, not a hope ----
  // His rule: no site logo/watermark on the picture and no burned-in
  // subtitles; Arabic subtitles are added by the app over the video,
  // so a file with soft tracks (or none) is the clean one, and a
  // clean source beats a faster dirty one. Cleanliness is evidence,
  // in this order: an explicit verdict carried on the candidate
  // (frame-checked, or the viewer's own "picture is not clean"
  // report remembered per provider+host), hard-sub/watermark words
  // in the candidate's own labels, a provider+variant already
  // frame-proven dirty, then soft subtitle tracks as a clean signal.
  // Anything else is UNKNOWN, never assumed clean: unknown sits
  // between clean and dirty, and dirty is only tried when nothing
  // cleaner exists. Frame evidence on record: AnimeGG sub carried
  // burned English subtitles plus an animeultima watermark at
  // 300s/720s (2026-12-18); its dub had neither, so only the sub
  // variant is marked.
  const DIRTY_WORDS = /hard[\s-]?sub|burned|burnt[\s-]?in|watermark|latanime|animeultima|ترجمة محروقة|مترجمة محروقة|علامة مائية/i;
  // v1.8.127: "no subs" proves no burned subtitles, not no
  // watermark; it is no longer clean evidence. Only an explicit
  // verdict or a proven-clean extractor family certifies clean.
  function cleanlinessOf(c) {
    if (!c || typeof c !== "object") return "unknown";
    const verdict = String(c.cleanliness || "").toLowerCase();
    if (verdict === "clean" || verdict === "dirty") return verdict;
    if (c.clean === true) return "clean";
    if (c.clean === false || c.hardSub || c.watermark) return "dirty";
    // Stream properties only (v1.8.123): the work's title/name must
    // never certify or condemn a stream ("The Clean Room" is not a
    // clean stream). Dirty words also count in host/path.
    const text = [c.label, c.source, c.audioLabel]
      .filter(Boolean).join(" ");
    if (DIRTY_WORDS.test(text) || DIRTY_WORDS.test(String(c.name || ""))
        || DIRTY_WORDS.test(String(c.url || ""))
        || DIRTY_WORDS.test(String(c.rawUrl || ""))) return "dirty";
    const src = String(c.source || c.label || "").trim().toLowerCase();
    if (src === "animegg" && !/\bdub\b|مدبلج/i.test(text)) return "dirty";
    // Soft subtitle tracks prove nothing about a burned logo, so
    // they no longer read as clean; only explicit clean wording or
    // a real verdict does. Unknown stays unknown.
    // Arabic-presumed-dirty before clean words (v1.8.122): an
    // Arabic source labelling itself "clean" must not self-certify
    // past the hardsub presumption. Named dub stays exempt.
    if (providerGroup(c.source || c.label) === "ar"
        && !/\bdub\b|مدبلج/i.test(text)) return "dirty";
    // Evidence-proven clean families (v1.8.121): Vidrift direct HLS
    // (frame-checked clean on his titles, no watermark/hardsub) and
    // Miruro merged sub+dub HLS (anime near-perfect on his PC, HLS
    // dub tracks). A viewer verdict above still overrides, and dirty
    // words above still win. This turns the common foreign stream
    // from unknown into verified-clean, so the start deadline can
    // commit it immediately instead of waiting out the reserve.
    // Host equality, not substring (v1.8.122): evil.example/vidrift
    // must not inherit Vidrift's verified-clean evidence.
    const hostOf = (u) => String(u || "").toLowerCase()
      .replace(/^https?:\/\//, "").split(/[/?#]/)[0].split(":")[0];
    // v1.8.127: the real candidate shape is url=local proxy,
    // rawUrl=CDN, referer=extractor page. Host-checking url/
    // rawUrl alone classified every real Miruro/Vidrift stream
    // unknown, costing the 900ms grace + probe + no fast commit
    // on the common foreign stream. The referer is set by our
    // own extractor from the page it extracted, so its host is
    // the same evidence class as the stream host.
    const hosts = [c.url, c.rawUrl, c.referer].map(hostOf).filter(Boolean);
    const srcName = String(c.source || c.label || "").trim().toLowerCase();
    if (hosts.some((h) => h === "vidrift.net" || h.endsWith(".vidrift.net")
        || h === "miruro.tv" || h.endsWith(".miruro.tv")
        || h === "miruro.com" || h.endsWith(".miruro.com")
        || h === "miruro.to" || h.endsWith(".miruro.to"))
        ) return "clean"; // host evidence only; name never self-certifies (v1.8.123)
    return "unknown";
  }
  const cleanRank = (c) =>
    cleanlinessOf(c) === "clean" ? 2 : cleanlinessOf(c) === "dirty" ? 0 : 1;
  // Apply remembered viewer verdicts ({ "provider|host": "dirty" })
  // onto candidates before ranking. Pure: returns annotated copies
  // only where a verdict exists, never mutates the input list.
  function applyCleanlinessMemory(list, memory, keyOf) {
    if (!memory || typeof keyOf !== "function") return list;
    return (list || []).map((c) => {
      const verdict = memory[keyOf(c)];
      return verdict === "clean" || verdict === "dirty"
        ? { ...c, cleanliness: verdict } : c;
    });
  }

  function createRanking(deps) {
    // The group policy is the module's own by default; a caller may
    // inject another one (tests, or a future per-user list).
    const groupOf = typeof deps.groupRank === "function" ? deps.groupRank : groupRank;
    // dubLang is still accepted so callers do not have to change, and is
    // deliberately unused: a dub is chosen from the player, never promoted
    // by a setting.
    function rankCandidates(list, preferred = "", ctx = null, dubLang = "") {
      // v1.8.27: a candidate already proven non-media (JSON/HTML
      // error page, unsupported container/codec) never ranks again --
      // his log retried the same Aniworld JSON candidate in a new
      // session. Explicit manual pick from the Sources sheet bypasses
      // ranking and may still revisit it.
      list = deps.visible(list).filter((c) =>
        !(c.failureCategory && deps.isNonTransientFailure
          && deps.isNonTransientFailure(c.failureCategory)));
      // v1.8.148: how many streams a provider actually has in hand.
      // His 16:28 log: Miruro answered eight streams and AniWatch one,
      // and the play went to AniWatch. Breadth is failover room, so it
      // breaks near-ties only: it can never outrank a quality step, a
      // clean picture, or a recorded verdict.
      const breadth = new Map();
      for (const c of list) {
        const k = String(c.source || c.label || "").toLowerCase().trim();
        breadth.set(k, (breadth.get(k) || 0) + 1);
      }
      const breadthOf = (c) =>
        breadth.get(String(c.source || c.label || "").toLowerCase().trim()) || 1;
      const kindRank = (c) => c.native ? 0 : 1;
      // Fast seek: segmented HLS and range-served mp4 scrub instantly.
      const seekRank = (c) => (c.hls || /\.m3u8/i.test(c.rawUrl || c.url)) ? 3
        : /\.mp4/i.test(c.rawUrl || c.url) ? 2 : 1;
      // v1.8.48: a playable-sized direct MP4 starts ahead of HLS
      // (partial buffer versus a whole segment). It outranks the 12
      // points HLS gets for seeking, but nothing else.
      const bwNow = deps.bwBps ? deps.bwBps() : (ctx && ctx.bwBps) || 0;
      const composite = (c) => deps.qScore(c)
        + firstFrameBonus(c, bwNow, deps.qNum)
        + (c.url === preferred ? 180 : 0)
        // Reputation is bounded: quality and chosen audio are separate
        // dimensions and must not be buried by health history.
        + Math.max(-180, Math.min(180, deps.serverScore(c, ctx)))
        + (c.native ? 35 : 0)
        // v1.8.25: a probe-validated prepared candidate starts first;
        // bounded so a chosen dub (separate tier) still outranks it.
        + (c.validationState === "prepared" ? 90 : 0)
        + seekRank(c) * 12
        // A branded hint: enough to lose a near-tie, never enough to
        // cost a whole quality step.
        - brandHint(c) * BRAND_HINT_PENALTY
        // v1.7.2: containers WebView2 cannot decode (mkv/avi/flv…)
        // sink below playable ones instead of burning attempt #1
        // with unsupported-format; still tried if nothing else.
        - (deps.formatPenalty ? deps.formatPenalty(c.rawUrl || c.url) : 0)
        - (c.order ?? 99) * 2
        + Math.min(60, 15 * (breadthOf(c) - 1));
      // Audio tier (v1.8.44): the ORIGINAL track ranks above any dub, and
      // that is the whole audio policy. His rule: a dub is only ever
      // chosen in the player, so a dub language in settings must not
      // promote anything - the v1.8.41/v1.8.42 dubLang tier is gone, not
      // demoted. Ranking is original audio plus provider reliability;
      // the player's own track list is where a dub gets picked.
      const tierOf = (c) => {
        if (!deps.audioKind) return 0;
        return deps.audioKind(c) === "original" ? 1 : 0;
      };
      // v1.8.74: a stream whose mark the corner sampler SAW ranks
      // below every clean one, whatever its quality. His first
      // requirement is a clean picture, and a confirmed brand is
      // evidence, not a guess. A label/host hint is not evidence
      // enough to cost him quality: it is a bounded composite
      // penalty below, so it only breaks near-ties.
      // Both of these only ever change the ORDER. Neither is a filter:
      // the list that comes in is the list that comes out, and a sort
      // that throws would take the whole ranking with it, so a brand
      // signal that misbehaves reads as "no signal".
      const brandSig = (c) => {
        if (!deps.brandOf) return null;
        try { return deps.brandOf(c) || null; } catch { return null; }
      };
      const brandStrength = (c) => {
        const sig = brandSig(c);
        return sig && sig.strength === "pixels" ? 1 : 0;
      };
      const brandHint = (c) => {
        const sig = brandSig(c);
        return sig && sig.branded && sig.strength !== "pixels" ? 1 : 0;
      };
      // Item 7: a stream with subtitles burned into the picture is the
      // same kind of fact as a site mark. It sits in the same tier, and
      // the caller decides whether it is on at all - hardsubOf returns
      // null until the thresholds are validated on real files, so this
      // is inert by default.
      const hardStrength = (c) => {
        if (!deps.hardsubOf) return 0;
        try { return deps.hardsubOf(c) ? 1 : 0; } catch { return 0; }
      };
      const sorted = [...list].sort((a, b) =>
        (tierOf(b) - tierOf(a)) ||
        // Clean picture beats speed and quality: a proven-clean
        // candidate leads, unknown next, proven-dirty (logo or
        // burned subtitles) only when nothing cleaner exists. Inside
        // one cleanliness tier, a pixel-proven brand / burned-sub
        // signal (stack) still sinks below an unmarked candidate.
        (cleanRank(b) - cleanRank(a)) ||
        (brandStrength(a) - brandStrength(b)) ||
        (hardStrength(a) - hardStrength(b)) ||
        // v1.8.44: inside the same audio tier a foreign provider beats an
        // Arabic one (Arabic last: his reliability call). Measured speed
        // and the remembered winner still order candidates *within*
        // each group (composite below).
        (groupOf(a.source || a.label) - groupOf(b.source || b.label)) ||
        (composite(b) - composite(a)) ||
        (kindRank(a) - kindRank(b)));
      // Failover diversity: alternate hosts after the winner so the
      // next-server chain is not the same dead host repeatedly. A
      // chosen-dub winner stays first regardless.
      if (!deps.interleaveByHost) return sorted;
      // Interleave inside each (audio, cleanliness, brand, hardsub) tier only, so
      // host diversity can never promote a dirty candidate above a
      // clean one or a dub above the original.
      const tiers = new Map();
      for (const c of sorted) {
        const k = tierOf(c) + ":" + cleanRank(c) + ":" + brandStrength(c) + ":" + hardStrength(c)
          + ":" + groupOf(c.source || c.label);
        if (!tiers.has(k)) tiers.set(k, []);
        tiers.get(k).push(c);
      }
      return [...tiers.values()]
        .flatMap((group) => deps.interleaveByHost(group, deps.hostOf));
    }

    return { rankCandidates };
  }

  // ---- v1.8.48: first frame, then seek ----
  // Measured on a real watch page (Akwam, Up 2009): their player is
  // handed a direct faststart MP4 and renders from the first few
  // hundred KB, while our HLS path must receive a whole segment before
  // it can show one frame - 5.07MB for 1080p at ten-second segments.
  // So a direct MP4 that the measured line can actually sustain starts
  // ahead of an HLS candidate of the same quality. An MP4 bigger than
  // the line can carry does not get that place: HLS can start on a
  // small rendition and climb, one 1.8GB file cannot.
  function sustainableQuality(bwBps) {
    const bw = Number(bwBps) || 0;
    if (!bw) return 0; // nothing measured: never guess in favour of a big file
    if (bw >= 4000000) return 1080;
    if (bw >= 2500000) return 720;
    if (bw >= 1200000) return 480;
    return 360;
  }
  function firstFrameBonus(c, bwBps, qNum) {
    const url = String(c?.rawUrl || c?.url || "");
    if (!/\.mp4(\?|$)/i.test(url)) return 0;
    const cap = sustainableQuality(bwBps);
    if (!cap) return 0;
    const q = Number(qNum ? qNum(c) : c?.qualityNum) || 0;
    return q && q > cap ? 0 : 40;
  }

  // ---- v1.8.53: the core sources go first ----
  // His shape: a very wide pool, but a small fixed head that is almost
  // certain to carry the title. Measured coverage 2026-12-17 - Akwam
  // 18/20 on films and series, HiAnime 10/10 on anime at 0.45s,
  // GogoAnime the fastest of the rest once its search shape is right.
  // MyCima measured 10/20 but is deliberately NOT in the tier: its
  // base was a shell (mycima.io answered 200 with links pointing at
  // mycima.fly) and its own search form targets a page that returns
  // no result anchors over a plain GET. A core that answers nothing
  // is worse than no core, because it takes a fast-lane slot.
  // The tier is a HEAD on the existing order, never a new order: the
  // rest of the pool keeps exactly what planProviderOrder decided.
  // v1.8.98: his direction is foreign clean sources matched to
  // content (anime near-perfect via Miruro; movies still fell to
  // branded Arabic because the foreign lane started behind the
  // Arabic core and its answer landed after the deadline). The
  // foreign clean sources head the hunt now; Arabic sources stay
  // in the pool as last resort, nobody is dropped.
  const CORE_TIER = { film: ["SFlix", "HydraHD"],
    anime: ["Miruro", "AniWatch", "Anikoto"] };
  const coreKey = (n) => String(n || "").trim().toLowerCase();
  function coreTierOf(name, opts = {}) {
    const key = coreKey(name);
    if (!key) return null;
    const list = opts.anime ? CORE_TIER.anime : CORE_TIER.film;
    return list.some((c) => coreKey(c) === key) ? (opts.anime ? "anime" : "film") : null;
  }
  // Breaker state: { <key>: { fails, demoted } }. Two consecutive HARD
  // fails (no answer at all: DNS/TLS/timeout) demote a core for the app
  // session; any answer at all clears it. Pure: returns the next state
  // and never mutates the one it was given.
  //
  // This is a SEARCH-stage signal and deliberately nothing else. A
  // playback rejection (invalid response, a dead embed, a candidate the
  // player refused) is the last-resort mechanism's business: it is
  // counted per work, it gets one turn, and a second rejection for the
  // same provider ends that work. If the breaker also counted those,
  // two mechanisms would react to the same event and a provider that
  // answered a search but handed one bad candidate would lose its core
  // slot for the whole session. So a provider that answered keeps its
  // slot here even when its candidates were rejected downstream; the
  // gap that leaves (a core that always answers and never plays) needs
  // its own playback-fed signal, not this one.
  const CORE_HARD_FAIL_LIMIT = 2;
  function recordCoreOutcome(state, name, outcome) {
    const key = coreKey(name);
    if (!key) return state;
    const prev = (state && state[key]) || { fails: 0, demoted: false };
    const next = (outcome === "ok" || outcome === "soft")
      ? { fails: 0, demoted: false }
      : { fails: (prev.fails || 0) + 1, demoted: (prev.fails || 0) + 1 >= CORE_HARD_FAIL_LIMIT };
    return { ...(state || {}), [key]: next };
  }
  // The breaker is a latch: a demoted core is never asked again, so it
  // never produces an outcome, so it is never un-demoted. His 16:28 log
  // is the shape - Miruro extracting eight streams all session while
  // never being in the plan. Every user-initiated play revives the
  // demoted cores once; one answer of any kind clears the record.
  function reviveCores(state) {
    const out = {};
    for (const [k, rec] of Object.entries(state || {})) {
      out[k] = rec && rec.demoted ? { fails: rec.fails || 0, demoted: false } : rec;
    }
    return out;
  }
  function coreBreakerOpen(state, name) {
    const rec = state && state[coreKey(name)];
    return !!(rec && rec.demoted);
  }
  // Head the hunt with the cores still standing, in declared order,
  // then everything else exactly as it arrived. Nobody is dropped: a
  // demoted core simply loses its slot to the next source, which is
  // the whole point of the breaker.
  function planCoreOrder(providers, state, opts = {}) {
    const list = Array.isArray(providers) ? providers : [];
    const names = opts.anime ? CORE_TIER.anime : CORE_TIER.film;
    const byKey = new Map();
    for (const p of list) {
      const key = coreKey(p?.internalName || p?.name);
      if (key && !byKey.has(key)) byKey.set(key, p);
    }
    const head = [], cores = [], demoted = [], used = new Set();
    for (const name of names) {
      const p = byKey.get(coreKey(name));
      if (!p) continue;
      if (coreBreakerOpen(state, name)) { demoted.push(name); continue; }
      head.push(p); cores.push(name); used.add(coreKey(name));
    }
    const rest = list.filter((p) => !used.has(coreKey(p?.internalName || p?.name)));
    return { order: [...head, ...rest], cores, demoted };
  }

  return { createRanking, providerGroup, groupRank, BRAND_HINT_PENALTY,
    cleanlinessOf, cleanRank, applyCleanlinessMemory,
    CORE_TIER, CORE_HARD_FAIL_LIMIT, coreTierOf, recordCoreOutcome,
    coreBreakerOpen, planCoreOrder, reviveCores,
    sustainableQuality, firstFrameBonus,
    ARABIC_PROVIDERS: [...ARABIC_PROVIDERS] };
});
