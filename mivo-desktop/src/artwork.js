// Mivo artwork fallback chain.
//
// Which image URL to try first, and in what order, for a poster or a
// backdrop. Pure policy over catalogue fields: no DOM, no storage, no Tauri.
// Extracted from main.js so the ordering can be tested instead of eyeballed -
// it decides what the user actually sees when metahub, AniList and the
// catalogue disagree, and when some of them 404.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MivoArtwork = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

const PH_GRADS = [["#761D2C", "#101012"], ["#B92D40", "#202024"], ["#28282D", "#101012"],
  ["#4A1420", "#16161A"], ["#202024", "#761D2C"], ["#101012", "#B92D40"]];
const phGrad = (title) => {
  let h = 0;
  for (const c of String(title || "mivo")) h = (h * 31 + c.codePointAt(0)) >>> 0;
  return PH_GRADS[h % PH_GRADS.length];
};
// Item 2: episode tiles without a real still get a neutral,
// varied placeholder — not the same red gradient with the
// episode number repeated on it.
const EP_PH_GRADS = [["#2B3138", "#171A1F"], ["#24333A", "#141A1E"],
  ["#33302A", "#1C1A16"], ["#2A2E3A", "#16181F"],
  ["#26332E", "#141B18"], ["#38303A", "#1E181F"],
  ["#2E3A33", "#171E1A"], ["#3A332A", "#201B14"]];
const epPhGrad = (seed) => {
  let h = 0;
  for (const c of String(seed || "mivo")) h = (h * 33 + c.codePointAt(0)) >>> 0;
  return EP_PH_GRADS[h % EP_PH_GRADS.length];
};
// Item 12: AniList covers arrive as large (47.5KB measured)
// where a metahub small poster is ~29KB. The CDN path itself
// names the size, so rewrite large/extraLarge to medium first
// (large stays the fallback; the details poster still upgrades
// to extraLarge through artUpgradeUrl, cards never do).
const anilistVariants = (url) => {
  const m = String(url || "").match(/^(https?:\/\/[^/]*anilist\.co\/.*\/cover\/)(?:extraLarge|large|medium)\/(.+)$/);
  if (!m) return [];
  return [`${m[1]}medium/${m[2]}`, `${m[1]}large/${m[2]}`];
};
const metahubVariants = (url, backdrop) => {
  const m = String(url || "").match(/^(https?:\/\/)(?:images|live)\.metahub\.space\/(poster|background|logo)\/(small|medium|large)\/(tt\d+)\/img(.*)$/);
  if (!m) return [];
  const [, scheme, kind, , id, rest] = m;
  const out = [];
  // Ultra-light (Core 2 Duo): posters decode the SMALL metahub size
  // first (~176px card), backdrops medium. Large is only a last
  // fallback if small/medium 404 — never the first decode.
  // Short chain only: every extra candidate is DOM weight and a
  // sequential 404 wait on a slow line. Small paints first,
  // medium is the quality fallback, live-host small the mirror.
  for (const size of ["small", "medium"])
    out.push(`${scheme}images.metahub.space/${kind}/${size}/${id}/img${rest}`);
  out.push(`${scheme}live.metahub.space/${kind}/small/${id}/img${rest}`);
  return out;
};
const artCandidates = (i, backdrop) => {
  const fields = backdrop
    ? [i.backdrop_url, i.poster_url, i.poster_alt_url, i.logo_url]
    : [i.poster_url, i.poster_alt_url, i.backdrop_url, i.logo_url];
  const out = [];
  const push = (u) => { if (u && !out.includes(u)) out.push(u); };
  // v1.8.28 backdrop priority: a known IMDb id means a real
  // 1920px metahub background exists ahead of an AniList banner
  // strip (1900x400) or a stretched poster. Small paints first,
  // medium upgrades in place; the banner/poster stay as fallbacks
  // if metahub 404s. Derived season entries never construct from
  // the parent tt id — that would borrow the parent's banner.
  const ttKnown = String(i.imdb_id || i.canonicalId || i.id || "")
    .match(/(?:^|:)tt\d+$/)?.[0]?.replace(/^:/, "");
  if (backdrop && ttKnown && !i._seasonEntry && !i._derivedPage
      && !/metahub\.space\/background\//.test(i.backdrop_url || "")) {
    push(`https://images.metahub.space/background/small/${ttKnown}/img`);
    push(`https://images.metahub.space/background/medium/${ttKnown}/img`);
  }
  for (const f of fields) {
    const v = metahubVariants(f, backdrop);
    if (v.length) { v.forEach(push); continue; }
    const a = backdrop ? [] : anilistVariants(f);
    if (a.length) a.forEach(push); else push(f);
  }
  // v1.8.29 (bundle item 3): metahub poster as the last real image
  // behind a failing AniList CDN, when the IMDb id is known.
  if (ttKnown && !i._seasonEntry && !i._derivedPage) {
    push(`https://images.metahub.space/poster/small/${ttKnown}/img`);
    push(`https://images.metahub.space/poster/medium/${ttKnown}/img`);
  }
  const tt = String(i.id || "").match(/tt\d+/)?.[0];
  // v1.8.127: a derived season/part card with no art of its own
  // must not inherit the parent's poster/banner through this
  // last fallback either (same rule as the constructed URLs
  // above); the titled placeholder is honest, borrowed art is not.
  if (tt && !out.length && !i._seasonEntry && !i._derivedPage) {
    // Constructed URLs only when metadata gave us nothing: when
    // fields exist but 404, the constructed twin 404s too and
    // just delays the placeholder.
    const kinds = backdrop ? ["background", "poster"] : ["poster", "background"];
    for (const kind of kinds)
      for (const size of ["small", "medium"])
        push(`https://images.metahub.space/${kind}/${size}/${tt}/img`);
  }
  // v1.8.31: Egyptian catalogue titles have no poster/small on
  // metahub (measured 404 per card) — medium is their first size.
  return i.country === "Egypt"
    ? out.filter((u) => !/\/poster\/small\//.test(u)) : out;
};

  return { PH_GRADS, phGrad, EP_PH_GRADS, epPhGrad, metahubVariants, anilistVariants, artCandidates };
});
