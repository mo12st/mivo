# MIVO Feature Health Registry

Working-features registry required by
`.agents/skills/mivo-engineering-guardian/SKILL.md` (Rule 6). Features
below are discovered from the actual codebase at desktop v1.8.109,
status refreshed at v1.8.132 (main base `1db9746` v1.8.128). Update an entry when its files, behavior, coverage, or
verified status change.

**Status honesty:** `Verified` needs named evidence. Green text/wiring
tests are weak proof; playback/UI truth is the owner's PC log/frame.
`UNKNOWN` is not PASS.

Desktop code: `mivo-desktop/src/` (vanilla JS: `main.js` UI/wiring,
`orchestrator.js`/`playback-rules.js`/`ranking.js`/`storage.js`/
`library-sync.js`/`similar.js`/`artwork.js`/`i18n.js` pure logic),
`mivo-desktop/src-tauri/src/` (Rust: `lib.rs`, `downloads.rs`).
Tests: `mivo-desktop/tests/*.test.js` (Node `--test`, 152 files at
v1.8.109; 1251 tests green at v1.8.128) + Rust `cargo test`, both gated by `prebuild` in CI.

## Title wordmarks (English)

- Files: `mivo-desktop/scripts/ingest-logos.py`,
  `mivo-desktop/src/logo-art.js`, `mivo-desktop/src/logo-art.css`,
  `mivo-desktop/assets/logos/` (index + PNGs),
  `mivo-desktop/scripts/logo-preview.mjs`
- Dependencies: metahub (`images.metahub.space`), keyed on the IMDb id,
  no key; no runtime network call.
- Expected: one trimmed PNG per work (height 256, width <= 768, alpha
  kept) with width, height, aspect, mean opaque luminance, dominant
  colour and contrast against the ground in the index; marks that would
  vanish (dark by luminance or under 3:1 contrast) flagged for lifting; a
  work with no wordmark renders its title in the same box.
- Coverage: 139 of 140 works ingested 2026-12-23, 15.5 MB total; 30 of
  139 need lifting; the only miss is tt46984178.
- Tests: `mivo-desktop/tests/logo-art.test.js` (6).
- Status: pipeline Verified (ingest, index, resolver, rendered preview
  inspected). Painting on the details page UNKNOWN and deliberately not
  wired: the title treatment is under design review.
- Caveat: metahub has no published terms; the marks belong to the rights
  holders. See `docs/engineering/CATALOGUE_DATA_CONTRACTS.md` section 6.

---

## Application startup / boot
- Files: `src/boot-guard.js`, `src/boot-theme.js`, `src/main.js`,
  `src-tauri/src/lib.rs`, `src/catalog-snapshot.js`
- Dependencies: localStorage settings, WebView2, snapshot catalog
- Expected: fast first paint in saved theme, no crash loop, software
  rendering default, welcome only on fresh install (replay in Settings)
- Coverage: wiring tests (v-series), boot tests; no WebView2 smoke in CI
- Risks: heavy boot network/render, Rust settings sync (crash saga —
  never reintroduce), blur/shadows on Core 2 Duo
- Verification: owner-PC launch + crash.log tail; CI build success
- Status: PARTIAL — launches on owner PC through v1.8.109; no automated
  startup smoke test (UNKNOWN in CI)

## Catalogue production companies
- Files: `src/companies.js` (pure parser + rail rule), `src/main.js`
  (`enrichCompanies`, cache, the three call sites), `src/catalog-normalize.js`
  (`companies: []` on every item), `src/orchestrator.js` (`dedupeMedia`
  unions companies), `src/i18n.js` (rail label, en + ar)
- Dependencies: Wikidata Query Service (P272 by IMDb id, 40 ids per
  request), English Wikipedia `action=parse` section 0 (infobox
  `studio` for films, `company` for television), AniList studios for
  anime, `mivo-companies-cache` (disposable cache, 262144B cap)
- Expected: every catalogue item carries `companies: []` from
  normalisation; the field fills in after the rail paints, never
  blocking it; a company with three titles can form a rail; a title
  with no company shows none rather than an invented one. Each company
  carries `{name, id, slug, logo, initials}` in `companyRefs`: the id
  is its Wikidata Q-id, the slug is derived from the name, the logo is
  a Commons thumbnail from P154, and `initials` is what a tile shows
  when there is no logo
- Company page (2026-12-24 plate): exact Q-id reverse P272 works list,
  merged with local catalogue copies; counts and Movies/TV split are
  computed only from returned items, hero art/logo from real item/company
  data, Show all opens the full grid. No Q-id means no reverse guess.
- Coverage: `tests/companies.test.js`, `tests/plate-direction.test.js`
  (infobox shapes,
  template/ref/comment artefacts, the Q-id and sentence rejections,
  Wikidata bindings, article links, entity ids, slug, initials, the
  logo query and URL, the rail threshold and grouping, wiring, cache
  classification)
- Risks: Wikidata P272 has mistakes (a person listed as a studio is
  filtered by P31=Q5, a distributor listed beside the producer is
  not); Wikipedia infoboxes are hand-written, so a malformed field is
  rejected rather than repaired; a title with neither source shows
  nothing; resolving a company by its displayed name is ambiguous
  ("Netflix" answers four entities), so ids come only from P272 or
  from the article the infobox linked; logos are P154 only — the
  Wikipedia lead image was measured and rejected (58 requests, 15
  thumbnails, and among them people's portraits), so a company with
  no P154 logo falls back to initials, not to a photo
- Measured 2026-12-23 on 132 live titles across eight catalogue
  pages: Wikidata answered 76.5% (films 84.6%, series 61.7%); the
  infobox fallback answered the remaining 31, taking the sample to
  132/132. 183 distinct companies, 48 on two or more titles, 17 on
  three or more. Of those 17, 13 carry a P154 logo; of the 48 on two
  or more, 34 do. A live re-run of the shipped parser over 60 of
  those articles parsed 59; the miss is a 2026 anime with no company
  field in its infobox yet
- Verification: `npm test`; live parser run against the real articles
  (not part of the suite). UI truth is the owner's frame — no rail is
  drawn until the design pass lands
- Status: PARTIAL — data verified against live sources; company page
  implemented 2026-12-24, Windows frame/device verdict pending

## Home page and recommendations
- Files: `src/main.js`, `src/similar.js`, `src/catalog-snapshot.js`
- Dependencies: Cinemeta/AniList catalog, library/history state
- Expected: hero + rails, portrait posters, honest Match (none <45% /
  no genre / seen / listed), Continue Watching deduped
- Coverage: wiring + similar/ranking tests
- Risks: null-cache refresh crash (fixed v1.8.109), concurrent refresh
  races, landscape posters, fake rankings, a hero scrim whose dark stop
  lands on the side the copy is not on (2026-12-23: direction is now one
  token, --scrim-from, read by both .shade and .spot-hero .shade)
- Verification: owner screenshot; tests; headless render at 1600x900 in
  both directions (rtl-hero-scrim.test.js)
- Status: PARTIAL — owner reported Home bugs 2026-12-19, fixes in
  v1.8.109 awaiting his verdict

## Search and filtering
- Files: `src/main.js`, `src/orchestrator.js`
- Dependencies: Cinemeta, AniList/Jikan fallback, content filter
- Expected: fast smart search, long romaji resolves, Arabic/Egyptian
  tolerant matching, adult filter app-wide
- Coverage: content-filter.test.js, orchestrator tests, v-series
- Risks: filter bypass via search/recommendations, focus loss, a
  placeholder longer than the field being clipped at its first word in
  RTL (2026-12-23: shorter placeholders + 300px desktop field)
- Verification: tests + owner search checks (rtl-search-placeholder.test.js)
- Status: PARTIAL — verified cases in tests; broad owner proof pending

## Anime catalog / hub
- Files: `src/main.js`, `src/orchestrator.js`
- Dependencies: AniList (confirmed Japanese only), Jikan, episode dates
- Expected: anime hub rows load, current season, airing from real
  episode dates, non-Japanese animation in Animation section
- Coverage: v-series wiring tests
- Risks: hub loaders missing containers (fixed v1.8.109), empty-result
  cached for hours, retry not refetching
- Verification: owner open of Anime section; tests
- Status: PARTIAL — was down on owner PC 2026-12-19; v1.8.109 fix
  awaiting his verdict

## Movie / series details
- Files: `src/main.js`, `src/artwork.js`, `src/similar.js`
- Dependencies: catalog metadata, IMDb/MAL ratings, trailers (YouTube)
- Expected: own banner/poster/logo, meta/genres/credits, Play plays the
  work, trailer separate windowed YouTube, More Like This genuinely
  similar, no fake data
- Coverage: artwork.test.js, v-series
- Risks: borrowing parent art for derived works, wrong-work metadata
- Verification: owner screenshots; tests
- Status: PARTIAL

## Seasons, episodes, derived works
- Files: `src/main.js`, `src/orchestrator.js`
- Dependencies: Cinemeta/AniList/TVMaze episode data, episode art
- Expected: each derived part/season is its own work (own poster,
  trailer, description, episodes, page); season selector navigates to
  that season's own page; episode lists complete with stills/titles
- Coverage: season-episodes-*.test.js, season-part-name.test.js,
  episode-identity.test.js (E0/fractional/specials kept, same-number
  parts distinct, dated chronology, laneEpisode never opens S0
  when S1 exists; 2026-12-25, Windows/device UNVERIFIED)
- Risks: wrong-part playback (JoJo Stone Ocean/Steel Ball Run cases),
  empty episode lists, parent poster/status inheritance (fixed
  v1.8.109), OVA single-episode empty
- Verification: regression tests + owner page/frame checks
- Status: PARTIAL — known wrong-part and empty-list defects being fixed
  batch by batch; owner retest owed

## Repository management / extensions
- Files: `src/main.js`, `src-tauri/src/lib.rs`
- Dependencies: MegaRepo repo.json, extension metadata
- Expected: import repositories, honest compatibility classes (.cs3
  DEX never runs on desktop), init never blocks the app
- Coverage: plugin-domain.test.js, plugin-promotion.test.js, security
- Risks: counting metadata-only extensions as working, SSRF via repo
  URLs, Arabic-language extensions entering playback (excluded)
- Verification: tests; owner Extensions screen
- Status: PARTIAL

## Source discovery (hunt)
- Files: `src/main.js`, `src/orchestrator.js`, `src/ranking.js`,
  `src-tauri/src/lib.rs`
- Dependencies: foreign clean providers only (SFlix/HydraHD movies-TV;
  Miruro/AniWatch/Anikoto/HiAnime/Reanime/AnimeGG/GogoAnime anime),
  hunt-memory counters, series-pin
- Expected: no Arabic playback sources at all; Anime3rb never a
  candidate; clean beats faster dirty; per-series pinned server reused
  for reopen/next episode
- Coverage: ranking.test.js, server-memory.test.js, clean-fast,
  six-rules, v-series
- Risks: dead providers flooding hunt (slow anime open), wrong-work
  candidates, provider table drift JS vs Rust
- Verification: owner hunt logs (`hunt-provider`, `series-pin` lines)
- Status: PARTIAL — Miruro proven on owner PC; movie foreign extraction
  still failing in owner logs through v1.8.107, v1.8.109 unproven

## Stream extraction
- Files: `src-tauri/src/lib.rs`, `src/main.js`
- Dependencies: provider pages, embed families (Vidrift etc.), per-stream
  Origin/Referer headers, SSRF guards
- Expected: provider → extractor → direct link into Mivo player only;
  unextractable/Turnstile servers simply do not appear; never an embed
  player
- Coverage: playback.test.js, security.test.js, Rust tests in CI,
  declared-referer-manifest.test.js + Rust
  declared_referer_beats_embed_page_url/html_is_never_an_hls_playlist
- Risks: dropped headers → CDN 403, JSON API links reaching player
  (fixed v1.8.109), signed URLs in logs (forbidden); declared
  referer overwritten by embed URL → 200 HTML manifest dressed as
  playlist (AniWatch/Overgeared 1.8.141, fixed locally for 1.8.142:
  page-declared referer wins, proxy validates manifest body and
  fails honestly with extract-fail code=wrong-referer-html-manifest;
  owner-PC/CI frame still owed, UNKNOWN ≠ PASS)
- Verification: live manifest checks from check environment + owner log
- Status: PARTIAL — anime extraction proven; movie families partially
  unproven on owner network

## Video playback
- Files: `src/main.js`, `src/playback-rules.js`, `src/hls.min.js`
- Dependencies: hls.js, proxy (loopback `127.0.0.1` token door for both
  players, `mivo-stream.localhost` scheme as bind-failure fallback), bandwidth seed
- Expected: six rules — clean picture, all subtitle tracks, ≤3s to
  first moving frame, one calm loading screen, backdrop tied to player,
  real clean dub only; fullscreen start; bottom-bar controls; quality
  picker always visible
- Coverage: six-rules.test.js, start-deadline.test.js, behavioural,
  brand-audit, hardsub, validation-behind-play.test.js (candidate 0 starts
  immediately; one validator probes index 1.. at most 4, manifest + first
  segment range, reorders untried tail only), Rust loopback token/CORS/
  playlist-base tests
- Risks: TTFF 5–27s in owner logs, rebuffers on weak line, wrong
  work/season, candidate poisoning by one verdict (fixed v1.8.109)
- Verification: owner mid-playback frame + `ttff` log lines ONLY
- Status: FAILING speed rule in latest owner logs; clean anime proven,
  clean movie playback not yet proven on owner PC. Loopback/validator
  branch (2026-12-24) is UNVERIFIED on Windows: native-live-proof run
  51607405045 failed in PowerShell before the app launched, so no real
  provider stream, frame, or load-success log exists yet

## Native player (libmpv) and Mivo's bar
- Files: `src-tauri/src/mpv_window.rs`, `src-tauri/src/mivo_bar.lua`,
  `src-tauri/src/subs_pick.rs`, `src-tauri/src/frame_export.rs`,
  `src-tauri/tauri.conf.json` (bundle.resources),
  `scripts/fetch-libmpv.ps1`, `scripts/native-bar-proof.mjs`,
  `scripts/native-bar-proof.ps1`, `scripts/native-install-proof.ps1`
- Dependencies: `libmpv-2.dll` carried by the installer (pinned mpv build,
  archive and DLL hashes in `fetch-libmpv.ps1`), the Tauri resource
  directory, mpv's Lua scripting and OSD overlay, the Windows child window
  inside the app window
- Expected: this is the default player — install, press play, native
  picture with Mivo's bar, nothing to find in Settings and nothing to place
  by hand. The bar (play/pause, -10s/+10s, mute, subtitles, fullscreen,
  seek by click/drag, real decoded height, clock) draws over it; mpv's own
  OSC is off in every case. mpv's clock, pause state and end-of-file reach
  the app, so the resume point, the 5-minute watched mark and autoplay-next
  behave as they do on HTML5. A start that fails says which failure it was
  (missing DLL / DLL Windows will not load / mpv's own first line) before
  it falls back to HTML5 — it never falls back silently.
- Coverage: `mivo-bar.test.js` (wiring and control map),
  `native-engine-setting.test.js` (default on, the one-time migration, the
  failure line, the DLL search order, the state events); CI job
  `native-bar-proof` plays a local fixture and reads the bar's own pixels
  back; the `build-windows` job now also runs `native-install-proof.ps1`,
  which installs that run's NSIS setup silently, asserts both DLLs beside
  `Mivo.exe` at their pinned hashes, loads the installed `libmpv-2.dll` and
  checks that the `vulkan-1.dll` satisfying its import came from the install
  directory rather than System32, then plays a file through that installed
  copy with the same pixel checks; `scripts/check-libmpv-imports.py` reads
  the real import table in the build job and fails on any dependency that is
  neither Windows nor shipped
- Risks: the installer grows from ~6.9 MB to ~40 MB (the DLL is 123 MB raw,
  ~32 MB compressed) — a visible change to what he downloads; hosted runner
  has no GPU driver (d3d11 on WARP), so the proof covers drawing and
  pixels, not frame cadence; the bar takes clicks only while the native
  surface has focus; a native stream that dies mid-film says so but does
  not fail over to another source
- Upscaling: libplacebo draws every frame at the window size, so a 1080
  source on a 4K window is always being scaled; the scaler is now chosen
  rather than inherited (fast = spline36, balanced = lanczos, best =
  ewa_lanczossharp with deband; Settings -> Player -> Upscaling, native
  only). The quality list carries a 4K row only where the display is 4K and
  the play fills the screen, because the render target is the player window;
  it plays the best source available at the best scaler. The real source and
  the real output are both kept and logged once per play as
  `diag-native-scale source=WxH output=WxH upscale=<profile> upscaled=<bool>`
- Pointer (HTML-row controls): picture mouse activity reaches the app
  through a WH_MOUSE_LL hook on a dedicated message-pumping thread,
  filtered to the picture rect AND to the picture being the topmost
  window at the point (WindowFromPoint parent/owner chain reaching
  the container), feeding `mivo://mpv-pointer` through a bounded
  queue and an emitter thread so the proc itself never logs or
  emits; the earlier SetWindowSubclass of mpv's child never
  installed (cross-thread, run 51694500853) and is removed. Hook
  install failure, install timeout and hook-thread death all fail
  open: controls never idle-hide that play. A generation slot per
  start keeps a late-installing timed-out hook from double-firing
  beside the next play's. Diagnostics (never behaviour):
  throttled emit counter/log in Rust (`mpv-pointer emit kind=...`,
  summary at stop), received counter in JS, pause lines naming their
  source (play-button/picture-click/keyboard/gamepad/external), and
  panel-toggle lines. The live-proof harness asserts inside/outside
  picture-rect clicks, button centres outside the container in screen
  px, container == picture rect within 2px initially, pre-panel, and
  after a real window move/resize/restore, container bottom at or
  above the timeline top, panel point pid = app or WebView2
  descendant, and one verdict line per stage (click, panel,
  double-click fullscreen, hover, geometry); each pass snapshots its
  own crash.log after stopping. Verdict arithmetic lives in
  `scripts/native-proof-assertions.mjs`, executed by the harness and
  tested behaviourally. Coverage: `player-mouse-hook.test.js`,
  `player-proof-harness.test.js`, `player-review-fixes.test.js`.
  Status: UNVERIFIED on Windows — needs CI click/panel/double-click
  proof and an owner-PC frame/log
- Review fixes (2026-12-25, UNVERIFIED on Windows/device): native
  fullscreen is one window mechanism (double-click, button, F,
  gamepad) serialized through the fullscreen sequencer; a player
  panel shrinks the picture to its larger side instead of hiding
  it whole (modal still hides), and a picture click dismisses an
  open panel without pausing; the rect cache records only
  confirmed `mpv_place` results and retries failures; EOF before
  90% of a known duration (or before anything played) fails over
  instead of completing; aid/sid is authoritative for track
  checks; stale native state / hook-failure reset per attempt.
  Pure decisions in `orchestrator.js` (`nativeEofVerdict`,
  `nativeTrackSelected`, `panelShrunkRect`), tested behaviourally
- Verification: CI `native-install-proof` and `native-bar-proof` artifacts
  (frames + JSON); owner-PC frame still required for the final look
- Status: PARTIAL — delivery and drawing proven in CI, including the loader
  import; on the owner's PC the first run failed on that missing import and
  the fix (shipping vulkan-1.dll) has not been seen there yet
- Stage 1 (2026-12-25, UNVERIFIED on Windows/device): HTML row owns
  controls; Rust forwards pointer from container + mpv child (no
  WS_EX_TRANSPARENT), state carries volume/mute/speed/aid/sid/buffering/
  tracks, commands aid/sid/sub-add validated, DPR/viewport rect, panels
  hide picture immediately, switch carries native position/state. Proof
  scripts assert OS hover/click/dblclick-fullscreen/panel; no merge,
  release or installer without owner's direct word.

## Audio and subtitles
- Files: `src/main.js`, `src/orchestrator.js`
- Dependencies: HLS audio tracks, subtitle services, OpenSubtitles
- Expected: every existing subtitle track listed/working; HLS dub
  surfaced when present, server-dub hidden then (Settings toggle);
  auto-subtitle follows chosen language; 8D audio real toggle
- Coverage: subtitles-all.test.js, v-series; `audio-panel hlsTracks=N`
  log line added v1.8.109
- Risks: fake dub options, duplicate tracks, burned-in subs presented
  as soft
- Verification: owner audio panel screenshot + log
- Status: PARTIAL — HLS dub praised by owner for anime; panel gaps
  reported 2026-12-19

## Watch history / Continue Watching
- Files: `src/main.js`, `src/storage.js`, `src/library-sync.js`
- Dependencies: localStorage, Google Drive sync
- Expected: dedupe by title+episode, progress preserved, clear is
  complete and sync does not resurrect
- Coverage: library-sync.test.js, storage.test.js
- Risks: quota-full writes (safe-write added v1.8.107), resurrection
  via sync tombstones
- Verification: tests + owner library checks
- Status: PARTIAL

## Favorites / library / lists
- Files: `src/main.js`, `src/library-sync.js`
- Dependencies: localStorage, Drive appdata sync, Google sign-in
- Expected: My List/Watched/Not Interested/Favorite Characters real;
  adding never refreshes/jumps; account isolation by Google `sub`
- Coverage: library-sync.test.js, v-series,
  tests/runtime/library-membership.test.mjs (LIB-A01 removal keeps
  Want/Watching, LIB-A02 seen {item,at} shape, LIB-A03 one episode
  never auto-watches the series; 2026-12-25, device UNVERIFIED)
- Risks: Drive consent missing (`drive-consent-needed` in logs),
  cross-account leakage
- Verification: owner sign-in + sync proof — still owed
- Status: PARTIAL — sync success not yet proven on owner PC

## Caching and offline behavior
- Files: `src/storage.js`, `src/main.js`, `src-tauri/src/downloads.rs`
- Dependencies: localStorage (effectively the database), candidate
  cache, server memory (name+host only, never signed URLs)
- Expected: safe writes with pruning of disposable caches, user data
  never pruned, stale-while-revalidate candidates, downloads to
  `Videos\Mivo` with pause/resume
- Coverage: storage.test.js (incl. pending writes visible to reads,
  unserializable reported not thrown; SYS-A02, 2026-12-25),
  server-memory.test.js
- Risks: quota exhaustion, WebView data loss = library loss, signed
  URLs persisted
- Verification: tests + owner storage-full absence in logs
- Status: PARTIAL

## Settings and themes
- Files: `src/main.js`, `src/i18n.js`, `src/ui-sounds.js`
- Dependencies: localStorage only (never Rust settings sync)
- Expected: 12-section Settings Center, every control real, 10 themes,
  gem colour selectable, UI sounds toggle, welcome replay; owner plate
  layout is black, huge title, left text sections, hairline rows
- Coverage: i18n.test.js, v-series
- Risks: fake controls, settings write loss, light-theme contrast
- Verification: owner Settings walkthrough; tests
- Status: PARTIAL

## Updates and installation
- Files: `src/main.js`, `src-tauri/src/lib.rs`
- Dependencies: GitHub releases/Actions artifacts, SHA-256 check
- Expected: in-app update check, silent NSIS install (setup.exe, not
  MSI), version bump every release, unsigned accepted temporarily,
  signed-but-invalid rejected
- Coverage: security.test.js (prebuild gate, allowlist), v-series
- Risks: update hijacking welcome/player, auto-check off ignored
  (fixed v1.8.94), code-signing certificate is an owner money decision
- Verification: CI run + owner install of named version
- Status: PARTIAL — builds delivered repeatedly; signing open

## Android app (separate surface, same repo)
- Files: `app/src/main/java/com/lagradost/cloudstream3/ui/mivo2/`
- Dependencies: CloudStream plugins engine, MegaRepo bootstrap
- Expected: Arabic-first RTL from-scratch UI matching desktop identity
- Coverage: emulator screens workflow; frame proof required
- Risks: claiming done from CI; restart loop (guard in staging-mivo79)
- Verification: owner visual verdict + frame — still owed
- Status: UNKNOWN — awaiting owner verdict on staging-mivo79

## MIVO PULSE predictive preparation (v1.8.118)
- Files: `src/pulse.js` (pure policy), `src/main.js` wiring,
  `scripts/pulse-harness.mjs`, `docs/engineering/OSS_ARCHITECTURE_RESEARCH.md`
- Dependencies: prepared playback/prefetch queues, series pin, server
  memory + hunt counters, hls.js config, localStorage `mivo.pulse.v1`
- Expected: rolling source profiles (EWMA + cooldown, host-only),
  bounded preconnect warmup on Details, adaptive buffer plan from
  measured seed/rebuffers, seek plan + seek-to-frame samples, prep
  hit-rate/ttff/seek summary in diagnostics log
- Coverage: `tests/v18118-pulse.test.js` (11 tests); harness 399 titles
  (Wikidata IMDb->TMDB 396/399; episode invariants 25 series/1123 eps
  ordered, no dupes; AniList/Vidrift 403 from check env, not app proof)
- Risks: warmup competing with first frame (bounded + save-data/slow
  line off), profile storage growth (64 cap), buffer plan regressing
  weak-line cushion (plan keeps 60s weak/rebuffering)
- Verification: owner-PC log lines `pulse-warmup`, `pulse-buffer`,
  `pulse-seek`, `pulse-summary` + ttff verdict; UNKNOWN until then
- Status: PARTIAL — policy tested, owner-PC proof owed

## v1.8.124 identity + PS5 focus + Control Center

- Cross-feed dedupe is multi-alias (imdb/anilist/mal/tmdb/exact
  title+year+type); derived Season>1 never canonicalises to its
  parent; embed season comes from the hunt target, not AniList S1
  numbering. Behavioral tests in `tests/v18124.test.js`.
- PS5 dynamic focus backdrop + Control Center (real toggles:
  interface sounds, spotlight rotation, autoplay next, skip
  intro) — UNKNOWN on the owner's PC until a frame/log proves it.
- Six rules unchanged in status: subtitles/loading/backdrop PASS
  in check environment; clean/dub partial; speed ≤3s still FAIL
  cold on the owner's PC. Vidrift/AniList 403 from check-env IP
  is not evidence either way.

## Downloads — 4K releases (v1.8.181)

**What it does.** The Downloads page also lists releases that exist only
as files: search a title, see each release with the quality and size the
source itself declares, and queue one. Queueing goes through the existing
download engine, so progress, pause, resume and offline playback are the
same paths a title download already uses.

**Files.** `mivo-desktop/src/releases.js` (parsing, size and space
arithmetic — pure, no DOM/Tauri), the "Downloads: 4K releases" section of
`mivo-desktop/src/main.js` (ids prefixed `dlr-`), `mivo-desktop/src/index.html`
(script order), `mivo-desktop/src/i18n.js` (`dlr*` keys), `mivo-desktop/src/styles.css`
(`.dlr*`), `mivo-desktop/src-tauri/src/lib.rs` (`page_text` command only).

**Depends on.** `download_start` / `download_pause` / `download_resume` /
`download_get_dir` (unchanged), `open_external` (unchanged), the hidden
webview fallback inside `fetch_page_ctx` (unchanged).

**Two refusals, both deliberate.** A download does not start unless free
space covers the declared size plus 1 GiB (or 2%, whichever is larger);
a finished download is compared with the declared size and the row keeps
the verdict — a toast alone would fade.

**Honest limit.** Every download button on these listings points at a
page that hands the file out after a click (an ad mediator), not at a
file. MIVO cannot resolve that without running the page's JavaScript, so
the row says so and takes the link the person pastes back. Automatic
resolution is not implemented and is not claimed.

**Verified.** `tests/releases.test.js` (13 cases against pages captured
2026-12-22) and a headless run of the real renderer over a mock bridge:
search, listing, disk refusal, queue, progress, pause, resume, completion
with bytes on disk. Not verified: the Rust `page_text` command compiles
and runs (no toolchain here — the CI `prebuild` gate is the first proof),
and nothing has run on the owner's PC.
