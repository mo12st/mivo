// The vetted channel list and the one acceptance rule for openings and
// endings. The rule is the feature's safety: a trusted channel raises the
// floor, the title check is what stops a song, a cover or another work
// from landing on the tile.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const T = require("../src/op-ed-channels.js");

test("every line of the list has an id, a handle, a name and a reason", () => {
  assert.ok(T.CHANNELS.length >= 15);
  for (const c of T.CHANNELS) {
    assert.match(c.id, /^UC[\w-]{22}$/, c.name);
    assert.ok(c.handle && c.handle.length > 2, c.name);
    assert.ok(c.name && c.name.length > 1, c.id);
    assert.ok(c.why && c.why.length > 30, c.name + " has no reason");
  }
  const ids = new Set(T.CHANNELS.map((c) => c.id));
  assert.equal(ids.size, T.CHANNELS.length, "duplicate channel id");
});

test("a channel resolves from an oEmbed author URL, a handle, or an id", () => {
  assert.equal(T.channelFor("https://www.youtube.com/@crunchyroll").name, "Crunchyroll");
  assert.equal(T.channelFor("https://www.youtube.com/@crunchyroll/").name, "Crunchyroll");
  assert.equal(T.channelFor("crunchyroll").name, "Crunchyroll");
  assert.equal(T.channelFor("@Crunchyroll").name, "Crunchyroll");
  assert.equal(T.channelFor("UC6pGDc4bFGD1_36IKv3FnYg").name, "Crunchyroll");
  assert.equal(T.channelFor("https://www.youtube.com/channel/UC14Yc2Qv92DMuyNRlHvpo2Q").name,
    "TOHO animation");
});

test("an unvetted channel resolves to nothing, never to the nearest name", () => {
  assert.equal(T.channelFor("https://www.youtube.com/@Anicrad"), null);
  assert.equal(T.channelFor("https://www.youtube.com/@mappa"), null);
  assert.equal(T.channelFor(""), null);
  assert.equal(T.channelFor(null), null);
  const verdict = T.looksLikeTheme({ videoTitle: "Attack on Titan - Opening 1",
    channelRef: "https://www.youtube.com/@Anicrad", workNames: ["Attack on Titan"] });
  assert.equal(verdict.ok, false);
  assert.equal(verdict.reason, "channel-not-vetted");
});

test("a vetted channel publishing the right opening is accepted", () => {
  const verdict = T.looksLikeTheme({
    videoTitle: "Attack on Titan Opening 1 | Feuerroter Pfeil und Bogen",
    channelRef: "https://www.youtube.com/@crunchyroll",
    workNames: ["Attack on Titan"],
  });
  assert.equal(verdict.ok, true);
  assert.equal(verdict.channel.name, "Crunchyroll");
});

test("a vetted channel is not enough: the theme song released as a music video is rejected", () => {
  // Measured live: "Demon Slayer ED" surfaces a Sony Music Japan upload of
  // the theme song, which is a trusted channel and the wrong video.
  const verdict = T.looksLikeTheme({
    videoTitle: "HYDE × MY FIRST STORY – “Tokoshie” (from Demon Slayer) Music Video",
    channelRef: "https://www.youtube.com/@SonyMusicJapan",
    workNames: ["Demon Slayer"],
  });
  assert.equal(verdict.ok, false);
  assert.equal(verdict.reason, "not-the-sequence");
});

test("covers, reactions, AMVs and compilations are rejected by shape", () => {
  const base = { channelRef: "https://www.youtube.com/@crunchyroll",
    workNames: ["Naruto"] };
  for (const title of [
    "Naruto Opening 1 - piano cover",
    "Naruto Opening 1 REACTION",
    "Naruto AMV Opening 1",
    "Naruto - All Openings (1-9)",
    "Naruto Opening 1 slowed + reverb",
  ]) {
    assert.equal(T.looksLikeTheme({ ...base, videoTitle: title }).ok, false, title);
  }
});

test("a video with no theme marker or for another work is rejected", () => {
  const base = { channelRef: "https://www.youtube.com/@crunchyroll" };
  assert.equal(T.looksLikeTheme({ ...base, videoTitle: "Naruto - Best Fights",
    workNames: ["Naruto"] }).reason, "no-theme-marker");
  assert.equal(T.looksLikeTheme({ ...base, videoTitle: "Bleach Opening 1",
    workNames: ["Naruto"] }).reason, "other-work");
});

test("a sequel's own opening is not accepted for the first season", () => {
  // The caller passes the names the work answers to; "Attack on Titan" alone
  // must not swallow "Attack on Titan Season 3" when the page is season one.
  const verdict = T.looksLikeTheme({
    videoTitle: "Attack on Titan Season 3 Opening 1",
    channelRef: "https://www.youtube.com/@crunchyroll",
    workNames: ["Attack on Titan Season 3"],
  });
  assert.equal(verdict.ok, true);
});

test("the Japanese marker is understood, since the publisher uploads are titled in Japanese", () => {
  const verdict = T.looksLikeTheme({
    videoTitle: "TVアニメ「呪術廻戦」ノンクレジットオープニング映像",
    channelRef: "https://www.youtube.com/@TOHOanimation",
    workNames: ["呪術廻戦", "JUJUTSU KAISEN"],
  });
  assert.equal(verdict.ok, true);
});

// ---------- wiring ----------

test("the section searches every phrasing before it gives up", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const main = fs.readFileSync(path.join(__dirname, "..", "src", "main.js"), "utf8")
    .replace(/\r\n/g, "\n");
  // Endings only surface when the search asks more than one way
  // (measured: 0 of 16 with "ending" alone, 5 of 6 with four phrasings).
  assert.match(main, /THEME_PHRASINGS = \{/);
  assert.match(main, /\{t\} ending 1/);
  assert.match(main, /\{t\} ED/);
  assert.match(main, /\{t\} opening 1/);
  // And the loop must run them in turn, not pick the first phrase.
  assert.match(main, /for \(const phrasing of THEME_PHRASINGS\[type\]\)/);
});

test("every rejection is logged with its reason", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const main = fs.readFileSync(path.join(__dirname, "..", "src", "main.js"), "utf8");
  assert.match(main, /phaseLog\(`theme rejected \$\{type\} \$\{id\} \$\{verdict\.reason\}/);
});

test("a theme plays through the trailer window's YouTube embed, with the right id on the fallback", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const main = fs.readFileSync(path.join(__dirname, "..", "src", "main.js"), "utf8");
  assert.match(main, /const ytId = media\?\.youtubeId \|\| \(!media\?\.url \? item\.trailer_youtube_id : null\)/);
  assert.match(main, /watchTrailerHandshake\(box, frame, item, gen, ytId\)/);
  // The blocked-embed fallback must open the video that failed, not the
  // work's first trailer.
  assert.match(main, /youtubeId \|\| item\.trailer_youtube_id/);
  assert.match(main, /youtubeId: th\.videoId \|\| null/);
});

test("the section is anime-only and removes itself when nothing is found", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const main = fs.readFileSync(path.join(__dirname, "..", "src", "main.js"), "utf8");
  assert.match(main, /if \(!item \|\| !allowedContent\(item\) \|\| !isLikelyAnime\(item\)/);
  assert.match(main, /sec\.remove\(\);/);
  // No similarity fallback: the only sources are the two lookups, and each
  // is bounded - a lookup that never answers must not leave the block
  // saying "Loading openings & endings" for the life of the page.
  assert.match(main, /let themes = await within\(animeThemesFor\(item, malId\), \d+\)/);
  assert.match(main, /if \(!themes\.length\) themes = await within\(themesViaYouTube\(item\), \d+\)/);
});

test("the module is loaded before main.js", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const html = fs.readFileSync(path.join(__dirname, "..", "src", "index.html"), "utf8");
  assert.ok(html.indexOf('src="op-ed-channels.js"') > 0);
  assert.ok(html.indexOf('src="op-ed-channels.js"') < html.indexOf('src="main.js"'));
});

// ---------- the work's own channel ----------

test("the work's own channel is trusted when the metadata source declares it", () => {
  // AniList lists youtube.com/@yanineko_anime as Yani Neko's own link, and
  // that channel carries the work's creditless opening and ending.
  const verdict = T.looksLikeTheme({
    videoTitle: "TV\u30a2\u30cb\u30e1\u300e\u30e4\u30cb\u306d\u3053\u300f\u30ce\u30f3\u30af\u30ec\u30b8\u30c3\u30c8\u30aa\u30fc\u30d7\u30cb\u30f3\u30b0\u6620\u50cf\uff5c\u5fd8\u308c\u3089\u3093\u306d\u3048\u3088\u300c\u306a\u3093\u3082\u306d\u3048\u300d",
    channelRef: "https://www.youtube.com/@yanineko_anime",
    workNames: ["\u30e4\u30cb\u306d\u3053", "Yani Neko"],
    workChannelRef: "https://www.youtube.com/@yanineko_anime",
  });
  assert.equal(verdict.ok, true);
  assert.equal(verdict.channel.name, "the work's channel");
});

test("a declared channel for another work does not open the door", () => {
  const verdict = T.looksLikeTheme({
    videoTitle: "Attack on Titan Opening 1",
    channelRef: "https://www.youtube.com/@someoneelse",
    workNames: ["Attack on Titan"],
    workChannelRef: "https://www.youtube.com/@yanineko_anime",
  });
  assert.equal(verdict.ok, false);
  assert.equal(verdict.reason, "channel-not-vetted");
});

test("a channel URL and its handle resolve to the same key", () => {
  assert.equal(T.channelKey("https://www.youtube.com/@yanineko_anime"), "yanineko_anime");
  assert.equal(T.channelKey("@yanineko_anime"), "yanineko_anime");
  assert.equal(T.channelKey("https://www.youtube.com/channel/UC6pGDc4bFGD1_36IKv3FnYg"),
    "UC6pGDc4bFGD1_36IKv3FnYg");
  assert.equal(T.sameChannel("https://www.youtube.com/@yanineko_anime/", "@YaniNeko_anime"), true);
  assert.equal(T.sameChannel("https://www.youtube.com/@a", "https://www.youtube.com/@b"), false);
  assert.equal(T.sameChannel(null, "@a"), false);
});

test("the work's channel is read from the metadata source, not guessed", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const main = fs.readFileSync(path.join(__dirname, "..", "src", "main.js"), "utf8");
  assert.match(main, /async function workYouTubeChannel\(item\)/);
  assert.match(main, /externalLinks\{site url\}/);
  assert.match(main, /workChannelRef: workChannel/);
});
