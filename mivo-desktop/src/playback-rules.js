// The six playback rules as pure policy, executed by tests with real
// shapes instead of grepped for in main.js:
//
//  1. Clean picture (no site logo/watermark, no burned-in subtitles;
//     a clean source beats a faster dirty one) — ranking.js owns the
//     tier, this module owns the late clean upgrade and dub filtering.
//  2. Every subtitle that exists is listed and playable: online hits
//     (every track, not one per language), tracks carried by the
//     streams themselves, and in-stream HLS tracks, merged and
//     deduped, with a fallback chain when one file fails.
//  3. Three seconds from press to first moving frame: the ceiling,
//     the probe budget that respects it, and the verdict.
//  4. One calm loading screen: no spinner, no "fetching sources",
//     a note only after a genuinely long wait.
//  5. The backdrop is tied to the player: one geometry function for
//     the watch-page pin, so backdrop and player cannot separate.
//  6. Clean dubbing only: a dub that does not exist is never
//     offered, and a proven-dirty dub is never offered either.
//
// Pure: cleanliness/audio verdicts are injected by the caller.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MivoPlaybackRules = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // ---- rule 3: the 3s ceiling ----
  const FIRST_FRAME_CEILING_MS = 3000;
  // The pre-play probe gate may spend at most what is left of the
  // ceiling after reserving time for the first frame itself. A cold
  // hunt that already ate the budget leaves the probe 0ms (inconclusive
  // proceeds, as before); an instant cached Play keeps the full
  // 1.1s gate that rejects HTML/JSON endpoints before the player.
  function probeBudgetMs(elapsedMs, ceilingMs = FIRST_FRAME_CEILING_MS) {
    const elapsed = Math.max(0, Number(elapsedMs) || 0);
    const reserve = 900;
    // v1.8.95 (his 2026-12-19 log): once the ceiling is already
    // missed, a 0ms gate let wrong-work short streams (1663s for a
    // 7980s film) burn full attempts. The ceiling is gone; an 800ms
    // recovery probe is cheaper than a 7-20s wrong attempt.
    // v1.8.127: the recovery probe is bounded. It used to stay
    // 800ms forever, so every failover long past the ceiling
    // paid a serial probe before the manifest hls.js fetches
    // anyway. Past ceiling+3s the player starts directly.
    if (elapsed >= ceilingMs + 3000) return 0;
    if (elapsed >= ceilingMs - reserve) return 800;
    return Math.max(0, Math.min(1100, ceilingMs - reserve - elapsed)); // v1.8.132 cap 1500->1100
  }
  function firstFrameVerdict(clickAt, firstFrameAt,
      ceilingMs = FIRST_FRAME_CEILING_MS) {
    const ms = Math.max(0, (Number(firstFrameAt) || 0)
      - (Number(clickAt) || 0));
    return { ms, ceilingMs, ok: ms <= ceilingMs };
  }

  // ---- rule 4: one calm loading screen ----
  // The same backdrop + hairline from press to first frame. No
  // spinner ever, no source-search wording ever; one quiet note
  // only when the wait is genuinely long.
  function loadingPlan(elapsedMs) {
    return {
      spinner: false,
      sourceWording: false,
      showNote: (Number(elapsedMs) || 0) > 8000,
    };
  }
  // The backdrop that fills the loading frame and stays tied to the
  // player. Catalogue items carry backdrop_url/poster_url; the hunt
  // shell once read item.poster/background/artwork, which catalogue
  // items do not have, so the "poster" loading screen was a black
  // box. Every shape the app actually produces is read here.
  function backdropFor(item) {
    if (!item || typeof item !== "object") return "";
    return item.backdrop_url || item.background || item.backdrop
      || item.poster_url || item.poster || item.artwork || "";
  }

  // ---- rule 5: backdrop tied to the player ----
  // Watch-page pin geometry: the fixed player sits exactly on its
  // slot rect, clipped to the scrolling view. One function, called
  // on scroll/resize/layout and every animation frame while the
  // watch page is up, so the player (and the backdrop layer inside
  // it) can never drift away from the slot it belongs to.
  function watchPinRect(slot, view) {
    const clip = {
      top: Math.max(0, view.top - slot.top),
      bottom: Math.max(0, slot.bottom - view.bottom),
      left: Math.max(0, view.left - slot.left),
      right: Math.max(0, slot.right - view.right),
    };
    const clipped = clip.top || clip.bottom || clip.left || clip.right;
    return {
      left: slot.left, top: slot.top,
      width: slot.width, height: slot.height,
      clipPath: clipped
        ? `inset(${clip.top}px ${clip.right}px ${clip.bottom}px `
          + `${clip.left}px round 16px)`
        : "",
    };
  }
  const pinChanged = (a, b) => !a || !b
    || Math.abs(a.left - b.left) > 0.5 || Math.abs(a.top - b.top) > 0.5
    || Math.abs(a.width - b.width) > 0.5
    || Math.abs(a.height - b.height) > 0.5
    || a.clipPath !== b.clipPath;

  // ---- rule 2: every subtitle that exists ----
  const LANG3 = { ara: "ar", eng: "en", fre: "fr", fra: "fr",
    spa: "es", ger: "de", deu: "de", ita: "it", por: "pt",
    rus: "ru", tur: "tr", per: "fa", fas: "fa", urd: "ur",
    hin: "hi", jpn: "ja", kor: "ko", chi: "zh", zho: "zh",
    dut: "nl", nld: "nl", pol: "pl", swe: "sv", dan: "da",
    nor: "no", fin: "fi", cze: "cs", ces: "cs", slo: "sk",
    slk: "sk", hun: "hu", rum: "ro", ron: "ro", bul: "bg",
    hrv: "hr", srp: "sr", ukr: "uk", ell: "el", gre: "el",
    heb: "he", ind: "id", may: "ms", msa: "ms", tha: "th",
    vie: "vi", ben: "bn", tam: "ta", tel: "te", mal: "ml",
    kan: "kn", pan: "pa", mar: "mr", fil: "fil", tgl: "fil",
    kur: "ku", pus: "ps", amh: "am", swa: "sw", lit: "lt",
    lav: "lv", est: "et", slv: "sl", mac: "mk", mkd: "mk",
    alb: "sq", sqi: "sq", geo: "ka", kat: "ka", arm: "hy",
    hye: "hy", aze: "az", kaz: "kk", uzb: "uz", cat: "ca",
    baq: "eu", eus: "eu", glg: "gl", ice: "is", isl: "is",
    pob: "pt", pb: "pt" };
  function normalizeLangCode(raw) {
    const s = String(raw || "").trim().toLowerCase()
      .replace(/_/g, "-");
    if (!s) return "";
    if (LANG3[s]) return LANG3[s];
    const head = s.split("-")[0];
    return LANG3[head] || head;
  }
  // Online hits for one language, best first, ALL of them kept:
  // a release that names the title first, then most downloaded.
  // The old panel showed one row per language and loaded hits[0];
  // a dead first file meant "subtitles fail" while nineteen more
  // Arabic tracks sat unlisted.
  function orderedSubHits(hits, title) {
    const words = String(title || "").toLowerCase()
      .split(/[^a-z0-9]+/).filter((w) => w.length > 3);
    const score = (h) => {
      const rel = String(h?.release || "").toLowerCase();
      return (words.some((w) => rel.includes(w)) ? 1e9 : 0)
        + (Number(h?.downloads) || 0);
    };
    return [...(hits || [])].sort((a, b) => score(b) - score(a));
  }
  // Merge hits from EVERY subtitle service that answered, not the
  // first service with a non-empty list: a track that exists only
  // on the second service is still a track that exists (rule 2).
  // Deduped by download identity; two files of one language with
  // different identities both stay.
  function mergeSubHits(lists) {
    const out = [], seen = new Set();
    for (const list of lists || []) {
      for (const hit of list || []) {
        if (!hit || typeof hit !== "object") continue;
        const id = hit.download_url || hit.file_id
          || ((hit.release || hit.name || "") + "|" + (hit.source || ""));
        if (!id || id === "|" || seen.has(String(id))) continue;
        seen.add(String(id)); out.push(hit);
      }
    }
    return out;
  }
  // Merge every subtitle source into one option list:
  //  - hitsByLang: { ar: [hit...], en: [...] } from online search
  //  - streamTracks: tracks carried by the found streams
  //    ({lang|language, url, label|name} — Stremio/extractor shape)
  //  - hlsTracks: in-stream renditions ({lang, name})
  // Only playable options are listed: an online hit needs a
  // download route, a stream track needs a URL. Deduped by
  // language + identity, never by language alone.
  function subtitleOptions({ hitsByLang = {}, streamTracks = [],
      hlsTracks = [], title = "", preferred = "" } = {}) {
    const out = [], seen = new Set();
    const push = (opt) => {
      if (!opt.lang || seen.has(opt.key)) return;
      seen.add(opt.key); out.push(opt);
    };
    (hlsTracks || []).forEach((tr, i) => {
      const lang = normalizeLangCode(tr?.lang) || "und";
      // Forced is a property of the track, not a separate list: the
      // stream marks it, the row says so (his 2026-12-24 rule).
      const forced = !!(tr?.forced || /forced/i.test(String(tr?.name || "")));
      push({ key: `hls:${i}`, lang, origin: "hls", hlsIndex: i,
        forced, label: tr?.name || tr?.lang || "" });
    });
    for (const tr of streamTracks || []) {
      if (!tr || typeof tr !== "object") continue;
      const url = tr.url || tr.download_url || tr.file || "";
      if (!/^https?:\/\//i.test(url)) continue;
      const lang = normalizeLangCode(tr.lang || tr.language
        || tr.srclang) || "und";
      push({ key: `stream:${lang}:${url}`, lang, origin: "stream",
        forced: !!tr.forced || /forced/i.test(String(tr.label || tr.name || "")),
        url, label: tr.label || tr.name || tr.release || "" });
    }
    for (const [rawLang, hits] of Object.entries(hitsByLang || {})) {
      const lang = normalizeLangCode(rawLang);
      if (!lang) continue;
      for (const hit of orderedSubHits(hits, title)) {
        const id = hit?.download_url || hit?.file_id;
        if (!id) continue;
        push({ key: `online:${lang}:${id}`, lang, origin: "online",
          hit, label: hit.release || "" });
      }
    }
    // Preferred language first, then Arabic, then English, then the
    // rest in discovery order; inside a language the stream's own
    // tracks (exact sync for this file) lead, then online best-first.
    const langRank = (l) => l === preferred ? 0
      : l === "ar" ? 1 : l === "en" ? 2 : 3;
    const originRank = (o) => o === "hls" ? 0 : o === "stream" ? 1 : 2;
    const sorted = out
      .map((o, i) => [o, i])
      .sort((a, b) => (langRank(a[0].lang) - langRank(b[0].lang))
        || (a[0].lang < b[0].lang ? -1 : a[0].lang > b[0].lang ? 1 : 0)
        || (originRank(a[0].origin) - originRank(b[0].origin))
        || (a[1] - b[1]))
      .map(([o]) => o);
    // Two rows the viewer cannot tell apart are a defect, not two tracks
    // (his 16:28 block: 110 exposed, 12 identical labels). Every option
    // that shares a label inside its language gets the source that
    // supplied it, so no two rows read the same.
    const byLabel = new Map();
    for (const o of sorted) {
      const k = `${o.lang}|${o.label}`;
      byLabel.set(k, (byLabel.get(k) || 0) + 1);
    }
    const seenLabel = new Map();
    for (const o of sorted) {
      const k = `${o.lang}|${o.label}`;
      if ((byLabel.get(k) || 0) < 2) continue;
      const n = (seenLabel.get(k) || 0) + 1;
      seenLabel.set(k, n);
      const prov = o.hit?.provider || o.hit?.source || o.hit?.site
        || (o.origin === "hls" ? "HLS" : o.origin === "stream" ? "stream" : "");
      const tag = prov ? String(prov).replace(/\s+/g, " ").slice(0, 18) : "";
      // A label that equals the language (or is empty) is rendered as the
      // short language name, so every such row read identically however
      // many sources it came from. Give it the source too.
      const base = o.label && o.label !== o.lang ? o.label : o.lang;
      o.label = `${base} · ${tag || n}`;
    }
    return sorted;
  }
  // Group options by language for the panel: every track stays
  // listed under its language, counts are real.
  // Every audio track the stream carries, as rows (his 2026-12-24 rule:
  // every dub, not a curated few). Three sources, all of them kept:
  // the HLS manifest's own renditions, the file's track languages, and
  // the server dubs the hunt found. An Arabic track is named by its
  // form where the stream says which (ar-EG = Egyptian, ar-SA/ar-001 =
  // Fusha, plain ar claims nothing), and a dub that comes from a site
  // is named by that site so a SpaceToon dub and an akwam dub are not
  // both just "Arabic".
  const AR_EGYPTIAN = /^ar-(eg|egp)$/;
  const AR_FUSHA = /^ar-(sa|001|xa|arb|eg-|jo|ae|kw|qa|bh|om|ye|iq|sy|lb|ps|ma|dz|tn|ly|sd)$/;
  // A language label says the language once. langName() used to return
  // "English · English" for a language whose English and native names are
  // the same word, and that duplicate lived inside the base string where
  // the row rule could not see it.
  function langLabel(name, native, uiIsArabic) {
    const n = String(name == null ? "" : name).trim();
    const nat = String(native == null ? "" : native).trim();
    if (uiIsArabic) return nat || n;
    if (!nat || nat.toLowerCase() === n.toLowerCase()) return n;
    return `${n} · ${nat}`;
  }

  // Where playback goes back to when a rendition switch fails. A failed
  // switch used to revert the track and leave the element paused at 0; the
  // old rendition and the old position are one answer.
  function audioRestorePlan(saved, now, withinMs = 15000) {
    if (!saved || !Number.isFinite(saved.at)) return null;
    if (now - saved.at > withinMs) return null;
    const pos = Number.isFinite(saved.pos) ? Math.max(0, saved.pos) : 0;
    return { pos, play: !!saved.play };
  }

  // One row names the thing once. langName() already carries both scripts
  // ("Arabic · العربية"), so appending the rendition name blindly produced
  // "English · English" and "Arabic · العربية · Arabic" - the same word
  // twice and then a third time, which reads as broken. A part is kept
  // only when it says something the parts before it do not.
  // A rendition name that is a machine identifier ("audio_1", "track-2",
  // "eng_0") is not a name a person reads; it is an id the CDN used. Such a
  // name is dropped and the row keeps the language.
  function looksMachineName(v) {
    const s = String(v == null ? "" : v).trim();
    if (!s) return false;
    if (!/^[\x20-\x7e]+$/.test(s)) return false;   // non-Latin: a real name
    if (/[()]/.test(s)) return false;                // "English (US)"
    return /[0-9_-]/.test(s);
  }

  function audioRowLabel({ base = "", form = "", name = "", site = "" } = {}) {
    const parts = [];
    const push = (v) => {
      const s = String(v == null ? "" : v).trim();
      if (!s) return;
      const low = s.toLowerCase();
      if (parts.some((p) => p.toLowerCase() === low)) return;
      if (parts.some((p) => p.toLowerCase().includes(low))) return;
      parts.push(s);
    };
    push(base);
    push(form);
    if (!looksMachineName(name)) push(name);
    push(site);
    return parts.join(" \u00b7 ");
  }

  function audioRows({ hlsTracks = [], audioLangs = [], candidates = [],
      dubKindOf = null } = {}) {
    const rows = [], seen = new Set();
    const add = (row) => {
      if (!row || seen.has(row.key)) return;
      seen.add(row.key);
      rows.push(row);
    };
    (hlsTracks || []).forEach((tr, i) => {
      const tag = String(tr?.lang || "").toLowerCase();
      const lang = normalizeLangCode(tag) || "und";
      add({ key: `hls:${i}`, origin: "hls", index: i, lang,
        form: arabicForm(tag), name: String(tr?.name || "") });
    });
    // The file's own track tags repeat what the manifest already named.
    // One row per track, not two: a language+form the manifest declared
    // is already listed and is the row that can be selected.
    const declared = new Set(rows.filter((r) => r.origin === "hls")
      .map((r) => `${r.lang}|${r.form}`));
    for (const raw of audioLangs || []) {
      const tag = String(raw || "").toLowerCase();
      const lang = normalizeLangCode(tag) || "und";
      const form = arabicForm(tag);
      if (declared.has(`${lang}|${form}`)) continue;
      declared.add(`${lang}|${form}`);
      add({ key: `file:${tag}`, origin: "file", lang, form, name: "" });
    }
    for (const c of candidates || []) {
      if (!c || c.failureCategory) continue;
      const kind = dubKindOf ? dubKindOf(c) : "";
      if (!kind || kind === "original") continue;
      const site = String(c.label || c.source || c.name || "").trim();
      add({ key: `dub:${kind}:${site}`, origin: "server", lang: kind,
        form: arabicForm(String(c.audioLang || "")), site, name: site });
    }
    return rows;
  }
  function arabicForm(tag) {
    const t = String(tag || "").toLowerCase().replace(/_/g, "-");
    if (AR_EGYPTIAN.test(t)) return "eg";
    if (AR_FUSHA.test(t)) return "fusha";
    return "";
  }
  function subtitleGroups(options) {
    const groups = [], byLang = new Map();
    for (const o of options || []) {
      if (!byLang.has(o.lang)) {
        const g = { lang: o.lang, options: [] };
        byLang.set(o.lang, g); groups.push(g);
      }
      byLang.get(o.lang).options.push(o);
    }
    // Arabic first (his rule), then the rest in discovery order. Inside a
    // language the non-forced tracks lead: a forced track is a fragment
    // for signs, not the dialogue.
    for (const g of groups)
      g.options.sort((a, b) => (a.forced ? 1 : 0) - (b.forced ? 1 : 0));
    return groups.sort((a, b) => (isArabicLang(a.lang) ? 0 : 1)
      - (isArabicLang(b.lang) ? 0 : 1));
  }
  const isArabicLang = (l) => /^ar\b|^ar-/.test(String(l || ""));

  // ---- rules 1+6: clean dubbing, late clean upgrade ----
  // Dub kinds that actually exist on clean-enough streams. A
  // proven-dirty dub (logo / burned subtitles) is not offered at
  // all; unknown is offered (not proven dirty) but ranks behind
  // clean when picking. Original always counts: it exists, and a
  // dirty original still plays when nothing cleaner does.
  function dubOptions(candidates, audioKindOf, cleanlinessOf) {
    const counts = new Map();
    for (const c of candidates || []) {
      if (c?.failureCategory) continue; // a failed dub is not offered
      const kind = audioKindOf(c);
      if (!kind) continue;
      if (kind !== "original" && cleanlinessOf(c) === "dirty")
        continue;
      counts.set(kind, (counts.get(kind) || 0) + 1);
    }
    return [...counts.entries()]
      .map(([kind, count]) => ({ kind, count }))
      .sort((a, b) => (a.kind === "original" ? -1 : 0)
        - (b.kind === "original" ? -1 : 0));
  }
  // Index of the candidate to switch to for a chosen dub: never a
  // proven-dirty dub, clean before unknown, ranked order otherwise.
  // -1 when no clean-enough stream carries it (keep hunting; the
  // panel must not promise what is not there).
  function pickDubCandidate(candidates, kind, audioKindOf,
      cleanlinessOf, currentIdx = -1) {
    let best = -1, bestRank = -1;
    (candidates || []).forEach((c, i) => {
      if (i === currentIdx || c?.failureCategory
          || audioKindOf(c) !== kind) return;
      const clean = cleanlinessOf(c);
      if (kind !== "original" && clean === "dirty") return;
      const rank = clean === "clean" ? 2 : clean === "dirty" ? 0 : 1;
      if (rank > bestRank) { bestRank = rank; best = i; }
    });
    return best;
  }
  // Playback started on the first stream that landed (rule 3); if a
  // proven-clean stream with the SAME audio arrives behind it, the
  // clean one wins (rule 1) via a seamless switch. Dirty current:
  // upgrade whenever found. Unknown current: only early, while the
  // switch is still invisible. Clean current: never move.
  function cleanUpgradeTarget(candidates, currentIdx, audioKindOf,
      cleanlinessOf, { positionSec = 0, attemptAgeMs = 0 } = {}) {
    const cur = (candidates || [])[currentIdx];
    if (!cur) return -1;
    const curClean = cleanlinessOf(cur);
    if (curClean === "clean") return -1;
    if (curClean === "unknown"
        && (positionSec > 60 || attemptAgeMs > 60000)) return -1;
    const kind = audioKindOf(cur);
    let best = -1;
    (candidates || []).forEach((c, i) => {
      if (best >= 0 || i === currentIdx || c?.failureCategory) return;
      if (audioKindOf(c) === kind && cleanlinessOf(c) === "clean")
        best = i;
    });
    return best;
  }

  // Exactly one subtitle track shows at a time, whoever owns it:
  // an in-stream HLS rendition, an external file track, or none.
  // The transitions used to be open-coded per path and asymmetric —
  // loading an external track never deselected the HLS rendition
  // (a manifest DEFAULT=YES rendition auto-shows, so both rendered
  // stacked), and picking an HLS track disabled every text track
  // AFTER selecting it, switching the pick straight back off.
  // Order is the contract: deselect/disable the other owner first,
  // then show the chosen one, so the engine's own change handler
  // sees a stable single-showing state and does not fight it.
  // env: { hls, textTracks } (textTracks array-like of {mode});
  // selection: { kind: "off" } | { kind: "hls", index }
  //          | { kind: "external", track }.
  function applySubtitleSelection(env, selection) {
    const hls = env?.hls || null;
    const tracks = env?.textTracks ? [...env.textTracks] : [];
    const kind = selection?.kind || "off";
    if (kind === "hls") {
      for (const tr of tracks) tr.mode = "disabled";
      if (hls) hls.subtitleTrack = selection.index;
      return kind;
    }
    if (hls) hls.subtitleTrack = -1;
    if (kind === "external" && selection.track) {
      for (const tr of tracks)
        if (tr !== selection.track) tr.mode = "disabled";
      selection.track.mode = "showing";
      return kind;
    }
    for (const tr of tracks) tr.mode = "disabled";
    return "off";
  }

  return { FIRST_FRAME_CEILING_MS, probeBudgetMs, firstFrameVerdict,
    loadingPlan, backdropFor, watchPinRect, pinChanged,
    normalizeLangCode, orderedSubHits, mergeSubHits, subtitleOptions,
    audioRows, audioRowLabel, looksMachineName, langLabel, audioRestorePlan,
    arabicForm, isArabicLang,
    subtitleGroups, dubOptions, pickDubCandidate,
    cleanUpgradeTarget, applySubtitleSelection };
});
