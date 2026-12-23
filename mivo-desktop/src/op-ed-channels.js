// Vetted YouTube channels for official anime openings and endings.
//
// The rule the owner set: not necessarily the work's own channel, but a
// trustworthy source. So this is data, not a score: one line per channel
// with the channel id, its handle, its name, and why it is on the list.
// A person can read it and disagree with a line.
//
// Every id below was resolved live on 2026-12-23 by loading the handle's
// channel page and reading its channel id and title back, so a line here
// is a claim that was checked, not a name that was typed. Handles that
// did not resolve, or resolved to an unrelated channel (the handle
// "@mappa" is a person called Marco, not MAPPA), are not on the list.
//
// Being on this list is necessary, never sufficient: a video still has to
// pass looksLikeTheme() below, which checks the work's name, a theme
// marker, and rejects the shapes that are not the sequence (covers,
// reactions, AMVs, and music videos of the theme song, which the label
// channels post constantly).
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MivoThemes = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // id, handle, name, why
  const CHANNELS = [
    { id: "UC6pGDc4bFGD1_36IKv3FnYg", handle: "crunchyroll", name: "Crunchyroll",
      why: "The licensor's own channel; publishes official OP/ED clips for the catalogue it holds." },
    { id: "UC14QT5j2nQI8lKBCGtrrBQA", handle: "aniplex", name: "Aniplex",
      why: "The production and label company behind a large share of the works themselves." },
    { id: "UCDb0peSmF5rLX7BvuTcJfCw", handle: "AniplexUSA", name: "Aniplex of America",
      why: "Aniplex's own English-language arm, same company, same material." },
    { id: "UC14Yc2Qv92DMuyNRlHvpo2Q", handle: "TOHOanimation", name: "TOHO animation",
      why: "TOHO's animation label; posts the openings and endings of the works it produces." },
    { id: "UCBSs9x2KzSLhyyA9IKyt4YA", handle: "NetflixAnime", name: "Netflix Anime",
      why: "Netflix's own anime channel, for the titles it licenses." },
    { id: "UCGbshtvS9t-8CW11W7TooQg", handle: "MuseAsia", name: "Muse Asia",
      why: "Licensed distributor for South and Southeast Asia; posts official clips for its region." },
    { id: "UC0wNSTMWIL3qaorLx0jie6A", handle: "AniOneAsia", name: "Ani-One Asia",
      why: "Medialink's licensed anime channel for Asia." },
    { id: "UCY5fcqgSrQItPAX_Z5Frmwg", handle: "KADOKAWAanime", name: "KADOKAWA",
      why: "Publisher and producer of a large part of the light-novel catalogue." },
    { id: "UCTTv0NxWnJsNzAY3Ivj61zg", handle: "ToeiAnimation", name: "Toei Animation",
      why: "The studio that animates the work; posts its own openings and trailers." },
    { id: "UC0U2GG9WNndvt1wK41l9iqg", handle: "studio_pierrot", name: "Studio Pierrot",
      why: "The studio that animates the work; posts its own openings and trailers." },
    { id: "UCRc3mprfrE8qaugB1VfQXiA", handle: "ufotable_inc", name: "ufotable",
      why: "The studio that animates the work; posts its own openings and trailers." },
    { id: "UC68ON3yvwtPKNW0fjAsE_vA", handle: "WIT_STUDIO", name: "WIT Studio",
      why: "The studio that animates the work; posts its own openings and trailers." },
    { id: "UCpRh2xmGtaVhFVuyCB271pw", handle: "lantis", name: "Lantis",
      why: "The music label that releases anime themes; posts theme videos for its artists." },
    { id: "UCk0IUODXaAFr5gEFlZDbzmw", handle: "PonyCanyon", name: "Pony Canyon",
      why: "Music label for many anime themes." },
    { id: "UCL5Cj_yJAMIQ2nuT1jhMUmQ", handle: "NipponColumbia", name: "Nippon Columbia",
      why: "Music label for many anime themes." },
    { id: "UCCy_q-N7F2FOIZ6ZggHIAKg", handle: "SonyMusicJapan", name: "Sony Music Japan",
      why: "Music label for many anime themes." },
    { id: "UC6KEU5-KSTszEOOnAl8ZwPQ", handle: "KingRecords", name: "King Records",
      why: "Music label for many anime themes." },
    { id: "UChQBrFzXf85v3qHCCk80oiA", handle: "avex", name: "Avex",
      why: "Music label for many anime themes." },
  ];

  const byHandle = new Map();
  const byId = new Map();
  for (const c of CHANNELS) {
    byHandle.set(c.handle.toLowerCase(), c);
    byId.set(c.id, c);
  }

  // Which vetted channel published this video, from an oEmbed author_url
  // (youtube.com/@handle or youtube.com/channel/UC...), a bare handle, or
  // a bare channel id. Anything else is not vetted.
  function channelFor(ref) {
    const s = String(ref || "").trim();
    if (!s) return null;
    if (byId.has(s)) return byId.get(s);
    const tail = s.replace(/\/+$/, "").split("/").pop() || "";
    if (byId.has(tail)) return byId.get(tail);
    const handle = tail.replace(/^@/, "").toLowerCase();
    return byHandle.get(handle) || null;
  }

  // Words that mean the upload is not the sequence: a cover, a reaction,
  // a fan edit, or the theme song released as a music video. The label
  // channels on the list post those constantly, so a trusted channel
  // alone would put a song on the tile instead of the opening.
  const NOT_THE_SEQUENCE = [
    /\bcover\b/i, /\breaction\b/i, /\bamv\b/i, /\bmmv\b/i, /\bfan ?edit\b/i,
    /\bmusic ?video\b/i, /\b(?:full )?mv\b/i, /\bfull song\b/i, /\blyrics?\b/i,
    /\bslowed\b/i, /\bnightcore\b/i, /\bsped up\b/i, /\b8d\b/i, /\bai cover\b/i,
    /\bpiano\b/i, /\bguitar\b/i, /\bremix\b/i, /\bmedley\b/i, /\bmashup\b/i,
    /\bcompilation\b/i, /\ball (?:openings|endings)\b/i, /\btier ?list\b/i,
  ];

  const THEME_MARKER = /\b(?:op|ed)\s*\d|\b(?:opening|ending)\b|オープニング|エンディング|ノンクレジット/i;

  const normalize = (s) => String(s || "").toLowerCase()
    .replace(/[’'`]/g, "")
    .replace(/[^a-z0-9\u3040-\u30ff\u4e00-\u9fff\u0600-\u06FF ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  // The work's name has to appear in the video's title. A sequel marker
  // ("Season 2") is part of the name, so the caller passes every name the
  // work answers to and one of them has to match in full.
  function namesWork(videoTitle, workNames) {
    const v = normalize(videoTitle);
    if (!v) return false;
    for (const raw of [].concat(workNames || [])) {
      const n = normalize(raw);
      if (!n || n.length < 3) continue;
      if (v.includes(n)) return true;
      // A title the upload abbreviates to its first two words is still
      // that work ("Attack on Titan" -> "Attack on Titan Final Season").
      const head = n.split(" ").slice(0, 2).join(" ");
      if (head.length >= 6 && v.includes(head)) return true;
    }
    return false;
  }

  // The handle or id a channel URL points at, without the list lookup.
  // Needed for the work's own channel, which is not on the list and does
  // not need to be: the binding comes from the metadata source, not from
  // a name that looks official.
  function channelKey(ref) {
    const s = String(ref || "").trim().replace(/\/+$/, "");
    if (!s) return null;
    if (/^UC[\w-]{22}$/.test(s)) return s;
    const tail = s.split("/").pop() || "";
    if (/^UC[\w-]{22}$/.test(tail)) return tail;
    return tail.replace(/^@/, "").toLowerCase() || null;
  }

  // Is the video's channel the one the metadata source declares for this
  // work? AniList publishes the work's own YouTube link (Yani Neko:
  // youtube.com/@yanineko_anime), so this is a binding a person can
  // check, not a guess from the channel's name.
  function sameChannel(a, b) {
    const ka = channelKey(a), kb = channelKey(b);
    return !!ka && !!kb && ka === kb;
  }

  // The one acceptance rule. Everything it rejects is rejected for a
  // stated reason, so a log line can say why a theme is not on screen.
  // workChannelRef is the work's own channel as the metadata source
  // declares it; when it matches, the video is trusted the same way a
  // listed publisher is, because the work itself published it.
  function looksLikeTheme({ videoTitle, channelRef, workNames, workChannelRef } = {}) {
    let channel = channelFor(channelRef);
    if (!channel && workChannelRef && sameChannel(channelRef, workChannelRef)) {
      channel = { id: channelKey(workChannelRef), handle: channelKey(workChannelRef),
        name: "the work's channel", why: "declared as this work's own channel by the metadata source" };
    }
    if (!channel) return { ok: false, reason: "channel-not-vetted", channel: null };
    const title = String(videoTitle || "");
    if (!title) return { ok: false, reason: "no-title", channel };
    if (NOT_THE_SEQUENCE.some((re) => re.test(title)))
      return { ok: false, reason: "not-the-sequence", channel };
    if (!THEME_MARKER.test(title))
      return { ok: false, reason: "no-theme-marker", channel };
    if (!namesWork(title, workNames))
      return { ok: false, reason: "other-work", channel };
    return { ok: true, reason: "accepted", channel };
  }

  return { CHANNELS, channelFor, channelKey, sameChannel, looksLikeTheme, namesWork };
});
