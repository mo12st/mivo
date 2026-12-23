# Catalogue data contracts

What the data layer hands to the surface agents, what it guarantees, and
what it does not have. Every coverage number here was measured against
live sources on 2026-12-23 and is stated with the sample it came from. If
a number here disagrees with the code, the code is the truth and this
file is wrong — fix it in the same change.

Rule that runs through all of it: **absent is a value**. A work with no
character name, no logo, no theme, or no company carries nothing in that
field, and the surface renders the honest empty case. Nothing here is
invented, ranked by similarity, or substituted from a different source.

---

## 1. Production companies

On every catalogue item:

```js
item.companies    // ["Marvel Studios", "Paramount Pictures"]  — names, for text
item.companyRefs  // [{ name, id, slug, logo, initials }]      — for tiles and routes
```

- `id` — Wikidata Q-id (`Q367466`), or `null` when the company came from
  an infobox with no article link. Stable across titles.
- `slug` — always present, derived from the name (`marvel-studios`). The
  same company always slugs the same way, so a route can take it when
  `id` is null.
- `logo` — a Commons thumbnail URL (240px wide) from Wikidata P154, or
  `null`.
- `initials` — 1–2 letters, always present. This is the tile's fallback
  and the reason a tile is never a blank square.

Grouping rule for a rail: group on `id || slug`, never on the display
string. A rail needs three titles; `MivoCompanies.companyRails(items,
{ min: 3, max: 6 })` returns `[{ company, id, slug, logo, initials,
count, items }]` already sorted and filtered.

Measured on 132 live titles across eight catalogue pages:

| | |
|---|---|
| titles with at least one company | 132 / 132 |
| Wikidata P272 alone | 76.5% (films 84.6%, series 61.7%) |
| the Wikipedia infobox answered the rest | 31 of 31 |
| distinct companies | 183 |
| companies on two or more titles | 48 |
| companies on three or more (rail-worthy) | 17 |
| of those 17, with a P154 logo | 13 (76%) |
| of the 48, with a P154 logo | 34 (71%) |

The four rail-worthy companies with no logo get monogram tiles: Great
Oaks Productions, Color Force, 101 Studios, Paramount Television Studios.
The Wikipedia lead image was measured and **rejected** as a logo source
(58 requests, 15 thumbnails, several of them portraits of people).

Cache: `mivo-companies-cache`, disposable, 30 days per company, 7 for a
miss. Nothing blocks a render; the field fills in after the rail paints.

---

## 2. Characters and actors

`charactersFor(item)` returns the cast list; `loadCharacters()` renders
it. One row:

```js
{
  character: "Joyce Byers" | null,   // may be null — see coverage
  actor: "Winona Ryder" | null,
  photo: "https://…" | null,
  role: "Main" | "Supporting" | null,
  voice: true | false,               // anime: voice role
  dubActor: "…" | null,              // anime only: English voice actor
  dubPhoto: "…" | null,
  bio: "…" | null, bioSource: "anilist" | "mal" | "wikipedia",
  age: 34 | null,                    // fictional age where the source has it
  gender: "Female" | null,
  native: "…" | null,                // native-script character name
  bloodType: "…" | null, favourites: 1234 | null,
  birthday: "1968-…" | null, deathday: null, actorAge: 52 | null,
}
```

**`character` is nullable and that is the contract.** A film where the
source has no role keeps the actor and leaves the character null; the
surface shows the person's name and no invented role. There is no
placeholder string and no inference from the actor's filmography.

Sources, in the order the app tries them: AniList and Jikan in parallel
for anime, TVMaze and Wikidata for live action. Results are merged with
the known cast so nobody disappears, cached 7 days.

Measured on 20 live films, 20 live series, 20 popular anime:

| | cast | character name |
|---|---|---|
| series (TVMaze) | 20/20 | 20/20 (100%) |
| films (Wikidata P161 + P453) | 17/20 (85%) | 12/20 (60%) |
| anime (AniList) | 20/20 | 20/20 |

Anime carries both voice tracks from one request. Measured on Attack on
Titan: 25 characters, 25 with a Japanese voice actor, 24 with an English
one. A card can name the sub actor and the dub actor for the same
character; the surface decides which to show, the data has both.

Caps: 25 characters from AniList (mains first, `sort:ROLE`), 40 rows
after the merge with the known cast. So this is "main characters", not
the full roster of a long-running series.

What the surface should expect: a films rail is actor-only four times in
ten. A character-first card with an actor-only fallback is the shape the
data supports.

---

## 3. Trailers

```js
item.trailers           // [{ id: "aaaaaaaaaaa", type: "Trailer" }, …]
item.trailer_youtube_id // the first one, kept for anything that wants one
```

The provider already sends every trailer a work has. Measured on 12
films and 12 series: 12/12 have at least one, 10 of 12 films and 5 of 12
series have more than one (Dune has three). Only YouTube ids are kept;
any other source is dropped rather than rendered as a dead card.

Playback: the trailer window's embedded YouTube player, with its JS-API
handshake and its "open in the browser" fallback.

---

## 4. Openings and endings (anime)

`detailsThemes.themes` holds the cards for the open page. One entry:

```js
{
  type: "OP" | "ED",
  sequence: 1,
  song: "Kaikai Kitan by Eve" | null,
  artists: "Crunchyroll" | null,      // the channel for a YouTube card
  channel: "Crunchyroll" | null,      // vetted channel name
  videoId: "GwaRztMaoY0" | null,      // YouTube card: play through the embed
  url: "https://…webm" | null,        // AnimeThemes card: direct file
  version: null, episodes: null, resolution: null, source: "youtube" | "animethhemes",
}
```

Two sources, in this order, and both stay:

1. **AnimeThemes** (`animeThemesFor`) — creditless sequences as webm
   files, matched by MAL id. It was returning 503 on 2026-12-23; when it
   answers it is the better card.
2. **Vetted YouTube channels** (`themesViaYouTube`) — the fallback, and
   what actually fills the section today.

The YouTube path is governed by `src/op-ed-channels.js`: an 18-channel
allow-list (id, handle, name, why, each id resolved live) plus
`looksLikeTheme()`, which requires the work's name and an opening/ending
marker in the video's own title and rejects covers, reactions, AMVs,
compilations and theme songs released as music videos. oEmbed is the
proof of which channel published a video.

Measured: an opening on a vetted channel for 10 of 16 popular anime
(62%) with one query phrase; endings need four phrasings before they
surface (5 of 6 titles on a wider probe), which is why every kind runs
its phrasings in turn. **About a third of anime will show nothing**, and
the section removes itself and its tab rather than showing an empty rail.

Verified end to end with the shipped rule on 2026-12-23: JUJUTSU KAISEN
resolves an opening and an ending on Crunchyroll, Attack on Titan the
same, One-Punch Man resolves none (its ending is a label channel's music
clip, correctly rejected).

---

## 5. What is not available

- **MAL score.** No keyless official API; the only path is Jikan, which
  was unreachable on 2026-12-23 (three attempts, connection timeout,
  while every other source answered). The MAL code stays as it is and
  stays dark. AniList's `averageScore` is a different number and must
  never be shown under a MAL label.
- **Complete works by company.** The home only holds the rails it
  loaded, and the catalogue feed has no company field to query. "Every
  work by Marvel" from the loaded set is a subset; a complete list is a
  separate data job, not a filter.

---

## 6. English wordmarks (title treatment)

A title is the work's own wordmark, not a line set in our heading face.
`scripts/ingest-logos.py` builds one asset per work;
`src/logo-art.js` is the pure resolver the app will call; `src/logo-art.css`
is the slot both paths share. **Nothing is wired into a view yet** — the
details page is under design review, and this ships as data plus a
rendered preview (`node scripts/logo-preview.mjs`).

**Source.** metahub, Stremio's image CDN, keyed on the IMDb id:
`https://images.metahub.space/logo/small/{tt}/img`. No key, no account.
All three size paths return the same 800x310 PNG, so there is no
resolution to pick.

**Licensing, stated once and plainly.** metahub is an aggregator CDN with
no published terms. The files are contributed artwork from community
databases (TMDB, Fanart.tv, TheTVDB) and the marks belong to the rights
holders. Reading them from this host is fine for this app, which already
takes its posters and stills from the same host. Redistributing them, or
shipping them inside a paid product, is a licensing question this note
does not answer. It is a note, not a blocker.

**What is stored.** Trimmed to the alpha bounding box, PNG with alpha,
height 256, width capped at 768. The design slot is 92 CSS px, which is
184 device pixels on a 2x display, so 128 was already soft and 256 is the
honest number; if the slot grows past 128 CSS px this has to grow with
it. `assets/logos/index.json` records width, height, aspect, mean opaque
luminance, the mark's dominant colour, its WCAG contrast against the page
ground, a `dark` flag, a `low_contrast` flag, a combined `lift` flag,
bytes, source URL and fetch date per work, plus a `rejected` map with a
reason code
(`no-logo-404`, `too-small`, `empty-alpha`, `decode`, …) so "why has this
work no wordmark" is a line, not an investigation. Cached: a work already
ingested is skipped unless `--force`.

**Measured, 2026-12-23, 140 works (132 trending catalogue + 8 named).**
139 carry a wordmark; the only miss is Yani Neko Mini Anime
(tt46984178, 404 on both hosts). Trimmed aspect ranges 0.98 (12 Angry
Men) to 10.48 (American Beauty), median about 3.3, so the slot sizes by
height with a width cap and the index's stored size reserves the box
before decode. 116 of 138 source files are a padded 800x310 canvas with
the wordmark floating inside, which is why trimming is mandatory. None of
the 37 measured had a baked background. 15.5 MB of PNGs for 139 works,
median 98 KB, largest 387 KB.

**Two measurements, because one was not enough.** 17 of 139 are dark —
mean opaque luminance under 70. That rule alone let Blade Runner 2049
through at luminance 88 while it read as a smudge on the ground, because
it is dark orange rather than black. The index therefore also stores the
mark's dominant colour and its WCAG contrast against `#101012`, and the
page lifts anything under 3:1. Counts: 17 fail the luminance rule, 21
fail the contrast rule, 30 of 139 need lifting on one or the other. The
lift is a hairline white halo, never a recolour. Under about 2:1 a dark
coloured mark still reads dim with the halo alone, so the design may want
a stronger treatment for that band; the number is in the index either
way.

**What is not available.** No language guarantee: metahub returns one
logo per id with no metadata, so a "logo" can be Japanese, mixed, or not
a wordmark at all (Fight Club's asset is the photographed soap bar). The
three sources that serve properly tagged English logos all need their own
key, verified 401 anonymous: TMDB (its own id or IMDb via `/find`,
`iso_639_1`, free key, attribution, non-commercial, written agreement for
commercial), TheTVDB (licensing conversation, series 473423 for this
work), Fanart.tv (key required; its terms page refused a read from here).
AniList has no logo field at all, TVMaze's show object has none, MAL and
Kitsu carry no logo.

**Fallback.** A work with no wordmark gets its title set in our heading
face inside the same box: one line where it fits, two where it does not,
broken at a space near the middle. Never the Japanese mark, never a
placeholder card, never a hole. The mini is the live case.
