# Mivo Desktop — Architecture (current, 1.8.145 tree / 1.8.145 batch)

Actual code today: `src/main.js` (~19.3k lines: UI, catalog, hunt
wiring, player), `src/orchestrator.js` (~7.5k: identity, ranking,
commit policy, log formatting), plus `catalog-normalize.js`,
`artwork.js`, `i18n.js`, `playback-rules.js`, `pulse.js`,
`ranking.js`, `similar.js`, `storage.js`, `library-sync.js`,
`ui-sounds.js`, `boot-guard.js`. Rust core is
`src-tauri/src/lib.rs` (~9.3k: provider/extractor engine, stream
proxy with non-media rejection, downloads, updater, tray, Google
token in Windows Credential Manager). Settings are localStorage-only;
there is no `settings.rs` module (deleted, not emptied — snapshot
push cannot delete files, so removal from the remote tree needs a
delete-capable push by the owner). Playback is own-player-only:
provider -> extractor -> direct stream or honest failure; ordinary
trailers are the owner's exception and play in the YouTube player in
their own window. CI screenshot harness
(`scripts/ci-screenshots.ps1`) fails a stage when the toggles frame
md5 equals home, when the player log says Could not play / has no
diag-play first-frame, and when a coordinate click lands outside
the window or leaves the frame unchanged (empty-coordinate click).
Historical sections below describe earlier versions and are kept
for archaeology; where they conflict with this header, this header
and the code win.

# Mivo Desktop — Unified Streaming Architecture (v0.9.1)

## 1. Audit (before this change)

Playback worked, but the architecture was implicit and tangled in one
7,800-line `mivo-desktop/src/main.js`:

- **Discovery** (`collectCandidatesInner`) mixed four provider families
  inline — curated native providers, hundreds of repository extensions
  (16-worker pool), user Stremio addons, built-in embed servers with
  stream extraction — each hand-building candidate objects in slightly
  different shapes. Provider logic leaked into ranking and the player.
- **Ranking** (`rankCandidates`) was sound (dub first, quality,
  remembered source, server reputation, direct > native > embed,
  seekability) but operated on un-normalized shapes.
- **Recovery** (`failNext`) advanced by array index with no attempt
  bound: a pathological candidate list could retry for a very long
  time, and there was no session object holding position/policy.
- **Catalog** dedupe was by raw `id` only (`mergeItems`, `uniqItems`),
  so the same title arriving with different id forms could duplicate.
- **UX**: normal mode mostly hid servers already (one Play button,
  auto-selection), but loading copy said "Finding the best server…"
  and the Sources sheet was the only diagnostics surface.
- Already good and preserved: race-to-first-playable (no waiting for
  every plugin), dub hunting, server reputation/health stats,
  seamless switching with freeze-frame + position/subtitle carry,
  dead-embed probing, stall watchdog, candidate cache, one player
  node across cinematic/watch/fullscreen.

## 2. Component structure (after)

```
src/orchestrator.js   Pure, dependency-free, unit-tested (UMD:
                      window.MivoOrchestrator + Node require)
  canonicalMediaId / canonicalEpisodeId
                      imdb:tt… | anilist:N | mal:N | title:type:name:year
  dedupeMedia         unified catalog: duplicates collapse, richer
                      metadata wins, gaps filled from the duplicate
  normalizeSource     every adapter result -> one MediaSource model
                      {id, adapterId, kind, container, seekable,
                       quality, audioLang, order, native, url}
  dedupeSources       same URL from two adapters = one source
  createRegistry      provider adapters {id, discover(ctx)};
                      bounded concurrency, per-adapter timeout,
                      structured errors, discovery never throws
  selectSource        pure policy selection: preferred audio >
                      quality (user cap) + injected health score >
                      direct/native; downgrade below minQuality is
                      flagged, never silent
  PlaybackSession     one session across failures: bounded attempts,
                      no source retried, position preserved,
                      diagnostics() for Advanced mode
src/main.js           Adapters + UI. Existing provider families feed
                      normalizeSource/dedupeSources in rankedNow();
                      mergeItems/uniqItems dedupe by canonical id;
                      playCandidate/failNext run through a
                      PlaybackSession (max 20 attempts);
                      Sources sheet = Advanced diagnostics (canonical
                      id, attempt n/20, container, quality, audio,
                      per-source status). Normal mode copy no longer
                      mentions servers.
tests/orchestrator.test.js   node --test (npm test)
```

Only sources the user has enabled are queried. Nothing here bypasses
DRM, authentication, or provider restrictions; no new providers were
added and existing ones were not changed.

## 3. Migration plan

1. **Done (v0.9.1):** extract the pure policy layer; normalize at the
   ranking boundary; canonical dedupe in the catalog; bounded
   session recovery; diagnostics in the Sources sheet; tests.
2. **Next:** move each provider family behind `createRegistry`
   adapters one at a time (addons first — already a clean boundary —
   then built-in embeds, curated providers, extension pool), keeping
   the race-to-first-playable behaviour by streaming adapter results
   into the session instead of awaiting `discoverAll`.
3. **Then:** health monitoring summary (success rate / latency per
   adapter from the existing `mivo.serverStats`) in Advanced
   diagnostics; codec reporting where the container exposes it
   (HLS variant codecs), still diagnostics-only.

## 4. Tests

`npm test` — 9 tests, all passing: canonical ids; duplicate media
collapse + metadata merge; source normalization/validation; source
dedupe with provenance; provider failure + timeout isolation;
bounded discovery concurrency; selection (quality, user cap,
preferred dub audio, embed policy, downgrade flag); playback
recovery (bounded retries, no repeats, position preserved); clean
exhaustion.

## 5. Remaining limitations (honest)

- Provider families still live in `main.js`; the registry exists and
  is tested, but discovery wiring migrates incrementally (step 2
  above) to avoid breaking working providers in one rewrite.
- (Superseded in v1.2.4, see below.)
- Attempt bound is 20 per session; the manual "Next server" button
  remains as the user's explicit override path in Advanced use.
- No Rust changes; CI Windows build + Mostafa's machine are the
  runtime proof, as with every desktop release.

## 6. No-embed rule (v1.2.4) — CloudStream extractor architecture

Mostafa's hard rule: no video ever plays in a player that is not
Mivo's. This is exactly how CloudStream organizes servers
(`library/.../utils/ExtractorApi.kt`): a provider's `loadLinks`
hands embed URLs to `loadExtractor(url, referer, ...)`, which
dispatches by host to a registered `ExtractorApi` (name + mainUrl +
requiresReferer; exact host first, then fuzzy mirror match), and
the extractor emits `ExtractorLink` direct streams (m3u8/mp4 +
referer/headers/quality) for CloudStream's own player. An embed
page is never displayed.

Desktop now mirrors that end to end:

- Rust `EXTRACTORS` registry + `load_extractor` dispatch (exact
  host, then mirror label, then generic chain miner). Specialized
  extractors: YouTube (trailers, innertube muxed formats),
  Doodstream (pass_md5 flow), Streamtape (get_video); registered
  hosts MixDrop/Filemoon/Mp4Upload/Vidsrc/Vid3rb/VidTube go
  through the generic miner (iframe/gate chains, packed scripts,
  data-api, window.CFG/metaApi, apiToken API).
- `generic_links` returns direct streams only; providers resolve
  their embeds through the registry before anything reaches JS.
- Frontend candidates are direct-only (`isPlayable` guard in
  ranking, cache v3 purge, playCandidate skip, openPlayer
  extraction-or-fail). `normalizeSource` rejects embed outright
  and `selectSource` cannot revive one, even with
  `allowEmbedFallback: true`.
- The embed player, overlay masks, dead-embed probe, mini-player
  iframe and YouTube trailer iframe are deleted. Ordinary trailers play in the YouTube player in their own window (owner exception).
- Extraction failure means that server contributes nothing. There
  is no fallback player, by design. Protected/Turnstile-gated
  servers therefore simply do not appear until an extractor can
  resolve them — the honest cost of the rule.

## Stability repair (v1.3.0)

Verified against current code; false positives noted honestly.

- Single-instance: probes ports 47829-47833 for an exact MIVO_OK
  reply before binding the first free one, so an unrelated process
  squatting on 47829 no longer kills startup; a racing instance on
  a lower port wins. Fail-closed only if all ports are squatted.
- Render watchdog is log-only by design (v0.6.4); docs now match.
  Reloading from the watchdog thread was a crash suspect and stays
  disabled.
- Main-player hls.js pinned to 1.5.13 with bounded load timeout.
  (Local bundling still pending; CDN failure degrades honestly.)
- `proxy_fetch` no longer buffers whole media: ranged replies
  collect only the requested slice (32 MB window, prefix discarded
  while streaming), unranged bodies truncate to a bounded 206
  window the player continues from, playlists cap at 4 MB,
  unsatisfiable ranges answer a real 416 with `Content-Range:
  bytes */total`. The Tauri protocol responder takes a Vec<u8>,
  so this bounded-window model is the streaming equivalent here.
- SSRF: URLs not entered by the user (repository pluginLists,
  provider stream URLs) must be public http(s) — literal
  private/loopback/link-local IPs, localhost/.local/.internal and
  credentialed authorities are refused. User-entered source URLs
  (e.g. a local Stremio addon) remain allowed explicitly.
  `fetch_json` bodies cap at 16 MB; pluginLists cap at 64.
- Updater: final redirect host revalidated, 500 MB cap, installer
  must be a plausible PE (MZ + size), PowerShell extraction passes
  paths via environment (no string interpolation), install path
  canonicalized inside the update temp dir. Builds are unsigned,
  so signature verification is not yet possible.
- Relation normalization: Wikidata follows -> prequel,
  followedBy -> sequel (direction corrected), applied in
  groupRelatedWorks for every provider.
- CSP set (was null): self + jsdelivr scripts, Google Fonts,
  https/http images/media/connect for catalogs and streams,
  ipc + mivo-stream protocol, frame/object none.
- Already fixed before this pass (not re-done): downloads 416
  resume handling, PlaybackSession bounded recovery in the main
  flow, duplicate-media merging, derived-season presentation.
  Still open: full registry-driven discovery migration, Google
  refresh token in localStorage (needs OS credential store),
  Series Navigation separate-pages mode was removed by user
  decision (derived parts only), cargo tests exist but CI
  workflow does not run them yet.

## Instant content readiness (v1.3.1)

Opening Details or a derived-season page starts discovery for the
exact episode Play will open (resume target first): the existing
concurrent source hunt (fast lane + bounded extraction + plugin
pool) plus shared subtitle discovery (preferred languages first,
batches of 4, deduped and cached 2h per canonical episode id; the
player panel reuses the same entry instead of re-probing). A
compact readiness strip paints only verified results progressively
— stream count, qualities and audio kinds candidates actually
carry, subtitle languages that returned real hits — with
"checking" kept distinct from confirmed availability. The next
episode's sources preload behind the current hunt through the
single queued background slot. Navigating away abandons background
hunts (workers stop taking new queries/pages/extensions; a hunt
Play claimed is never abandoned). Persisted candidate cache
entries carry a provider-configuration fingerprint
(`configFingerprint` in orchestrator.js: enabled providers/
built-ins, disabled extensions, repositories, user addons);
results from another configuration are not reused. Readiness
summary/next-episode/cache-key models are pure and unit-tested.
Honest limit: first-open readiness still depends on provider
network latency — instant is guaranteed from cache/prefetch, not
from a cold hunt.

## v1.3.7

- Mini player removed entirely (button, setting, corner player and
  always-on-top window): Back/navigation closes playback. PiP stays.
- IMDb/MAL chips sit beside Favorite and wrap/grow instead of
  clipping the score or MAL add-to-list button.

## Episode ready in ~2s (v1.3.9)

First-stream latency pass, root causes removed instead of caps
raised: Rust extraction (`generic_links`, embed chains, AJAX
server lists) and provider search templates now race and return
on the first direct stream/result with a short grace, instead of
`join_all`/sequential templates gating the answer on the slowest
dead server; Anime3rb reuses a pooled client + cached Livewire
session (one round trip per search, stale-session retry). In JS
the hunt race is event-driven (first direct stream starts, 40ms
grace; chosen-dub grace capped at 800ms) instead of poll +
quality thresholds, picked result pages open in parallel, the
plugin pool starts immediately, card hover starts the hunt and
warms hls.js, subtitle discovery waits for a ready stream, Play
abandons competing background hunts, the winning stream is warmed
through the proxy before Play, and HLS starts with fragment
prefetch + a conservative ABR estimate + faster dead-server
failover. Honest limit: a cold title no fast source carries still
depends on provider network latency; cache/prefetch/hover paths
are the instant ones.

## v1.4.0 — audit fixes batch

From the 2026-12-16 desktop audit + user report (both read against
current code; several findings were already fixed in v1.3.8/v1.3.9,
e.g. the 56 Arabic anime strings). Implemented:

- hls.js 1.5.13 bundled locally (`src/hls.min.js` + license note):
  HLS no longer depends on jsDelivr; CSP `script-src` drops the CDN.
- Arabic search: diacritic/hamza-insensitive matching over English
  and Arabic titles in suggestions and catalogue search; known
  Arabic titles resolve to the English title the catalogue indexes.
- Subtitle discovery is two-phase: preferred/Arabic/English/UI
  languages first (~4 requests per details page instead of ~60);
  the full sweep runs when the player panel opens or 20s later.
- GPU acceleration is an explicit opt-in (Settings -> Appearance,
  flag file read before webview creation). Software rendering
  remains the default that keeps WebView2 alive on old hardware.
- Window geometry persists (`window.json`): position/size/maximized
  restored on any connected monitor instead of force-centering on
  the primary screen; saved on close and throttled on move/resize.
- Single-instance port exhaustion now shows a native message
  instead of exiting silently.
- Downloads: default folder is visible `Videos\Mivo` (existing
  downloads keep their paths), a free-space floor refuses starts
  on a full disk, explicit quality re-download replaces a completed
  copy (480p -> 1080p without deleting first), and index save
  falls back to a direct write if rename fails.
- Duplicate curated providers merged (EgyBest/FaselHD/TopCinema
  mirrors folded into one entry each, JS + Rust tables).
- Dead surface removed: unused `native_providers`/`crash_log_file`
  commands, `mini` capability window, dead trailer branch in
  `openPlayer` (Play can never open a trailer). `open_external`
  is allowlisted to IMDb/MyAnimeList/Google/GitHub.
- Cast-photo cache lock is poison-safe; update installer version
  parsing tolerates naming changes; Enter/Space activate any
  focusable card.

Deliberately not changed: English remains the desktop default
(Mostafa's explicit choice, audit suggestion declined); the
built-in Google desktop OAuth client stays so sign-in is one click
(desktop-client secrets are not confidential per Google's installed
-app model, and removing it breaks every installed copy); installer
code-signing and credential-manager token storage remain open
(they need a certificate / OS-store migration, documented earlier);
HLS segment downloads remain sequential.

## v1.4.1 — deep reliability (download lifecycle, cancellation, fullscreen)

- Downloads: a worker registry (`WORKERS`) owns the real
  `JoinHandle` per download id. Delete/cancel await the actual
  task instead of polling status for a fixed 5s and deleting under
  a possibly-live worker (which recreated files/records). A
  `DELETING` tombstone refuses racing start/resume/spawn during
  deletion; a start/replace under a live worker returns the
  existing record; pause->resume while the previous run finishes
  sets a restart flag on the same worker instead of spawning a
  duplicate. App exit flags live workers to pause (partials stay
  resumable). Lifecycle rules are a pure `lifecycle_allows` table
  with Rust unit tests.
- Discovery: `discoverAll` gives every adapter an `AbortSignal`
  (`ctx.signal`); per-adapter timeout and an external `opts.signal`
  actually abort cooperative adapters, queued adapters never start
  after abort, late results are discarded, and `opts.dedupeKey`
  shares one in-flight run per content/episode.
- Fullscreen: transitions serialize through a tested
  `createFullscreenSequencer` (orchestrator.js) — superseded ops
  are skipped, a slow fullscreen(true) can no longer land after
  the close restore. The player fullscreen button uses the same
  native-window system as fullscreen-on-play (HTML element
  fullscreen only as non-Tauri fallback).
- Player teardown: a throwing cleanup can no longer block
  close/restore. Settings import is type-validated against the
  defaults, size-capped, and never imports credentials from a
  file (export already strips them).
- Tests: `npm test` now runs orchestrator + reliability suites
  (32 tests: abort/dedupe/fullscreen included). Still open: the
  Windows CI workflow does not run `npm test`/`cargo test` before
  building — workflow files cannot be snapshot-pushed, so that
  step needs the GitHub web editor; installer signing and
  credential-manager token storage remain open as before.

## v1.4.2 — targeted reliability fixes

- Playback stale-result race: every Play begins a session token
  (`createPlaybackSessions`, orchestrator.js) carrying the full
  canonical work+episode identity and a generation. The
  fresh-source retry in `playCandidate()` previously validated
  only the series id, so switching episodes of the same series
  mid-hunt let episode 1's results overwrite episode 2. Retry
  results and late discovery publishing now require the exact
  claiming token to still be current; close/download/manual open
  invalidate. Regression-tested (episode switch during hunt,
  same-episode replay, close).
- HLS loader: attempt-scoped `createLazyScriptLoader`. A hung
  hls.min.js load previously left one shared promise pending
  forever; timeout now tears the attempt down (script removed)
  and the next call reinjects. Concurrent callers share one
  injection; stale callbacks cannot settle a newer attempt.
  Tested: success, error, timeout, retry-after-timeout, stale
  callback, concurrent callers.
- Downloads: pause/cancel/delete are honoured DURING network
  waits (`controlled()` wraps send/chunk/playlist/probe/poster
  and retry sleeps), not only between chunks — a hung connection
  no longer ignores cancellation until its own timeout. Worker
  registration is atomic: state+JoinHandle are stored under the
  registry lock, closing the window where delete found a
  handle-less entry and deleted under a live worker. Pure
  `spawn_decision`/`should_rerun` + controlled-cancellation unit
  tests added (delete/start race, resume-during-shutdown,
  shutdown-pauses-not-cancels).
- Adapter cancellation audit: the registry adapters honour
  AbortSignal (v1.4.1, tested). The live discovery path is Tauri
  invokes, which cannot take an AbortSignal; those hunts are
  bounded by per-call timeouts, stop taking new work when
  abandoned, and — as of this version — their late results can
  only publish into the playback session that claimed the hunt.
- CI test enforcement: `npm run build` now has a `prebuild`
  gate running `npm test` and `cargo test` before installers are
  built; either failure fails the Windows workflow (which runs
  `npm run build`). No package-lock.json/Cargo.lock exist in the
  repo, so reproducible `npm ci` is not possible yet; generating
  and committing lockfiles remains open, as does adding explicit
  test steps to the workflow file itself (cannot be
  snapshot-pushed).

## v1.4.3 — integration testing & final stability

- Download lifecycle races found by integration review, fixed:
  `spawn()` set CTRL_RUN before the busy check, so a resume racing
  a delete overwrote the delete's CTRL_CANCEL and the worker kept
  downloading while deletion waited; the flag is now set only
  after the spawn decision, under the registry lock. Cancel now
  holds the same refcounted busy guard as delete for its whole
  worker await (a resume mid-cancel could spawn a run the cancel
  then cleared files under). Resume-during-shutdown: the
  finishing run's `finish()` overwrote "queued" with paused/failed
  and `should_rerun` then refused, losing the resume; it now
  reruns when the control flag says RUN (a later pause/cancel
  flips the flag and wins), never for completed/cancelled.
- App shutdown waits: ExitRequested defers exit (prevent_exit,
  off the UI thread) until download workers have actually paused
  via `shutdown_and_wait` (5s bound), then re-issues the exit.
  Previously it flagged pause and exited in the same breath,
  risking death mid-chunk-write. Partials stay resumable.
- Integration tests: `tests/integration.test.js` wires sessions +
  discovery + PlaybackSession failover + HLS loader the way
  main.js does (episode switch/close/replay/next-episode late
  hunts never apply; bounded failover preserves position; HLS
  timeout then retry). Rust tests register fake workers in the
  real registry: delete-await never recreates files,
  shutdown_and_wait pauses promptly and waits, busy refcount.
- Security re-audit: CSP local-only scripts (unsafe-inline kept
  for inline onerror handlers — defense-in-depth item), IPC
  capabilities minimal, open_external allowlisted, updater host
  allowlist + PE check (unsigned builds remain the known open
  item), embedded Google desktop OAuth client unchanged by
  design (one-click sign-in; desktop client secret is not a
  confidential credential in Google's model).

## v1.4.4 — instant images, logo title, MAL chip link
- Root causes (verified live sizes): details poster asked for
  medium first (Loki 83KB) defeating the card-cached small (35KB);
  banner medium (522-720KB) started in parallel and starved
  poster/logo/stills; logo PNG is 165-310KB and was never warmed,
  so the title stayed plain text; episode stills were w342 and
  native lazy inside #view left on-screen stills as placeholders;
  art only started after meta+similar fetches painted.
- Fixes: small-first everywhere with medium/w342 upgrade behind;
  banner big deferred until small paints (fail/2.5s fallback);
  hover + details-fetch warm poster-small/banner-small/logo (not
  banner medium); IntersectionObserver promotes art near scroll;
  10s stall watchdog moves visible art to its next candidate;
  episode stills w185 (~6KB) first 8 eager. Known logo paints
  instantly with no text flash.
- MAL chip itself is now the link to MyAnimeList (role=button,
  keyboard Enter/Space); "Add to my MAL list" remains a separate
  inner button. IMDb chip already behaved this way.

## v1.4.5 — security & architecture hardening

- Google tokens out of localStorage: the refresh token lives in
  the Windows Credential Manager (keyring crate, service
  `com.mivo.desktop.google`); Rust stores/rotates/reads it and
  tokens never cross to the frontend (the access token is used
  once for userinfo and dropped). localStorage keeps only the
  public profile + expiry (`scrubGoogleAccount`, unit-tested).
  Pre-1.4.5 entries migrate once via `google_token_store`, then
  are scrubbed; sign-out deletes the credential. Boot refresh is
  single-flight (`createSingleFlight`) so token rotation cannot
  race itself.
- CSP: `script-src 'self'` — `'unsafe-inline'` removed. Every
  inline `onload`/`onerror`/`ontoggle`/`onclick` was replaced by
  delegated capture listeners in main.js, and the index.html boot
  guard moved to `src/boot-guard.js` (first incremental module
  split; behaviour unchanged). `style-src 'unsafe-inline'`
  remains: 80+ inline style attributes and the critical boot CSS
  need it; removing it is a larger refactor, documented not done.
  img/media/connect still allow http(s): catalogs, posters and
  provider streams require it.
- Updater Authenticode: `verify_installer` now runs
  Get-AuthenticodeSignature (path via environment, no string
  interpolation). A signed-but-invalid/tampered/untrusted
  installer is always rejected. Builds are still unsigned (no
  certificate — a purchase decision), so `NotSigned` is accepted
  for now; `MIVO_REQUIRE_SIGNED_UPDATE=1` flips to strict
  rejection the day signing lands. Policy is unit-tested in Rust.
  Rejecting unsigned today would kill the in-app updater, so that
  part is explicitly NOT claimed done.
- Settings architecture, reconciled: localStorage-only is the
  design (Rust settings invokes killed v0.6.5/v0.6.6; see main.js
  comment). `settings.rs` is deleted locally; remote deletion needs a delete-capable push,
  now labelled as such at the top of the file; README no longer
  describes it as the live settings model.
- CI: `npm run build` triggers `prebuild` (`npm test && cargo
  test`) before Tauri packaging, so either suite failing fails
  the Windows workflow before NSIS/MSI installers exist. The
  workflow file itself still has no explicit test steps (it
  cannot be snapshot-pushed); the gate is equivalent.
- Audit of download lifecycle / fullscreen / HLS recovery /
  stale requests: covered by v1.4.1–v1.4.3 fixes and their
  tests; no new confirmed bug found in this pass. OAuth refresh
  race was the one new fix (single-flight above).
- Remaining risks: unsigned installers (needs a code-signing
  certificate), embedded Google desktop OAuth client (by design
  for one-click sign-in), style-src unsafe-inline, main.js still
  one large module beyond boot-guard/orchestrator extraction.

## v1.4.6 — deep playback & server reliability

- Confirmed bugs fixed: (1) video error + HLS fatal + stall
  watchdog could each call failNext for one death, skipping
  several servers — now one failure transition per rendered
  attempt, and failNext rejects stale opts (old candidate index /
  session token) so a previous episode's events cannot fail the
  current one. (2) PlaybackSession was bookkeeping only; the real
  playCandidate path now claims through it — duplicate stream
  identities (same file via another provider/proxy/signed query)
  are refused, the 20-attempt budget is shared, and a fresh hunt
  after expired cached URLs re-claims each identity once without
  resetting the budget. Explicit user picks may revisit. (3) HLS
  fatal errors failed over instantly; now bounded recovery first
  (network: startLoad x2, media: recoverMediaError x2, codec:
  immediate failover) via the tested decideHlsRecovery policy.
  (4) Stall failover was a fixed 3.5/4.5s and could fire mid-seek;
  now adaptive to connection downlink and phase, re-armed while
  seeking/paused. (5) Server reputation fragmented across label
  spellings (EgyBest/egibest, FaselHDX, www. hosts, سيرفر N);
  canonical keys + legacy merge. Health now counts stalls and
  proven stable playback seconds beside startup latency, and its
  ranking influence is bounded so quality/audio stay separate
  dimensions. (6) Quality trusted labels and URL text; verified
  HLS rendition height now overrides claims, URL tokens are not
  quality evidence, seekable is unknown until metadata, and seeks
  clamp to finite duration + real seekable ranges. (7) Switching
  lost playback rate and pending seek target; both (plus pause/
  volume/mute/subtitle carry) are preserved. Preferred dub now
  selects an in-stream HLS audio rendition before switching
  servers, and the quality panel changes HLS level in-stream
  before switching. Late better sources upgrade a <=480p start.
- Tests: tests/playback.test.js (11 tests: slow startup windows,
  network/manifest/segment/media/codec recovery, duplicate
  identity across providers, expired-source fresh claim, manual
  revisit vs bounded failover, stale session events, seek clamp,
  in-stream audio match, stats alias merge, health dimensions,
  quality/audio separation). npm test 60/60. No Rust changed;
  CI build is compile proof, his machine is final proof.
- Remaining limits: provider quality labels are still unverified
  until a manifest/frame proves them; HLS recovery adds up to
  ~2.4s before failover on a truly dead network path; reputation
  is local per host+label, not per title.

## v1.4.7 — near-instant playback + TTFF instrumentation
- Audit first: discovery already races first-playable (40ms grace,
  800ms dub cap), candidates stream into a shared queue, late
  results publish behind playback, cache/prefetch reuse, expired
  URLs get one fresh hunt. Remaining blocking ops before the
  video source: openPlayer awaited a cold HLS script load before
  painting the player shell, and recordHistory wrote localStorage
  synchronously on the Play path.
- Fixes: player shell paints immediately, HLS engine attaches in
  parallel when the local script lands (honest failover if it
  never does); history write deferred to idle; HLS startLevel 0
  (smallest rendition = fastest first segment, ABR climbs,
  quality-floor guard unchanged).
- Instrumentation (mandatory stages): click, discoveryStart,
  firstProvider, firstStream, candidateSelected, playerInit,
  manifestParsed, firstSegment (FRAG_LOADED / loadeddata),
  firstFrame (requestVideoFrameCallback, playing fallback).
  Pure createPlaybackTiming in orchestrator.js (first mark wins,
  largest gap named); one `ttff total=… source=cold|prefetch|
  cache|persisted-cache gaps… largest=…` line to crash.log per
  Play, last 20 in localStorage mivo-ttff.
- Before/after: no real-session measurement exists yet — the
  instrumentation IS the measurement; do not claim 2-3s until
  crash.log ttff lines from his machine prove it. Removed
  waits are bounded: cold HLS load (script parse) off the shell
  path, history write off the Play path, first segment at the
  smallest rendition instead of the 1.2Mbps-estimate pick.
- Tests: 2 TTFF tests in tests/playback.test.js; npm test 62/62.
  No Rust changed; CI build is compile proof.

## v1.4.8 — windowed trailer + official anime OP/ED
- Trailers no longer open the dedicated player or go fullscreen:
  the trailer modal is the player window. Clicking Play trailer
  (banner, Trailers & Extras card, season trailer, Sources sheet)
  opens the modal and plays inside it — direct stream extracted
  as before (no YouTube iframe, no server player), plain Mivo
  <video controls> in the 16:9 modal, HLS attached when the
  extracted trailer is HLS. openPlayer({trailerOnly}) redirects
  to the modal as a guard; playTrailerInMivo (fullscreen path)
  deleted. Close/Escape/backdrop stops and destroys playback;
  a generation guard keeps a slow extraction from painting into
  a closed/reopened modal. Extraction failure stays in the
  window with an honest retry.
- Trailers & Extras gains the anime's official openings/endings:
  AnimeThemes lookup by exact MAL entry (season-aware via the
  AniSkip MAL resolver on derived season pages), cached 7 days.
  Pure normalizeAnimeThemes (orchestrator, unit-tested): OP/ED
  only, one card per entry version (OP1, OP1 v2, ED1…), best
  hosted video per entry (creditless first, then ≤1080p/BD),
  spoiler/NSFW deprioritised, only animethemes.moe WebM links.
  Cards show song + artists and play in the same trailer window.
  No match/API down removes the placeholder section/tab; nothing
  is invented. AnimeThemes JSON API is deprecated upstream; if
  it is removed, this needs the GraphQL endpoint.

## v1.4.9 — YouTube-level instant playback (predictive + staged)

Mostafa reported ~1 minute to first frame on v1.4.7. Code audit
found the waits, in order of impact:

1. **Discovery flooding**: the provider/plugin/embed tail was
   released after only 600ms, so every search landed at once and
   strangled the fast source on a slow line/old PC. Now staged
   lanes (`laneReleaseMs`): fast lane (8 providers, 3 plugin
   workers, 2 embed extractors, 3 addons) immediately; the tail
   releases after the first stream or a real deadline
   (1.8–2.5s), staggered. Nothing is skipped; the tail enriches
   behind playback. Fast-lane providers run their first two
   queries in parallel (one hanging search no longer burns its
   timeout before the query that returns). Next-episode discovery
   no longer competes with the current first frame: it waits for
   a 12s buffer cushion (`playbackBufferCushion` + drain on the
   position timer).
2. **Stale signed URLs replayed blindly**: persisted candidates
   were trusted up to 24h. Now multi-layer cache: signed URLs
   fresh 15min, stale fallback with parallel refresh up to 24h,
   known expiry (epoch/SigV4/JWT, proxy-unwrapped) dropped
   outright (`streamUrlExpiry`, `candidateCacheDecision`).
   Metadata (host/quality/audio/expiry, no signed URLs) persists
   separately in `mivo.candidateMeta.v1`. In-memory cache has the
   same fresh/stale treatment.
3. **MP4 proxy buffering**: `proxy_fetch` could collect 64MB
   before returning. Progressive files now return a 4MB
   first-frame window as a correct bounded 206
   (`proxy_body_cap`, Rust-tested); HLS segments stay whole.
4. **Duplicate hunt on failover**: exhausting candidates launched
   a second full hunt beside the still-running background tail.
   Runs stay joinable (`activeCandidateRuns.waitForCandidates`);
   failover waits up to 6s for late finds first.
5. **HLS startup retries**: manifest/level 3.5s, fragment 7s,
   retries 1/2/2 (was 6/6/12s, 4/6/6). An active background hunt
   counts as alternatives for the stall window. Chosen-dub wait
   800→450ms, then seamless switch when the dub lands. Next
   candidate is connection-warmed 350ms after the winner starts.

Predictive preparation: intent (Play/episode 80ms, card 320ms),
Details readiness, next episode behind buffer cushion, plus
bounded viewport prefetch (IntersectionObserver, 900ms dwell,
max 2, none on save-data/<1.5Mbps, intent preempts). Cold Play
shows the responsive shell with live progress and Sources access
while discovery continues; first direct stream still starts after
40ms grace without waiting for all providers.

Diagnostics: TTFF lines now carry cache state
(cold/intent/memory-fresh/memory-stale/persisted-fresh/
persisted-stale), provider host, rebuffer count/ms, stage gaps
and largest gap; a `ttff-summary` line reports cold/warm
median/p75 from recorded samples only (ring 40). No 1–3s claim
until `ttff` lines from Mostafa's machine prove it; first-open
speed still depends on provider/network latency.

## v1.5.0 — adaptive server memory

Persistent server reputation upgraded from the flat v1.4.x
label|host stats to memory v2 (`mivo.serverMemory.v2`, legacy
`mivo.serverStats` migrates once and is removed). Schema:
`{v:2, servers:{label|host:stats}, scopes:{kind|label|host|id:stats},
updatedAt}` where stats carry decayed play/extract counts, stalls,
stable seconds, extraction latency, TTFF samples, quality, failure
streak, last success/failure/validation, and the last 12 outcomes.
Identities are canonical label + bare host + scope ids only — no
signed URL, token, or query string is ever stored.

Scoring: scoped buckets (exact episode > content > type >
protocol > quality) blend over the provider bucket, weighted by
evidence; missing context coverage pulls the score toward neutral
so success on one title does not imply success on every title.
Counts decay with a 14-day half-life; records idle 180 days are
pruned (caps: 250 servers / 800 scopes). Tiers: reliable /
promising / unverified / degraded / temporarily-unavailable
(3+ recent failures, recovering automatically — never a permanent
blacklist). Influence stays bounded to the ranker's existing ±180
reputation dimension; chosen dub and quality remain separate.

Wiring: extraction/play/stall/stable events record with the hunt's
or player's context; candidate ranking and provider/extension/
embed discovery ordering are context-aware; a `server-memory`
diagnostics line logs provider/promising/tier counts per hunt.
Offline, global-outage, local-codec, and user-cancelled failures
are classified and never recorded against a server. Progressive
fallback is unchanged: cached exact-content candidates first,
promising providers in the fast lane, staged tail behind playback.
Tests: `tests/server-memory.test.js` (repeated success, context
isolation, demotion/recovery, fast-unstable vs slow-stable,
network-aware recording, decay/pruning, migration, tier plan).
No warm-start timing claim until `ttff` lines from a real machine
compare cold vs warm.

## v1.5.1 — design mockup applied

His design screenshot applied to the shell and Home: inset rounded
sidebar/content panels on a darker shell, labeled nav with an
outlined active pill, MIVO lockup, profile at the sidebar foot
(as in the mockup), search pill floating over a full-bleed hero,
FEATURED + `#n today` badges, pill Watch/Details actions with a
circular add-to-list, hero thumbnail strip (active outline +
progress bar) with an `01 — 0n` counter replacing the dots, plain
rail headings with arrows, and landscape Continue Watching cards
with a kind/episode badge. No feature removed: Animation/Taste
nav entries, hover actions, and carousel rotation/pause behavior
are unchanged; thumbnails reuse the same `data-a="spot"` switch.

## v1.5.2 — adult content filter

One persistent app-wide content filter, enabled by default, with its
toggle in Settings → Privacy & Security. The pure classifier lives in
`orchestrator.js` (`adultContentReason`, `isAdultContent`,
`filterAdultContent`, `isAdultPlugin`, `isAdultCandidate`) and uses
strong metadata signals only: explicit adult flags, exact categories
such as IMDb genre `Adult`, AniList `isAdult`, Jikan explicit genres /
`Rx - Hentai`, NC-17/X/R18 certifications, and CloudStream plugin
`tvTypes: ["NSFW"]`. Ordinary R/TV-MA/18+ works, erotic thrillers
without an explicit adult category, works whose overview merely
discusses pornography, and the `xXx` franchise are not hidden.

Raw catalog/library/cache data is preserved and filtered dynamically
at consumption, so turning the filter on applies immediately and
turning it off restores held/stored content without deleting it.
Curated AniList discovery/seasonal/genre rails remain non-adult even
with the filter off; adult anime can still surface through search and
the general catalog when the user explicitly disables the filter.
Coverage includes Home hero/rails, Discover/Movies/TV/Anime/Animation,
genre chips, catalog and instant search, Continue Watching, Library
lists, History, Profile, Taste DNA, Cinema Wrapped, bookmarks,
favorite characters, recommendations/More Like This/related and
studio/person works, anime discovery/airing/new episodes, artwork and
source prefetch, Details/season/trailer guards, playback/download
guards, candidate/provider results, extensions/repositories/user
sources, new-episode notifications, and download list/toasts. Rust
preserves `adult`/`isAdult`/`age_rating`/`tags` for Cinemeta, AniList,
and Jikan fallback data; new downloads stamp `adult` on the record.

Honest limits: classification depends on provider metadata, so a work
with no explicit adult signal anywhere can still slip through until a
richer copy/details response classifies it. Old download records made
before v1.5.2 carry no classification; they are hidden when the known
catalog item is adult, but an otherwise unknown old download remains
visible because the user explicitly downloaded it and the record alone
cannot prove its classification. Stored adult plugins from before
`tvTypes` was preserved may need one repository refresh for the
strongest signal, though explicit names/descriptions are filtered
immediately. Tests: `tests/content-filter.test.js`.

## v1.5.3 — source audit, instant lane, YouTube trailer, characters, favorite episodes

Live source audit (2026-12-16, read-only): all seven starter
repositories returned valid metadata (204 plugins). That does not
mean every plugin works on desktop: `.cs3` files are Android
plugins and cannot run in Tauri; the desktop generic engine can
only attempt a recovered site domain with generic search templates.
About 47% of starter plugins have only a guessed `slug.com` domain.
Repository `status` is now preserved: `status=0` (DOWN) plugins are
skipped, guessed-domain and Slow plugins rank behind real-domain
ones, and repository aliases of curated providers (FaselHDX,
Topcima, EgyBest/Egibest, MyCima, Anime3rb) no longer run duplicate
guessed-domain hunts. Extensions badges say Ready / PC engine /
Guessed site / Marked down honestly.

Audited baseline priority (real title searches from the audit
network; blocked there is not proof of blocked in Egypt, so nothing
was deleted): Arabic movies/series Wecima → FaselHD → EgyBest →
Aflaam → MyCima → Aradrama → Lodynet, with TopCinema/Shahid4u/
Cimalight/Cinemana/StarDima demoted until re-verified; anime
Anim3rb → HiAnime → Reanime → GogoAnime → AnimeGG (Conan Araby and
Anime4up behind them); IMDb embed extractors 2embed → vidsrc.sh →
vidsrc.to → multiembed. `sourcePriorityScore` feeds provider fit
together with chosen-dub language and adaptive server memory, so a
baseline favourite that keeps failing on the user's network is
demoted by memory.

Instant lane: the t=0 burst is cut from eight providers × two
queries + three plugin workers to five providers (second parallel
query only for the top two), one immediate plugin worker, three
immediate embed extractors, and extraction concurrency 4. The tail
still runs after a first stream/deadline and enriches behind
playback. Server/source toasts coalesce by family for 12 seconds
and the toast stack caps at three; routine switching/searching
status lives in the player shell, not a stream of messages. No
first-frame timing claim is made until `ttff` lines from the user's
PC prove it; extraction itself was not proven by the audit.

Trailer exception (explicit user correction): a YouTube trailer
plays normally in YouTube's embedded player inside the trailer
window, never fullscreen. CSP `frame-src` allows only
`youtube-nocookie.com`/`youtube.com`. Official anime OP/ED direct
media still plays in the modal `<video>`, and movie/episode streams
still never use an embed/server player — direct extraction into
Mivo's player or nothing.

Characters: actor age uses birth and death dates (TVMaze
`deathday`, Wikidata `P570`); a deceased actor shows age at death,
and an implausible living age such as 130 is omitted instead of
displayed. Character cache bumped to v4. Anime character
descriptions prefer MyAnimeList (Jikan `about`, exact MAL character
id in the modal) over AniList, while AniList still supplies
art/voice/facts; the two sources race in parallel.

Favorite episodes: heart on every episode row, stored in
`mivo-fav-episodes` as a normalized item+episode snapshot, shown in
Library → Favorite Episodes, Library overview and Profile, with
exact-episode Play, Details opening, remove, content-filter hiding,
and library export/import/clear coverage. Tests:
`tests/v153.test.js` plus the updated CSP assertion in
`tests/security.test.js`.

## v1.5.4 — episode fullscreen, Arabic search, derived works

Fullscreen is the `#player` element alone, never the native app
window: window fullscreen in watch mode fullscreened the whole app
with the episode still in its slot (his report). Toggle, double-
click, fullscreen-on-play and fullscreen opening mode all enter
element fullscreen through the serialized sequencer (waiting for
`.show`, since mode preparation runs before the player paints);
Escape exits natively and `fullscreenchange` re-syncs the watch
slot. `.pl:fullscreen` overrides the inline slot rect/clip.

Arabic search: token matching with dialect folding (التالته =
الثالثة, hamza/ة/ى, ال-stripping, one-edit tolerance) for local
Arabic titles and suggestions, plus word-by-word translation
variants for the remote catalogue («الحرب العالميه التالته» ->
"world war iii") — raw Arabic is no longer sent to a catalogue
that does not index it, zero-word-match results are dropped, exact
titles and Arabic/Egyptian works rank first. «الحرب العالمية
الثالثة» (tt3957098, verified Egypt 2014 on Cinemeta) joined the
Egyptian catalogue.

Derived works: AniList small cover first (extraLarge was leaving
whole grids as placeholders on his line), `TV_SHORT` reads "TV
Short", cards show Anime kind before format, placeholder genre
says Anime for Japanese works, the Related section has its own
details tab, and sticky details tabs sit below the floating search
pill with opaque background instead of overlapping the heading.

## v1.5.5 — season selector: one row, number only

His Re:Zero watch screenshot: "Specials · 89 / Season 1 · 25 …"
chips wrapped into a messy two-row block beside the player. Both
season selectors (Details episodes section and watch-page episode
rail) now share `seasonSelectorHtml`: a single non-wrapping row of
compact number-only chips (Specials = 0), full "Season N · M
episodes" kept in `title`/`aria-label` with `aria-pressed` synced
on click. Extra seasons scroll sideways inside the row (scrollbar
hidden); `revealSeasonSelector` keeps the selected number visible
by adjusting only the row's horizontal scroll, never the page.

## v1.5.6 — sources panel: short-name hunt, honest matched state

His Re:Zero S1E2 screenshot: "Tried 195 of 205 sources, 0 found
streams", row after row of "No match for this title". Two causes,
both in the hunt, not the sites: plugins searched only the full
catalogue title plus season/episode numbers ("Re Zero Starting
Life in Another World 1 2" — a query sites do not index), and the
match gate rejected the short-name results sites do return
("Re:Zero" covers 2/7 title tokens, score 2.9 < 4). Now
`huntTitleQueries` leads with the core short name ("re zero",
never a one-word generic core), `titleMatchScore` boosts a
contiguous core-name phrase above the gate while season/episode
penalties still sink the wrong season/episode, and results are
scored by URL slug too (Arabic cards carry /re-zero-episode-2/).
The panel also gained an honest "Matched — no playable stream
yet" state, ranked near the top, instead of calling a matched
work with unextractable servers "No match". Whether Re:Zero now
plays is his machine's proof; no instant-play claim is made.

## v1.5.7 — neon mockup: top pill navigation, no sidebar

His second design screenshot replaces the v1.5.1 inset sidebar
shell: brand + back at the top-start, one floating icon pill
centred at the top with the active section expanded red and
labelled, search + shortcuts + profile avatar at the top-end,
and the hero edge-to-edge under it (solid-red FEATURED badge,
larger thumbnail strip, 01 — 0n counter, wider Continue
Watching cards). Every section survives in the pill (Home …
Downloads, Extensions, Settings; Animation and Taste DNA
included) with tooltips and aria labels; on narrow windows the
pill moves to the bottom centre instead of crowding search. The
old "collapse sidebar" setting is now "Compact navigation"
(icon-only pill, Ctrl+B still toggles it), so no dead control
remains. Profile sits top-end, matching both the mockup and his
earlier top-bar correction. No blur/glass; transform/opacity
only. His screenshot of the running app is the proof.

## v1.5.8 reliability repair
- planServerTiers now orders provider execution (reliable/promising first, degraded last, nobody dropped); Anim3rb anime boost bounded so memory can demote it.
- Home core rails no longer cut to 3 when user has signals; titles deduped across rails.
- Extraction success updates provider status to found (no stale no-links); embed servers accept any IMDb-carrying id; HLS startLevel auto.

## v1.5.9 runtime-log repair
- Update check: own client (12s/6s, was shared 5s catalog client),
  bounded retries, version file falls back raw -> GitHub contents API
  -> jsDelivr; each attempt logs host/status/ms/category/retries.
  Failure remains non-blocking with cached result kept.
- Failover diagnostics: every abandoned/selected source logs one
  `source-attempt` line (attempt, provider, host only, type, stage,
  result, categorized reason, ms, position); signed URLs never logged.
  Stall, video-error and HLS-fatal paths pass their real reason.
- Trailer extraction failures in the old log predate v1.5.3: trailers
  play in YouTube's player per his explicit correction, not extracted.


## v1.6.0 update-pipeline audit
- Root cause of 12:03/12:04 "untrusted host": the branch-latest
  nightly.link artifact URL 302-redirects to GitHub Actions
  artifact storage (productionresultssa<N>.blob.core.windows.net,
  verified live), which the old final-host allowlist lacked.
- Check now pins the exact successful run whose title version
  matches main, reads that artifact's GitHub-published SHA-256,
  and withholds the download while CI is still preparing it.
- Download validates the initial URL (this repo only, run-pinned
  or release asset) and EVERY redirect hop manually (HTTPS only,
  no credentials/odd ports, loop + hop bounds, kind-scoped hosts:
  Actions blob pattern for artifacts, release-assets/objects for
  releases). Signed queries are never logged.
- Downloaded bytes must match the published SHA-256 before
  extraction; zip entries are refused if absolute/traversing;
  installer name must carry the expected version; MZ +
  Authenticode policy unchanged (unsigned accepted until a
  certificate exists, signed-but-invalid always rejected).
- One bounded retry on transient network failure only, never on
  security/integrity rejection. UI distinguishes security /
  integrity / connection failures.
- GPU opt-in is a verified trial: gpu.attempt at launch,
  gpu.verified after renderer heartbeats; an unverified trial
  falls back to software rendering and clears the preference
  (Settings syncs + toasts) instead of crash-looping.
- Trailer/server-switch log lines predate v1.5.3/v1.5.9 repairs
  (YouTube trailer per his correction; source-attempt reasons);
  guarded by tests, not reverted.
- v1.6.1: startup overlay false alarm fixed. The boot paint probe
  still looked for "#side .brand" after v1.5.7 removed the sidebar,
  so every launch covered a healthy app with the boot-error overlay
  and Reload raised it again (his log: three page loads, then
  close). Probe now checks #side .nav + #top .brand, the overlay
  hides when boot completes, and it has a Continue-anyway dismiss.
- v1.6.2: Egyptian search. «عسل اسود» returned 31 Black-* titles:
  عسل was missing from the translation dictionary, so the query
  degraded to "black", and partial title matches were accepted.
  عسل أسود (tt2210441, Cinemeta country=Egypt verified, indexed as
  "Bittersweet") plus الإرهاب والكباب/اللمبي/سهر الليالي joined the
  Egyptian list; a one-word partial translation of a multi-word
  Arabic title no longer searches, and translated queries require
  every word in the result title.
- v1.6.3: playback was dead on cold hunts ("0.0s · 0 sources
  checked" forever, his Black Adam screenshot): v1.5.8 tier
  ordering reassigned `const providers`, so collectCandidatesInner
  threw before any provider ran and autoPlay's unguarded await left
  the shell frozen. providers is `let`, tier ordering is try/caught
  (fit order survives), and a throwing hunt now logs + opens the
  Sources sheet instead of freezing. Season chips say "Season N"
  (his follow-up) with flanking scroll arrows + wheel scrolling,
  so season 9+ is reachable past the hidden scrollbar.
- v1.6.4: micro-UX polish. Modals trap Tab, label themselves from
  their heading, focus on open and return focus to the opener on
  close; toasts dismiss on click and pause while hovered; poster
  cards carry the full title as tooltip + accessible name (caption
  truncates); rail Previous/Next arrows disable honestly at the
  scroll ends (RTL magnitude-aware, synced on scroll + render);
  tooltips answer keyboard focus, disabled controls get
  not-allowed + dim everywhere, text inputs/selects/range get the
  red focus ring search already had, nav/icon/chip/tab controls
  get pressed feedback.
- v1.6.5: unified playback engine pass. What already existed
  (staged fast-lane discovery, candidate cache layers, adaptive
  server memory, bounded failover, TTFF stages) is kept; the
  genuine gaps are closed: PlaybackSession is now an explicit
  state machine (discovering/preparing/starting/playing/
  recovering/completed/failed) created at Play time, confirmed
  only by a real `playing` event; aggregate playback metrics
  persist locally (success/no-source/cache-hit/extraction rates,
  failover recovery, median TTFF from real sessions); extraction
  is a bounded deduped pool (same embed page from several
  providers extracts once, queued work drops when the hunt is
  abandoned, pending decrements exactly once); candidate intake
  dedupes by stream identity before ranking; normalizeSource
  carries provider/content/protocol/track-language/expiry fields
  and candidate metadata keeps them without signed URLs; global
  error/rejection handlers log full stack traces with URL query
  strings stripped (the const-assignment crash was message-only).
  No SQLite: server memory + metrics stay in the existing
  versioned localStorage model. No instant-playback claim —
  proof is his machine's ttff lines + playback-metrics log.


## Multi-theme design system (v1.6.6)

Ten complete themes (Obsidian default, Midnight, Dracula, Nord,
Catppuccin Mocha, Paper & Ink light, AMOLED, Cyberpunk, Rosé,
Forest) live as token sets in `orchestrator.js` (`THEMES`,
`validateTheme`, `resolveTheme`, `contrastRatio`) so they are unit
tested. A theme changes background hierarchy, surfaces, text,
accent, radius, heading font and glow together — never just an
accent. `main.js` `applyAppearance()` paints the resolved tokens
as CSS variables and sets `data-theme`/`data-theme-kind`; light
themes get ink-alpha hover overrides in `styles.css`. Settings →
Appearance has a gallery with real token previews, Apply, and live
Preview (preview state is memory-only, so cancel/restart restores
the saved theme). Overrides layer on top: gem accent (only after
an explicit gem pick, `accentCustom`), corner roundness, heading
font, text size, animation speed, background intensity, surface
contrast; Reset customizations clears them without changing the
theme. Custom themes import/export as JSON, validated data-only
(allowlisted token keys, plain colours, bounded radius, allowlisted
fonts — no CSS/JS injection); invalid files change nothing and
missing tokens fall back to Obsidian. Theme choice persists in
localStorage settings; settings import re-validates theme fields.
No blur/glass is added, so low-end hardware cost is a variable swap.

## Season badge, honest match, derived identity (v1.6.7)

The red "Season N" badge is removed from cards (season info stays
in the caption). Match % is honest: `honestMatch` in
`orchestrator.js` shows the affinity score itself and nothing
below 45% (the old mapping displayed 60% for a 0.18 score); no
match is claimed without genre metadata, for titles already in
his signals, or on derived part cards (they share the parent id,
so the parent's match repeated on every part). Derived parts:
`isDerivedSeason` now requires the full identity package — own
poster AND own trailer (≠ parent's) plus own name or banner —
because TVMaze names ordinary seasons, so name+poster split
normal seasons into fake derived works. Season trailers are
learned into the season index (bounded budget, cache merged on
read) as that proof. A derived entry/page never borrows the
parent's trailer, overview or banner. Related works dedupe by
title+year as well as id, so the same sequel under AniList and
IMDb ids appears once.

## Derived season page navigation + design audit (v1.6.8)

His rule: every derived part is fully separate — own banner,
poster, description and trailer — and picking it in the season
row (his example: Steel Ball Run) opens that part's own page.
`seasonSelectorPlan` (orchestrator) marks a chip derived only
with the v1.6.7 identity proof, never for the first season and
never on the watch page; derived chips carry the part's name and
use the `season-page` action, ordinary seasons still switch the
episode list in place. The season page now actually paints the
part's own banner (`seasonPageArt`: own backdrop, else a still
from its own episodes, else no banner — never the parent's
backdrop/overview, and never a stretched poster). Design audit
(code-level; no browser in this environment, so no screenshot
claim): confirmed defects fixed in one CSS block — the Details
banner melt hardcoded near-black (Paper & Ink melted into black)
and active chip/nav hardcoded crimson rgba (stayed red under
other accents); both now derive from theme tokens via
`color-mix`. Player-on-video whites remain white by design.
Preserved: neon shell, theme gallery/preview, RTL, light cost.

## Profile menu + pill overlap (v1.6.9)

His screenshot showed controls stacked over the brand: the
floating nav pill had grown to 12 icons and crowded the logo.
The pill now carries only browsing sections (Home, Discover,
Movies, TV, Anime, Animation, Library). History, Taste DNA,
Downloads, Extensions and Settings moved into a menu opened
from the profile avatar, with Profile itself first, the account
name/email (or Local profile) as header, active-section
highlight, and the active-downloads count on both the avatar
and the Downloads item (`syncDlBadge`, refreshed through the
existing `renderSide` call sites so the search box is never
repainted). The menu closes on item click, outside click,
Escape (focus returns to the avatar) and programmatic
navigation; open state survives `renderTop` repaints. Brand is
`flex:none` above the pill and the wordmark hides below 1240px
so nothing can stack over the logo again.


## Gladiator hunt + cast identity (v1.7.0)

His screenshots: Gladiator at 30.0s / 48 sources checked with no
stream, an anime cast of three initials, and Bittersweet's
"Edward" wearing a medieval king's painting with the modal stuck
on "Loading characters…". Root causes, all verified live:
Cinemeta credits the Egyptian actor Edward as a mononym, and the
exact-title Wikipedia lookup returned Edward I; the char modal
asked Jikan (anime characters) about a live-action actor; 2embed
lists its servers as onclick go('…/embed/…') buttons of which
only the pre-rendered iframe was extracted; and the JS 5s
extraction timeout abandoned Rust chains finishing at 6-8s.
Fixes: mononym cast credits never resolve against Wikipedia
(initials are honest), photo pages must describe an actor, cast
photos fetch in parallel, MAL bios are anime-only (full-name
live-action actors get a Wikipedia extract, everyone else an
immediate honest no-bio), characters cache v5, anime cast falls
back to TVMaze/Wikidata, richer actor-only lists render,
onclick embed buttons are mined, extraction timeout 9s.


## Derived parts, one back, buzz race (v1.7.1)

His screenshots: only Stone Ocean separated (Golden Wind etc.
did not), two back buttons, servers still 0 found. Root causes:
v1.6.7's own-trailer proof gate — trailer search only proved
Stone Ocean; named part + own poster is identity again, trailer
learned/shown but not the gate, generic labels still excluded,
no parent borrowing. In-page Back duplicates removed (details,
works, watch head); the top-bar chevron is the one back, season
page keeps its distinct Back-to-series. Servers: 2embed's server
buttons lead to vidsrc.buzz-style player pages whose streams
come from api.php?a=race&refs=… with SSR server refs in var Q —
the generic miner saw none of it. Content-keyed buzz race
extractor added (base-href aware), PV wording counts in season
trailer scoring. Sandbox race call got 403 (datacenter IP);
his machine is the proof.

## v1.7.2 duplicate gem, floating tabs, unsupported format
Accent picker no longer shows crimson and red as two identical
gems (red legacy-maps to crimson). Details tab bar is static,
not sticky-floating over posters. Proxy sniffs media magic
bytes and overrides generic upstream Content-Type
(octet-stream/text/html) so playable MP4/WebM is not refused
as unsupported-format; undecodable containers (mkv/avi/flv…)
rank below HLS/MP4 via ORCH.formatPenalty.

## v1.7.3 episode pages, HiAnime API, Zoko extraction

His Steins;Gate sheet: 187 of 197 sources tried, 0 streams;
AnimeGG/HiAnime/Reanime/MovieNestBD "matched — no playable
stream". Root cause: season/episode never reached provider_links,
and anime search lands on a series index page (AnimeGG
/series/steins-gate) or a player-less watch page (HiAnime), so
the hunt stopped before any episode page. Verified live
2026-12-16: AnimeGG episode anchors -> /embed/<id> -> direct
MP4; HiAnime /api/theme/episode/list/{animeId} +
episode/servers?episodeId= -> base64 data-hash embeds
(ZokoAnime/MegaPlay sub+dub); ZokoAnime window.__P is base64 of
JSON XOR the site's public "otaku-embed-v1" key, src/backup_src
are direct HLS masters (decoded for ep5). Now: season/episode
ride every provider_links(_ext) call; generic_links follows the
explicitly-numbered episode anchor from a player-less index
page (wrong explicit episode/season rejected, bare ids never
count as episodes), queries the HiAnime episode API, and
resolve_embed decodes Zoko configs content-keyed. Reanime's own
watch page SSR says "No streaming servers available" for this
episode — left honest. MegaPlay getSources is encrypted (enc),
not decoded; Zoko carries the same episode.

## v1.7.4 Netflix-style home/library, terminal playback error

His ask: home and library did not feel comfortable; reverse
Netflix's UI for poster arrangement and suggestions. Applied as
layout principles in Mivo's identity (no copied assets/layout
verbatim): billboard hero overlaps the first row; home/library
rows are full-bleed with a peek of the next card; paging arrows
are full-height edge controls revealed on row hover (header keeps
only the explore link, also hover-revealed); home catalog rows are
landscape backdrop cards, Continue Watching first, then personal
picks/because, My List, a numbered Top-rated row (real rating
order, hero titles excluded so they never repeat), then catalog
rows. Cards expand on hover (delayed, transform only) revealing
match %, rating, year, kind and genres. Library overview leads
with a counts summary, landscape Continue Watching, My List as a
poster grid (12 + see-all into its tab), then favorites; tabs
carry real counts; an empty library shows top-rated suggestions
instead of a dead end. Full-bleed is scoped to .vin-home /
.vin-library so Details rows keep their inset. No blur/glass;
theme tokens throughout, RTL via logical properties.

Playback: his Filmo log (attempt 2 unsupported-format) plus the
Arabic settings-error screenshot shared one root cause — when the
LAST candidate failed, failNext returned false, so the one fresh
hunt in playCandidate never ran and the player fell through to
the old custom-stream settings error. Now stepping past the end
runs the fresh hunt; the terminal overlay (only after that) says
every server failed and offers Retry (fresh session + hunt),
Sources, Back. The Settings pointer remains only for the
settings test stream. formatPenalty also demotes HEVC/x265/
10-bit-hinted file names (an .mp4 carrying HEVC dies
unsupported-format in WebView2; container sniffing cannot save
it) below plain servers, still tried as last resort.

## v1.7.5 CloudStream compatibility foundation (audit + phase 2)

Audit of the actual engine (lib.rs / main.js / orchestrator.js)
against CloudStream's model (MainAPI search/load/loadLinks,
ExtractorApi loadExtractor, APIRepository plugin lists):

| Capability | CloudStream | Mivo desktop |
|---|---|---|
| Plugin code execution | Android DEX in-app | **Never** — see JVM decision |
| Provider search | MainAPI.search | Native adapters (27 curated specs) + generic PC engine on recovered site domains |
| Media/episode load | MainAPI.load | Catalog identity (Cinemeta/AniList) + episode-anchor following on index pages |
| Link loading | MainAPI.loadLinks | generic_links: iframes, gate targets, AJAX server lists, HiAnime episode API, episode pages |
| Extractor dispatch | ExtractorApi registry, mirror/fuzzy host match | EXTRACTORS registry (14 families), exact/subdomain + mirror-label + family-prefix match, content-keyed flows (Dood pass_md5, Streamtape get_video, Zoko __P, buzz race) |
| Direct stream model | ExtractorLink (url, referer, headers, quality) | ProviderStream (url, referer, quality); extra per-stream headers not carried — proxy replays Referer only (known limit) |
| Sessions/cookies | NiceHttp cookie jar per app | Shared pooled clients, no cookie jar; Anim3rb Livewire keeps its own CSRF session. Per-provider cookie isolation not implemented |
| Reliability memory | — | Server memory v2 (context-scoped, decayed) + playback metrics |

**JVM decision: not built, on evidence.** A .cs3 is Android DEX
bytecode, not JVM bytecode — a desktop JVM cannot load it at all
without a DEX translator, and the translated code calls android.*
APIs, CloudStream app classes (MainAPI, NiceHttp/OkHttp wrappers,
Jsoup helpers, resources) that do not exist on desktop. Providing
them means reimplementing a large slice of Android + CloudStream
inside a second runtime, then running untrusted third-party code
in it — on a Core 2 Duo with 8 GB RAM. That is not a realistic
compatibility path; the honest partial layer is native adapters
for high-value providers plus the generic engine for any plugin
whose real site domain is recoverable.

**Classification (new, ORCH.classifyExtension):** every repository
plugin is classed native-verified / native-adapter / pc-engine
(real recovered domain) / guessed-domain (slug.com guess, not
evidence) / unsupported (no adapter, no site — only plugin
execution could serve it) / marked-down / meta. The Extensions
header now shows reachable-vs-guessed-vs-unsupported counts and
repository refresh logs an `extension-compat` audit line; badges
come from the same classifier. Extension count is no longer
presented as a working-provider count.

**Adapter kinds (new):** ProviderSpec.kind is Generic / Livewire
(Anim3rb session POST) / Api (HiAnime episode-server API);
dispatch is by kind, not internal-name string matching.

**Security:** every pooled reqwest client (catalog, provider,
Anim3rb, stream proxy, downloads) now uses safe_redirect_policy:
max 10 hops, every hop must be a public http(s) host — redirects
to loopback/LAN/link-local or credential authorities are refused
(SSRF via untrusted embed pages), and fetch_page_ref refuses
non-public initial URLs. The updater keeps its stricter
allowlist + Policy::none. Public https->http downgrades still
follow (legitimate for several Arabic sources).

**Extractor coverage:** a target URL that already is a media file
(.m3u8/.mp4/.webm/.mkv/.mov/.ts by path) now short-circuits as a
direct stream instead of being fetched as HTML text and dropped.

Remaining, honestly: per-stream headers beyond Referer, cookie
sessions for login-walled providers, MegaPlay-style encrypted
getSources, Turnstile-gated servers (dropped by design under the
own-player rule), and any plugin with no recoverable site.

## v1.7.6 Windows build repair (CRLF test gate)

Runs for v1.7.3, v1.7.4 and v1.7.5 all failed in ~6s inside the
Build step: the prebuild gate (`npm test && cargo test`) died in
the JS tests before cargo ever ran, so the v1.7.3/v1.7.5 Rust
changes were never compiled by CI. Root cause: the Windows
checkout converts text files to CRLF, and two assertions matched
multiline source text with a literal `\n`
(`tests/v173.test.js` season/episode signature,
`tests/v174.test.js` fresh-hunt block) — green on Linux, red on
Windows. Reproduced locally by converting the tree to CRLF:
exactly those two tests fail. Fix: both tests normalize line
endings on read, and `mivo-desktop/.gitattributes` pins
`text=auto eol=lf` so checkouts stop converting. No app code
changed; v1.7.6 is v1.7.5 content with a working build gate.

## v1.7.7 UI/UX Pro Max pass

Applied the ui-ux-pro-max skill checklist to the shipped UI with
measured numbers instead of taste. Contrast audit of all 10
themes (WCAG ratios computed from the tokens): text/bg already
passed everywhere, but muted-on-elev failed in Dracula (4.27),
Nord (4.07) and Catppuccin (4.10), and white text on the
identity red accent is 3.71:1. Fixes: those three muted tokens
lightened to >=4.69:1 on elev; `resolveTheme` now derives an
`accentFill` token guaranteed >=4.5:1 against `onAccent`
(preferring the accent itself when it already passes, else
accent2, else shading — so light gem-accent overrides also
pass), exposed as `--red-fill` and used by every text-bearing
filled surface (primary buttons, badges, count pills, toggle,
skip-intro hover, player accent button). The accent itself is
unchanged as the signal colour. This also fixed the active nav
pill and hero FEATURED tag, which were a hardcoded red gradient
with white text under every theme; they now follow the theme.
Focus: `#view` scroll-padding clears the floating pill
(focus-not-obscured), focus ring gains a soft halo, `.cm`
no longer removes its outline. Hit targets: hero dots 9px ->
24px hit area with identical visuals (background-clip),
season arrows 28 -> 36px, chips/segments/small buttons +2px,
player buttons 34 -> 38px, icon buttons 38 -> 40px.
Placeholder text moved from hardcoded #6f6f76 (~3.5:1) to the
theme muted token. Typography: balanced headings, pretty
paragraphs, tabular figures for meta/counts/time. OS
`prefers-contrast: more` and `forced-colors` are respected.
Transform/opacity only; no blur/glass added. Tests:
`tests/v177.test.js` asserts the ratios for every theme.

## v1.7.8 normal posters

User rejected the v1.7.4 wide landscape backdrop cards
(«عايز البوسترات العاديه مش الشكل دا»): every rail — Home
(continue, personal, My List, ranked Top 10, catalog, Egyptian,
lazy genre rows), Library and Profile — is a normal 2:3 portrait
poster again, artwork from the poster not the backdrop. The
`landscape` card option and all `.lc` CSS were removed so it
cannot creep back; caps rose 8 -> 10 on catalog/personal/lazy/
Egyptian/favorites/suggestion rows since portrait cards are
narrower. Continue Watching keeps its progress bar and resume
caption on the poster. Hero, episode stills and trailers stay
16:9. Tests: `tests/v178.test.js`.

## v1.7.9 CloudStream-style progressive hunt (slow-start fix)

His BoJack Horseman S2E3 screenshot: "Finding the best
quality… 29.9s · 74 sources checked", no stream. Root cause was
contention, not a missing source class: every curated provider
burned every plain + dub query, each search racing up to three
templates in Rust; eight extension workers (guessed slug.com
domains included) competed with the fast lane; and the whole
tail released at once when a stream landed, flooding the first
segment. CloudStream avoids this by construction — one provider's
loadLinks streams ExtractorLinks progressively and playback
starts on the first — so the hunt now budgets like that while
keeping every source attempted:

- `huntQueryPlan`: foreground wave = first 2 plain queries
  (dub-chosen: 3 dub + 1 plain); the rest are background,
  running only when the foreground found nothing or a top
  provider still hunts a real dub. Nothing dropped.
- `huntLaneTargetMs`: tail slots stagger 300ms apart, including
  behind playback after firstStreamAt (no first-segment flood).
- Extension workers 8 -> 4; guessed-domain plugins defer until
  a stream exists or 7s pass; max 2 queries per plugin (1 if
  guessed).
- All four IMDb-keyed embed servers race at t=0 (no search
  needed); foreground cap 30s -> 20s, tail keeps enriching
  behind the Sources sheet. `hunt-plan` log line records the
  wave sizes.
- Rust: `connect_timeout` was `from_secs(2500)` (2500 seconds;
  only the 6s total timeout saved it) — now 2500ms. Search
  templates stagger 0/+400/+900ms instead of tripling every
  search's requests. Fetch retry only for dropped connections,
  never timeouts (dead hosts held pool connections behind the
  hunt after JS had already abandoned the invoke).

Integration honesty unchanged from v1.7.5: .cs3 plugin code
(Android DEX) never executes on desktop; integration means
native adapters + generic PC engine + extractor registry
following CloudStream's provider -> extractor -> direct-link
model, with honest per-extension compatibility classes.
Tests: `tests/v179.test.js` (188/188) + Rust retry-policy test.


## v1.8.0 Google Drive library sync

Sign-in was profile-only; his playlists/history/progress lived in
localStorage on one PC. Now OAuth also requests
`drive.appdata` (app-only hidden folder — Mivo cannot see the rest
of his Drive) and Rust `google_drive_load/save` keep ONE
`mivo-library.json` there: My List, favorites, watched, not
interested, favorite characters/episodes, history, bookmarks,
progress, watchlog, episode-watched, anime library and work
statuses. Sync runs at sign-in and trailing boot (pull -> union /
newest-wins merge via importLibraryData -> push), a manual Sync
now button lives on Profile and Settings -> Privacy, and a
60-second hash check auto-pushes only when the library actually
changed. Tokens stay in Rust/Credential Manager. Honest limits:
merge never deletes, so removing an item on one PC does not remove
it everywhere; existing sessions need one re-consent sign-in for
the new scope, and the Google Cloud project needs the Drive API
enabled — both failures are named in the UI instead of silent.


## v1.8.1 Engineering overhaul (phase 1)

Baseline: v1.8.0, JS tests 192/192 before this change. Confirmed
defects fixed, each with regression tests (`tests/v181.test.js`):

- `withTimeout` was an inline `Promise.race` in main.js: it leaked
  its timer on every fast resolve and a late rejection of the
  losing promise became an unhandledrejection in crash.log. Now a
  lifecycle-aware `ORCH.withTimeout` (timer always cleared, late
  settlement always handled). It bounds waiting only; cancelling a
  Tauri invoke already in Rust still relies on Rust-side timeouts.
- Google sync merge was union-only, so deleting a playlist item
  resurrected it from Drive on the next sync. Deletion tombstones
  (`field:identity -> deletedAt`, 180-day TTL, 2000 cap) now diff
  against the last-sync id snapshot before the pull, filter local
  and incoming lists during merge, and travel in the payload.
  Delete-then-re-add clears the tombstone; switching Google
  accounts resets the snapshot so one account cannot tombstone
  another's library. First sync after upgrading sets the snapshot,
  so deletions made before it do not propagate retroactively.
- Repo-local engineering skill added at
  `.agents/skills/mivo-engineering/SKILL.md`.

Not done in this phase (honest list): full main.js modularization,
per-stream headers beyond Referer, cookie/session providers,
Playwright UI screenshots (no browser in the build environment;
the owner's PC remains UI proof), JVM runtime (rejected with
evidence in v1.7.5 — DEX cannot load on a desktop JVM).


## v1.8.2 In-app update

His words: "خلي التحديث يبقي من جوا الاب". The updater already
existed (launch check, verified artifact download, install), but
it was easy to miss and not fully in-app: one silent check at
launch, no recheck while CI was still building the verified
artifact (so a just-pushed version never appeared), no visible
badge after dismissing the prompt, a second Install confirm, and
the NSIS wizard opening outside the app. Now a pending update
shows a dot on the profile avatar plus an "Update to X" item at
the top of the profile menu, a still-building artifact rechecks
quietly every 3 minutes (bounded, 20 tries; a long-open app
rechecks every 6 hours, still gated by the auto-check setting),
and one Download & install click downloads with progress, then
Rust `install_update` runs the per-user NSIS installer silently
(`/S`, no wizard, no admin) via a detached helper that waits and
relaunches Mivo; if the helper cannot start it falls back to the
visible installer. Checksum/Authenticode verification, skip-this-
version and the trusted-host allowlist are unchanged. Honest
limit: the silent install + relaunch path can only be proven on
his PC with the next version after this one.

## v1.8.3 First-frame priority (Vinland Saga stuck on Loading)

Screenshot: stream found, player on "Loading..." at 0:00 with no
failover. Two confirmed causes. (1) The stall watchdog re-armed a
FRESH timeout on every `waiting`/`stalled` event, so before the
first `playing` event the startup deadline kept moving and a dead
first server never failed over. Now `ORCH.stallDeadlineMs` makes
the startup deadline absolute; only real playback earns a fresh
playback-phase deadline (a seek gets a short explicit extension).
(2) Background discovery competed with the first segment: tail
lanes, plugin workers and queued extraction now pause behind a
first-frame gate (`firstFrameGateActive`: only while a stream
already exists, 8s cap, cleared on `playing`/close/exhaustion),
next-candidate warming at +350ms was removed, and next-server
preload waits for a 12s buffer cushion instead of playing+2s.
HLS also fails a dead fragment fast (4.5s, one retry, was
7s x 3 ~= 21s of spinner) and starts from a more conservative
bandwidth estimate so the first segment is smaller. Honest limit:
whether Vinland Saga now starts in ~2s is proven only on his PC
(ttff / source-attempt lines in crash.log).

## v1.8.4 Playback failure taxonomy & failover repair

His logs: repeated `unsupported-format` (TopCinema/Aniworld/
Anikage direct), an HLS `stall-timeout`, repeated same-provider
attempts, repeated `drive-consent-needed`. Root cause of the
misleading category: the Rust proxy's extension fallback dressed
an HTML/JSON error page served for a `.mp4` URL up as `video/mp4`,
so WebView2 died with generic code 4. Now `classify_proxy_body`
(Rust) and `ORCH.classifyStreamResponse` (JS) classify what
actually came back -- status, Content-Type, magic bytes -- into
`html-response` / `invalid-response` / `unsupported-container` /
`unsupported-codec` / `unsupported-manifest` / `expired-url` /
`missing-session` / `http-error`; media magic beats a lying
Content-Type, a playlist URL with a non-playlist body is invalid,
and the proxy logs `stream-classification category=... host=...`
(host only, never the signed URL) plus an `X-Mivo-Failure` header.
Failover: every `PlaybackSession` has a session id and per-attempt
ids carried in `source-attempt` lines (with firstFrame/recovered);
a non-transient failure excludes that provider+host+container
combo for the rest of the session (different host/container or a
manual pick still tries; no permanent provider blacklist, position
preservation unchanged). Google sync: known-missing Drive consent
is stored per account and automatic sync stops retrying it; manual
Sync now / fresh sign-in retries, a different account is never
gated, local data is preserved. Honest limit: which servers now
actually play, and first-frame time, are proven only on his PC
(ttff / source-attempt / stream-classification lines).

## v1.8.5 Discovery, homepage, Anime Hub & details

Audit first: hero rotation, personalized rails, Anime discovery
rails/genres/library, seasonal browsing, cinematic details,
episodes, cast, related works and recommendations already existed;
this phase closes the real gaps instead of duplicating them. Hero
selection is now deterministic editorial ranking in the
orchestrator (`heroScore`/`selectHeroes`): artwork, overview,
rating, recognition/popularity, freshness and taste genres, with
genre/type diversity penalties and richer-record dedupe. Home gains
a current-season anime preview whose title is computed from the
local date (Arabic: أنميات خريف 2026) with View All into the Anime
Hub. The seasonal section is now a complete catalog: AniList
`pageInfo` pagination at 50/page with total count and Load More
until `hasNextPage` ends, deduped page merges, previous/current/
upcoming season navigation, search within season, status buckets
(all/airing/newly released/upcoming/finished), genre and format
filters, and popularity/rating/recent/next-episode/title sorts —
all client-side over loaded pages so filtering never refetches.
Next-airing entries render an airing schedule with real AniList
episode/time data only. Details overview collapses long text with
Read more/Show less and a readable measure. Normal portrait
posters everywhere are preserved (no landscape-card revival).
Honest limits: no screenshots exist from this environment (his PC
is the visual proof), AniList availability/rate limits gate the
season catalog, and filters apply to pages loaded so far until
Load More fetches the rest.

## v1.8.6 Product-wide design system

Audit first: Home, Discover/search, Anime Hub + season catalog,
Details, player, Library, Downloads, Settings/themes, profile,
dialogs/toasts and empty/loading states already existed with
working behavior, so this phase unifies them under one design
language instead of rewriting screens. A semantic token layer
(surface/card/popover, border, accent, success/warning/error/
info, 4pt spacing, type scale, radius, elevation, motion,
control heights) derives from the active theme, so all 10
themes stay coherent; controls, chips/selects/segments/tabs,
poster cards, modals/menus/toasts/suggestions, empty/skeleton
states and the player bottom bar share heights, radii and
states. Confirmed defect fixed: the app shell was hardcoded
#0a0a0c and the nav pill/search hardcoded near-black, so light
themes sat in a black frame. Small-window breakpoints shrink
chrome/cards; reduced-motion is respected. The forwarded spec
asked for a sidebar — Mostafa's own correction wins: floating
pill, profile top-end, normal 2:3 posters and the Sources
layout are unchanged, and no blur/glass was added (Core 2 Duo).
Honest limit: no screenshots exist from this environment; his
PC is the visual proof, especially Paper & Ink.

## v1.8.7 Quality picker always available

Root cause of "no quality choices": the Audio/Subtitles quality
section hid itself whenever discovery knew fewer than two candidate
qualities, and HLS renditions were only exposed in the More menu
when the manifest had multiple levels — so a single known candidate
quality (the common case) showed no picker at all. The orchestrator
now merges real choices (`qualityOptions`): candidate qualities,
actual HLS rendition heights (best bitrate per height) and the
decoded height, never inventing a quality nobody returned. The
player shows a quality button in the bottom bar, the same unified
menu from More, and an always-visible Quality section in the
Audio/Subtitles panel; with one real quality it shows Auto + that
quality with an honest searching/only note, and late background
candidates refresh the list. Choosing an in-stream rendition sets
the HLS level directly (Auto resets to ABR, `currentLevel = -1`);
choosing a quality only another server carries switches seamlessly
with position preserved. Honest limit: if only one quality truly
exists for a title, that is all the picker can offer — his PC is
the proof for each title.

## v1.8.8 Wrong-season playback rejected

His Grand Blue screenshot: S1E10 labelled, season 3's episode 10
playing. Plain title search returns the newest season's entry
first on anime sites, and the match model only nudged a wrong
explicit season by -3, leaving "Season 3 Episode 10" above the
>=4 gate and ahead of the plain S1 series page. Now a result
explicitly naming a different season (Season N / Nth Season /
SN / SNeE / Arabic ordinal, in title or URL slug — including
the parent slug segment, where the season often lives) is
rejected outright, unless the wanted title itself names that
season (derived part renumbering from S1) or the result is a
complete pack whose range contains the wanted season. The hunt
also asks for the season by name in its second foreground query,
and derived parts hunt under their title's named season
(`huntSeasonOf`). Rust mirrors it: `generic_links` refuses a
page whose own URL names the wrong season, and episode-anchor
following rejects when anchor URL, link text, or the index page
itself names a wrong season (bare /episode-10 anchors on a
season-3 index page), with explicit right-season anchors
outranking bare ones. The legacy Sources sheet now uses the same
match model instead of raw token overlap. Candidate cache bumped
to v4 so wrong-season streams persisted under the wanted
episode's key never replay. Honest limit: a page naming no
season anywhere can still be the wrong season's — his PC and the
Sources panel are the proof per title.

## v1.8.9 Unified source engine

Architecture map (verified in code): auto Play, retry, server
switch, next episode and candidate-sheet picks already ran
through PlaybackSession + playCandidate. The bypass was the
Sources sheet: direct, extracted-embed, add-on and custom-stream
picks called openPlayer directly — no session, no attempt
identity, no reliability recording, no classified failover.
playManualCandidate now normalizes the explicit choice and enters
the same pipeline (choice attempted first; if it dies, the one
fresh hunt is the recovery). Sources discovery is bounded
(mapBounded, 4 workers for native providers and 4 for add-ons),
generation-guarded so late answers cannot paint into a newer
sheet, and evaluates the top 3 distinct scored pages per provider
instead of only scored[0]. HLS validation is evidence-based:
empty body or bare #EXTM3U is unsupported-manifest in JS
(validateHlsPlaylist/classifyStreamResponse) and in the Rust
proxy, where body evidence now beats a lying specific MIME type.
sourceIdentity keeps meaningful query variants (id/quality/lang
selectors) distinct while volatile signature/session params still
collapse and never enter the identity. Candidate rows show
now-playing/recommended, container and audio truth. Honest
limits: invoke calls already inside Rust cannot be cancelled from
JS (bounded by Rust timeouts; generation guard discards results),
per-stream headers beyond Referer/Origin and provider cookie
sessions remain unimplemented, and playback success is proven
only on his PC via ttff/source-attempt lines.

## v1.8.10 Radical source rebuild (on v1.8.9 unified pipeline)

Root causes closed in this phase: per-stream request context was
dropped between provider/add-on and player (only Referer
survived), DASH was classified by extension alone, and the
Sources sheet showed no live engine state. Canonical contract:
ProviderStream.headers + normalizeSource headers/referer/
extractorId/validationState, one allowlist enforced in JS
(sanitizeStreamHeaders) and Rust (sanitize_stream_headers) --
Origin/User-Agent/Accept-Language/X-Requested-With only;
Cookie/Authorization/Host never enter the candidate, the proxy
URL (h= param), the cache or any log. Add-on
behaviorHints.proxyHeaders.request and extractor Origin now
reach the Rust proxy and are inherited by HLS segments/keys via
rewrite_playlist_h; explicit Origin wins over referer-derived.
Header context (origin host + header names, never values) is
part of sourceIdentity, so same-path/different-Origin sources
stay distinct while re-signed duplicates collapse. DASH:
validateDashManifest requires a real MPD with
AdaptationSet/Representation; valid or malformed, it is
unsupported-manifest for this player (no DASH engine), in JS
classifyStreamResponse (manifestValid evidence) and the Rust
proxy body classifier. Sources UI: live overview counts
(checking vs ready groups) with per-group state, and candidate
rows carry a candidateState dot (playing/recommended/
discovered/expired/failed) -- an untested source is never shown
as working. Honest limits: provider cookie sessions remain
unimplemented by design (credentials must not ride proxy URLs;
a Rust-side session store is the safe future path), DASH does
not play, and playback proof remains his PC via
ttff/source-attempt/stream-classification lines.

## v1.8.11 Poster scroll/pull fixes

From his screenshots: grid posters and genre chips scrolled under
the transparent floating top bar and collided with the logo, nav
pill and search. The bar now goes solid (theme bg, border, no
blur) once #view scrolls past 24px (body.view-scrolled, passive
listener) and returns to transparent over the hero at the top.
Derived part entries no longer inherit the parent's
poster_alt_url/logo_url through the spread, so a failed season
poster cannot silently pull the parent poster (duplicate cards).
Season catalog no longer shows AniList's capped pageInfo.total
as "50 of 5000 titles"; past the cap only the loaded count shows.
Also v1810 tests were missing from the npm test list and are now
included. Proof of the visual fix is his PC screenshot.

## v1.8.12 Episode art/metadata enrichment

His screenshot: an AniList work's episode list was red
placeholders titled "Episode N" — anilistItem synthesizes rows
from the episode count with no still/overview, and Cinemeta
sometimes repeats one series image for every episode (filtered
as a duplicate, leaving the placeholder). Details/season/watch
now run loadEpisodeArt behind the painted page when
ORCH.episodeArtNeeds says art or real titles are missing:
AniList streamingEpisodes (numbered title + thumbnail, parsed
by ORCH.streamingEpisodeRow; unnumbered rows are dropped, never
guessed), Jikan episodes (anime title/aired/score, single-season
lists only), and TVMaze episodes (still/summary/airdate/runtime;
IMDb lookup, or title search verified by score). Merge priority
TVMaze < Jikan < AniList via ORCH.mergeEpisodeMetadata: generic
names and missing/duplicate/series-art stills are filled, a real
title or distinct still already present is never replaced, and
exact season+episode keys mean a wrong-season row cannot land.
AniList single-season lists refuse TVMaze S1 when the show has
more seasons unless the title names its season (that season maps
onto S1) — the Grand Blue wrong-season guard. Rows cache 7 days
(mivo-episode-art-cache, 60 works); the episode list repaints in
place. Honest limit: a work with no streamingEpisodes, no MAL
episode titles and no TVMaze match keeps the designed placeholder
(now series title + S/E label instead of "E1 · Episode 1") —
nothing is invented. Proof is his PC screenshot.

## v1.8.13 Wrong-work playback rejected

His screenshot: "The Cold Sato-san is Only Sweet to Me" S1E1
played 10:53 of an unrelated show. Root cause in
ORCH.titleMatchScore: the right-episode bonus (+4) alone cleared
the hunt's >=4 gate, so any "… Episode 1" result for a long
catalogue title counted as a match. Identity gate now runs
before corroboration: stopwords carry no identity, zero
distinctive-token coverage rejects outright, under a third of a
long title's distinctive words rejects (unless a two-distinctive-
word core phrase is present, the Re:Zero short name), and one
generic word cannot stand for a two-word title. Second line of
defence in the player: ORCH.durationMismatch fails over with
reason wrong-work when a candidate stream is far shorter than
the catalogue runtime (10:53 vs 24 min); unknown/short-form
runtimes and direct user-opened URLs are never second-guessed.
Candidate cache bumped to v5 so wrong-work streams persisted
under the wanted key never replay. Honest limit: a wrong work
of similar duration whose page shares enough title words can
still slip through — proof is his PC and the source-attempt /
wrong-work log lines.

## v1.8.14 Dead sources rest

His Sources sheet was a wall of "Site did not respond" rows
(Cinemacity, Coflix/DailymotionProvider on guessed slug.com
domains, …) re-hunted on every Play. Domain health now persists
(mivo.domainHealth.v1, pure model in orchestrator.js): a domain
that does not answer rests — guessed domains 30 days (7 if it
answered but unusable), real domains 6h escalating to 7d,
answered-but-unusable 12h; success clears, offline records
nothing. planExtensionHunt skips resting domains and caps
unproven guessed domains at 24 per hunt, rotated
least-recently-tried first; a guessed domain that once answered
is proven and exempt. A dead host no longer burns a second
query. The sheet lists only live states as rows; failed /
resting / deferred / no-domain / no-match collapse into one
honest summary line. hunt-plan logs resting/deferred counts.
Honest limit: first hunt after this still tries each dead domain
once before it rests; proof is his PC sheet and hunt-plan line.

## v1.8.14 Dead sources rest instead of re-hunting

His Sources sheet was a wall of identical "Site did not respond"
rows, many on guessed slug.com domains that may not exist at all,
re-hunted on every Play. Domain health is now persisted
(mivo.domainHealth.v1, localStorage-only, debounced writes):
ORCH.recordDomainHealth rests a silent real domain with an
escalating cooldown, a guessed domain for 30 days (7 when it
answered but was useless), success clears the rest, and an
offline failure records nothing. ORCH.planExtensionHunt splits
each hunt into run/resting/deferred — resting domains are
skipped, unproven guessed domains are capped (24) and rotated
oldest-tried first, proven domains are exempt — and the sheet
summarises the dead/resting/skipped counts in one line instead
of dozens of identical rows. Honest limit: a resting domain is
only retried after its cooldown; proof is his PC Sources sheet.

## v1.8.15 Poster quality and title treatment

His screenshot (Chainsmoker Cat): anime posters low quality with
the title text cropped/missing and no title treatment. Root
causes: AniList coverImage.large (230px) painted while extraLarge
(460px) sat in poster_alt_url as a failure fallback only and
never upgraded a painted poster; AniList bannerImage is a
1900x400 strip stretched over the 72vh details hero; and the
230x326 cover was cover-cropped into the 2:3 details box, eating
poster text top/bottom. ORCH.artUpgradeUrl now names the sharper
twin (poster_alt_url, AniList extraLarge derived from the CDN
path for persisted items, MAL large variant, metahub medium) and
the priority details poster/backdrop sharpen in place after
first paint — cards keep the light cover so grids never queue
dozens of extraLarge downloads. The sharp twin is warmed on card
hover. ORCH.isStripBanner gives AniList strips a shorter details
hero (52vh) and lower hero ranking than a real backdrop. The
details poster shows the whole poster (object-fit: contain, no
cropped text; cards stay uniform cover), and works with no logo
artwork (most AniList anime) get a designed gradient title
treatment instead of flat text. Honest limits: extraLarge is
the same artwork sharper — a textless cover stays textless, no
logo is invented — and proof is his PC screenshot.

## v1.8.16 Per-provider session cookies

Extraction could succeed and playback still die 401/403 on the
playlist, segments or keys: the proxy header allowlist excluded
Cookie/Authorization by design and no cookie jar existed, so a
session minted while fetching the provider/embed page never
reached the stream requests. Rust now keeps a per-provider
session jar (process-local, never persisted): provider/embed
fetches and the stream proxy follow redirects manually so every
hop's Set-Cookie is captured, a 401/403 that just minted a cookie
retries exactly once with the jar attached, and replay obeys
Domain/Path/Secure/Max-Age/Expires scoping — one provider's jar
never answers for another. Add-on behaviorHints Cookie/
Authorization registers straight into the jar scoped to the
stream's exact host/scheme. JS candidates, the candidate cache,
the proxy URL and logs carry only an opaque random session id
(sid), never a cookie value; persisted candidates strip even
that. Downloads and the size probe replay the same jar in
memory; the downloads index never stores the session id, so a
restart re-hunts instead of resurrecting credentials from disk.
Honest limits: sessions die with the process, DASH stays
unsupported-manifest (no DASH engine), Turnstile/browser-only
gates still drop out under the own-player rule, and proof is
his PC playback plus source-attempt/stream-classification/ttff
log lines — not code alone.

## v1.8.17 Playback session race conditions

Dec 16 log: attempt 4 stall-timeout, "All servers failed", then
attempt 3 reported first-frame success five seconds later in the
same session. The `playing` confirm path checked only the session
token, `confirmPlaying` set confirmed=true even on a failed
session, exhaustion could be declared while an attempt could
still succeed, the dead player was never torn down on terminal
failure, and playerCleanup called a logger that never existed —
throwing before HLS destroy/video pause. Now every player event
carries session+attempt identity (`attemptIsLive` gate in main.js,
`isCurrentAttempt`/`invalidateAttempt`/`exhaust` on
PlaybackSession): a stale playing/error/stall/ended/HLS event is
rejected with a `stale=1 rejected=1` source-attempt line and
touches neither state, UI, nor reliability memory; exhaustion is
one atomic decision that refuses while an attempt is live or
playback is confirmed, and terminal failure tears the player
down. HLS failures carry their stage (manifest/level/segment)
instead of one generic stall. Cleanup logging is best-effort and
can never block teardown. Proof is his PC log: no success line
after an all-failed line in the same session.

## v1.8.18 Hardening phase

Explicit wrong episode is rejected outright in titleMatchScore
(like wrong season since v1.8.8; pack ranges including the wanted
episode stay allowed). SSRF guard now also refuses CGNAT,
benchmarking, documentation and reserved ranges, IPv4-mapped
IPv6, and numeric host forms (decimal/hex/short) resolvers accept
as IPs. Provider/embed pages are capped at 8 MiB and subtitle
download/decompression at 4/8 MiB. Update SHA-256 is mandatory
for every asset type, including direct release EXEs. Downloads
index writes are atomic (unique temp, fsync, .bak fallback on
load) and progress saves are throttled to 2s with forced saves on
state changes. NOT done, honestly: signed update manifest +
Authenticode publisher enforcement needs a signing identity
(money/big decision; in-app update stays per Mostafa's explicit
request), DNS-rebinding resolution pinning, per-account library
namespacing, and the main.js/lib.rs split remain open phases.

## v1.8.20 Unified repository manager

One canonical registry model (orchestrator): repository identity
is the normalized index URL (cloudstreamrepo:// unwrapped),
indexes are validated/normalized on intake (entries without an
internalName or with unsafe icon URLs rejected and counted,
in-index duplicates keep the highest version, 2000-entry cap),
and every repository carries enabled/status/addedAt/updatedAt/
failures/lastError/nextRetryAt. Refresh runs bounded (4 workers,
enabled repositories only); a failed, malformed or empty fetch
keeps the last known good index and records health + exponential
backoff instead of wiping it, and one failing repository never
blocks the others. Disabled repositories stay listed with a
health badge (ok/stale/error/empty/disabled) and last-updated
date in Extensions, but are excluded from hunts, the compat
audit and the discovery fingerprint. aggregateExtensions dedupes
by internalName across enabled repositories (highest version
wins) while keeping per-repository provenance. Extension code
(.cs3 DEX) is still never executed; classifyExtension remains
the compatibility authority. Limits: no conditional HTTP
(ETag) yet — fetch_repository returns parsed JSON, so refresh
re-downloads indexes; sessions/health are localStorage-only.

## v1.8.21 Windows build repair

The Windows build failed from v1.8.16 through v1.8.20 at the
prebuild cargo gate while all JS tests stayed green: v1.8.16
added `headers`/`session_id` to `DownloadSource`, but the
record-derived fallback construction in `run_with_fallback`
never got the new fields, and `sanitize_stream_headers` /
`apply_session_id_to_request` stayed private while
`downloads.rs` called them via `crate::`. Both are fixed (the
fallback source now inherits the record's headers/session, so
resume keeps its session context), and `tests/v1821.test.js`
guards struct constructions and helper visibility. No behavior
change beyond the download fallback keeping its session.

## v1.8.21 report fixes (user-experience audit, 2026-12-16)

- **Per-account library isolation.** Library keys belong to one
  namespace at a time (`anonymous`, `google:<sub>`, legacy
  `google-email:<email>`). The first Google account claims the
  pre-existing anonymous library once (with a one-time backup);
  every later sign-in/out/switch stashes the outgoing library and
  restores the incoming account's snapshot or an empty library.
  Activation refuses if the outgoing library cannot be stashed.
  Sign-in activates the namespace before sync; sign-out deletes
  the Credential Manager token before claiming signed out, and a
  session whose token could not be stored is an error, not a
  successful sign-in.
- **Drive sync compare-and-swap.** A found-but-unreadable remote
  payload aborts sync instead of being overwritten. Save carries
  the revision that was pulled (id/headRevisionId/version/
  modifiedTime/md5); a changed or newly appeared file returns
  `drive-conflict`, and the client re-pulls, merges and retries
  once.
- **Episode identity is a hard gate.** Title and URL slug are
  separate evidence: an explicit wrong season/episode in either
  rejects the result (previously max-score hid title/slug
  conflicts). Rust also rejects ready-player pages whose URL or
  `<title>` explicitly names the wrong season/episode. Unknown
  evidence remains allowed — many watch pages name neither, and
  requiring proof would break working sources.
- **Weak-network proxy.** No total-request timeout; 15s header
  and per-chunk idle bounds instead, so slow-but-progressing
  segments survive. Redirect hops cap at 10. When upstream
  ignores Range, local slicing discards at most 16 MiB before
  failing over as `range-unsupported` instead of downloading a
  far-seek prefix.
- **Downloads/offline.** Parallel cap stays 2. Index saves are
  single-writer (snapshot taken under the writer lock). Offline
  playback answers in bounded 8 MiB windows; playlists over
  4 MiB are refused.
- **Subtitles/catalogue.** ISO-8859-6 Arabic decodes as Arabic
  (it used to fall into Windows-1252). Catalogue/details caches
  are bounded LRU+TTL (80/15min, 160/30min) for long sessions
  on low-RAM machines.
- `Cargo.lock` is now committed for reproducible CI resolution.
- Still open, deliberately: signed update manifest/publisher
  enforcement (needs a code-signing certificate — a money/big
  decision; unsigned installers still accepted with mandatory
  artifact SHA-256), DASH player engine, DNS-rebinding-proof
  resolved-address pinning, OpenSubtitles/Google secrets in
  local settings storage, full main.js/lib.rs modular split,
  Windows WebView2 smoke test.

## v1.8.22 Windows build repair

The v1.8.21 report-fix commit declared the proxy redirect-hop
counter in `proxy_fetch_h` but incremented it inside
`fetch_page_once`, where `hops` does not exist and the error type
is `FetchPageError`, not `String`. The Windows prebuild cargo gate
therefore failed to compile (run 49879741943) while all 305 JS
tests passed. The increment and cap now live in `proxy_fetch_h`
(the intended unbounded manual-redirect loop); `fetch_page_once`
keeps its existing bounded `for _hop in 0..=10` loop.
`tests/v1822.test.js` guards the placement.

## v1.8.23 UI report pass

Source: forwarded UI audit of v1.8.21 (real frontend rendered
with a fake backend at 900/1100/1440/1920, English + Arabic; the
Windows app itself, playback, downloads and Google sign-in were
not exercised by that audit).

- **First run.** Fresh installs (no `mivo-settings` blob captured
  before first save) get a bilingual welcome: language choice
  (العربية / English, applied immediately), a one-line tour, then
  Sign in with Google or Continue as guest. Existing users never
  see it (`ORCH.shouldShowWelcome`); closing without choosing
  re-shows it next launch. Desktop default stays English until
  the user picks Arabic there.
- **Arabic meta.** Hero/details meta localizes genres
  (`genreLabel`) and runtime (`ORCH.runtimeLabelFor`: «24 دقيقة»,
  «2 س 5 د»); hero/details overviews carry `dir="auto"` so English
  text no longer breaks RTL punctuation/ellipsis.
- **Discoverability + small windows.** Nav labels expand on
  hover/focus (not only the active section) with `title`
  tooltips; search bar widens at ≤1100px and drops the Ctrl K
  chip at ≤1240px so the placeholder is not clipped; hero
  thumbnails hide at ≤1100px (they overlapped the counter at
  900px); the nav pill stays on top at the 900px minimum window
  width (bottom jump moved below 820px); Details compresses at
  ≤640px height so Play stays visible.
- **Progressive/offline honesty.** Boot skeleton includes rail
  skeletons; failed home rails are counted
  (`catalogHome` → `failedRails`) and shown as a notice with a
  real Retry (`refreshHome()`), never silently skipped; an
  offline banner with retry appears on `offline` events and
  refreshes Home when connectivity returns.
- **Library/Downloads/Settings clarity.** Library Overview empty
  state uses library copy (was watchlist copy) and tabs are a
  real tablist with a fade overflow affordance; the status
  selector carries a visible "Status/الحالة" label; Downloads
  folder row has Open folder / Copy path / Pause all / Resume
  all, queued items show queue position, and free disk space is
  shown when Rust can measure it. `download_open_dir` takes no
  frontend path — it opens only the app's downloads root.
  Theme custom-action buttons wrap inside their card; subtitle
  position shows its unit ("lines/سطر") and the settings preview
  includes a mixed Arabic/number line.
- **Accessibility.** Skip link, labelled landmarks, page-change
  announcements via `#sr-live`, and focus moves to `main` on
  navigation only (same-page repaints never steal focus).
- Deliberately not in this pass: local multi-profile/kids
  profiles (a real feature, not a fake toggle — Google account
  isolation from v1.8.21 is separate), full Arabic translation of
  deep Settings strings, and any visual proof — that still needs
  Mostafa's screenshot from the Windows build.

## v1.8.24 log pass (Dec 16 21:25 EET)

His log: TopCinema `stall-timeout` at position 0, Aniworld
`unsupported-format`, "All servers failed" after only two
attempts, and `drive-consent-needed` repeating on auto sync.

- Proxy first window 4 MB -> 1 MB (range from 0 / no range): the
  protocol responder collects a whole window before responding,
  so on a slow line no byte reached the player until 4 MB landed
  and the stall watchdog killed a flowing server. Later windows
  stay 4 MB.
- Stall watchdog: a growing buffered range before first frame is
  progress, not death -- bounded extension with a 25 s hard cap
  (`ORCH.stallProgressDeadline`).
- Fresh hunt after every candidate fails is now a DEEP hunt:
  resting domains and deferred guessed domains run (cap 64), and
  terminal failure waits on a still-running hunt tail (8 s)
  instead of declaring over it. `fresh-hunt candidates=N` and
  `deep=1` in hunt-plan make the next log explain itself.
- `source-attempt` lines carry real `ms=` (was always `-`).
- `unsupported-format` fires a background proxy-header probe
  (never delaying failover) logging `stream-probe category=...`
  so html-response / range-unsupported / real codec refusals are
  distinguishable and the session combo exclusion uses the real
  category.
- Drive consent gate matches any account alias (subject id,
  google-email:, bare email) and `mivo-google-sync` is no longer
  stashed per library namespace, which was losing the
  known-missing-consent flag on activation. Manual Sync now
  still retries; the fix for his session remains sign out/in
  once and allow Drive app data.

## v1.8.25 prepared playback (instant-playback spec)

Opening Details already started discovery (v1.3.1 readiness);
what was missing is that "Ready to play" was claimed for merely
discovered candidates. Now discovery and readiness are distinct:

- One preparation per exact title+episode identity
  (`ORCH.preparationIdentity`, canonical episode id), with a
  generation counter; leaving the page cancels it with the
  background hunts, and a stale probe result from a previous
  page/episode is rejected (`ORCH.preparationAccepts`).
- Validation is bounded: one probe at a time globally, at most
  3 candidates per preparation, 6 s each, reusing
  `probe_stream_size` (HLS playlist/variants or first byte
  range -- no media download). Only real media evidence marks a
  candidate `prepared` (`ORCH.probeVerdict`); empty evidence is
  inconclusive, never a failure verdict, because some servers
  refuse a range probe yet play through the proxy.
- Phases (`ORCH.preparationPhase`): preparing / ready (only
  with a validated candidate) / unverified (streams found, hunt
  done, none probe-confirmed) / unavailable, plus
  starting/recovery/playing for the session side. The readiness
  strip and the Details Play button dot paint the real phase;
  Play is never disabled and unverified pools play through the
  normal pipeline. Expired signed URLs no longer count toward
  readiness.
- A prepared candidate ranks first within its dub tier
  (+90, bounded; chosen dub still outranks), and the live /
  persisted Play paths now rank instead of trusting stored
  order. Probe-verified HLS quality replaces reported quality.
- Log lines: `prep-start ep=SxE gen=N`,
  `prep-ready ms=... discovered=N quality=Q`,
  `prep-inconclusive provider=... attempt=n/3`, so his next
  crash.log shows details-open -> prepared time directly.
- Limits: validation proves the playlist/range answers, not
  that segments decode on his machine; first frame remains the
  only proof, measured by the existing ttff lines. No second
  source engine or reliability database was created.


## v1.8.26 — 13-fixes prompt (items 1-12)

Reconnect Google re-runs the sign-in handler from both signed-in
rows (same account keeps its library namespace, fresh token picks
up drive.appdata without sign-out). Hunt 40ms grace applies only
at >=3 candidates; a re-hunt returning only known URLs is logged
`fresh-hunt candidates=N new=0` and is not replayed as a fresh
chain. `source-attempt` prints one clamped attempt number plus
`candidates=`/`idx=`. Plugins are gated on declared tvTypes
(empty = unknown, kept). Player controls fade only. Watch player
re-pins on double-rAF + fonts.ready. Poster-only details banner
is a soft hero (blur/scale/darken). Episode placeholder tile
shows `E<n>`. TVMaze search retries pre-colon title and maps a
single-season AniList entry to the season matching premiere year
or episode count (no match = no rows, never guessed). Home:
muted trailer preview on card hover (700ms, mouse/pen only, one
shared element, unloads on leave/scroll/click), trending-anime
row reusing the AniList discovery cache, side-story row from
history relations behind a 12h cache. Item 13 (studio rows) is
pending Mostafa's decision and intentionally not implemented.


## v1.8.27 — Dec 16 log pass (invalid probe, dead-candidate replay, sync spam)

His log: preparation probed Aniworld, got "inconclusive", Play
burned attempt 1 on it (`unsupported-format`, probe then proved
`206 application/json`), fresh hunt found MyCima (`200 text/html`),
and a new session retried the same Aniworld JSON candidate first.
Root cause: `probe_stream_size` returned empty evidence for
HTML/JSON answers, so `probeVerdict` could only say inconclusive,
and the post-failover classification never reached ranking/cache.
Now the Rust probe returns `category/status/mime`: HTML ->
`html-response`, JSON -> `invalid-response`, non-playlist HLS body
classified, 401/403 -> `missing-session`, 410 -> `expired-url`,
other HTTP errors -> `http-error`, and the bounded 2 KiB head is
body-classified so a lying `video/*` type cannot dress JSON as
media; real media magic/size/playlist evidence -> `ok`.
`probeVerdict` maps definitive non-media categories to `invalid`
(missing-session and empty evidence stay inconclusive);
preparation logs `prep-invalid provider=... category=...`, stamps
`failureCategory` on every cached copy (`markCandidateFailed`,
also used by the post-failover stream-probe), readiness counts
exclude failed candidates, and `rankCandidates` never ranks a
non-transient-failed candidate again (explicit Sources-sheet pick
still bypasses ranking). Manual Google sync pressed repeatedly
inside 5 minutes of a known `drive-consent-needed` failure is
answered locally with the Reconnect instruction
(`manual-cooldown`) — no Drive call, toast spam or log lines;
after the cooldown, or after Reconnect, sync retries normally.

## v1.8.28 — handoff-brief open items
- Probe mime gate: `playCandidate` probes an unvalidated candidate
  (1.5s bound) before the session claim; a definitive non-media
  verdict (JSON/HTML/…) rejects it with `probe-reject …
  attempt-spent=0`, inconclusive proceeds, prepared skips.
- Backdrop priority: known IMDb id -> metahub background
  small/medium ahead of AniList banner/poster (fallbacks kept);
  derived season entries never construct from the parent tt id.
- Empty hero: no backdrop/poster -> deliberate titled gradient;
  derived season page with an own poster but no backdrop paints
  a soft hero from that poster (never the parent's art).
- Sync consent gate: manual presses answered locally until
  Reconnect or an account change — no time expiry.
- Restored `aspect-ratio:16/9` in the 12 rules v1.8.26 had
  rewritten to `height:37.5%` (trailer-preview keeps 37.5%,
  which is 16:9 over a 2:3 poster).

## v1.8.29 — fixes-dec16 bundle integration
The parallel agent's bundle (base v1.8.26, 6 commits) overlapped
v1.8.27/v1.8.28, which already carry its probe gate, backdrop
priority, empty-hero, sync-gate and aspect-ratio items. The
remaining items land here, reimplemented against current main:
- Play/prep target (`ORCH.nextEpisodeTarget`): specials (S0) no
  longer win on sort order (target flipped S1E1 <-> S0E1); an
  exact resume point still wins, specials-only works still work,
  a finished series returns null instead of falling into specials.
- AniList items resolve an IMDb id once via Cinemeta catalog
  search gated by `malTitleScore` >= 70 (cached 7 days for
  misses, `mivo-imdb-art-v1`), so the hero reaches the metahub
  background; banner repaints in place only on that work's page.
- Metahub poster (small/medium) is the last real image candidate
  behind a failing AniList CDN; derived/season entries still
  never construct from a parent tt id.

## v1.8.31 — visual-broken report pass

Report measured on v1.8.26 (89 titles, 12 screens, ar/en). The
aspect-ratio strips (hero thumbnails 196x10, episode stills
196x0) and the empty hero were already fixed in v1.8.28 and are
guarded by tests. Remaining fixes: details banner upgrades to
metahub `background/large` (1920) instead of stretching the
1280 medium (medium stays fallback, small still paints first);
Bricolage Grotesque is actually loaded from Google Fonts (it was
named in CSS only); card titles clamp to two lines with reserved
height; Home hero Play matches Details (ivory, red glyph, 14px
radius); preparation dot is a ringed corner badge; Trailers &
Extras dead band removed; card meta drops the dangling separator
when the year is missing; Egyptian titles never request the
404 `poster/small`; empty search hides the "0 titles" counter;
Wrapped joins the profile menu so it has a nav state; settings
column is centred with restore aligned to the panel; spoiler
blur softened to 3px at fit-content width; rail trailing edge
fades and first card aligns with the section title; filter view
toggle stays with Reset and genre chips fade at the cut; Arabic
meta lines are bidi-isolated. Not done: Arabic-Indic numerals
(latin numerals are normal in Egyptian UI), per-screen empty
state redesign, Egyptian episode stills (no source data — the
E7 placeholder stays honest), radii/font-size token audit beyond
the measured offenders.

## v1.8.31 prep bottleneck

prep-ready 90421ms/discovered=1 had no stage log. Code causes: 1-2 candidates never stopped the race (12s slot hold, queueing next prep), validation only on 800ms poll stopping at 90s, warm persisted candidates never probed. Now: 2s grace stop (tail enriches), event-driven validation on candidate arrival, persisted pool probed, prep-hunt/prep-first-candidate/prep-probe/prep-timeout stage logs. Next slow log names the stage; no measured before/after until his machine.

## v1.8.32 anime hub integration

Parallel-agent anime-home patches (based on v1.8.30) integrated on top
of v1.8.31: classics discovery asks AniList by `startDate_lesser`
(the old `seasonYear_lesser` block was dead); the anime section lands
on its own home (hero, season + genre bar, rails) reusing the season
chart, airing rows, and discovery request (`topRated`/`movies` are
aliases in that same request — no new fetch). Browse page (search,
tabs, filters, genre wall, season grid) remains reachable via See
all / Discover / genre chips, with a way back. Portrait posters only;
no invented data; honest empty state with retry.

## v1.8.33 anime hub audit fixes

Self-audit of the new anime home before his test: the season bar and
hero kicker showed the current season/year while the rails showed the
selected one (year +/- appeared dead); the airing/new-episode rails
bypassed Not Interested (and fresh bypassed the content filter);
hub/browse state was not in the Back snapshot and top-nav Anime could
land back in browse; Home's season See-all scrolled to a box the hub
does not render. All fixed; the bar gains a This-season chip when a
non-current season is selected.

## v1.8.34 filter-bypass audit (all surfaces)

Follow-up to the v1.8.33 anime-hub fix, checking every other surface
for the same pattern (custom lists that skip the Not Interested
exclusion Grid/Carousel apply): anime-hub Continue Watching,
watch-page More Like This, Related Works, character-modal
appearances and the person/studio works count now hide Not
Interested at render. Search grid mode was the inverse bug — it hid
Not Interested titles even while searching (list mode and the count
included them), so un-hiding via search only worked in list mode.
Home/hero, Discover browse, Library, Details More Like This and
Continue Watching elsewhere already filtered via Grid/Carousel/card.

## v1.8.35 stall-4s / stale-playing log pass

His Dec 17 log: prep-ready 2008ms, then five attempts died
stall-timeout at ~4.0s (TopCinema/MyCima ping-pong), two emitted
`playing` 1-3s later as stale events, another title needed
7.79s to first frame. Causes: 4s startup floor keyed to an
unreliable downlink report; waiting/stalled re-arms resetting
the buffered-progress baseline; resume ranges (not byte 0)
collecting a whole 4 MB proxy window before any byte; failover
spending the next attempt on the same provider. Now: 7s startup
floor (+prepared/resume, capped), recent media progress
(readyState/progress events) earns a bounded extension with the
baseline preserved, proxy windows 512 KB first / 1 MB after with
the upstream range bounded to the window (HLS segments stay
whole), same-provider leftovers move behind other providers
after a stall, first-frame discovery gate 20s. Proof is his
next log: attempts should either reach first frame or fail with
no stale `playing` right behind them.

## v1.8.36 dub / subtitle / episode-art pass

His screenshot: an AniList anime playing with only "Original
audio", subtitles Off, red E4..E9 placeholders. Causes found in
code: subtitle discovery required a tt id AniList works never
carry, so no search ever ran for them; HiAnime dub embeds lost
their variant in extraction (direct CDN URL has no /dub marker),
the 8-server cap filled with sub servers first, and the 200ms
extraction race grace dropped a still-extracting dub. Episode-art
sources had no Cinemeta rows and TVMaze singlesearch 404'd long
titles. Now: one deduped score-gated IMDb resolution shared by
hero art, subtitle discovery and episode rows; `audioLang` tags
the resolved variant end-to-end (Rust extractor -> candidate ->
panel), sub/dub embeds are capped 4+4, a pending dub target earns
a 2.5s extraction grace; automatic subtitles follow the user's
chosen language exactly (off stays off, no silent substitution,
carried tracks only when still the chosen language) and HLS
subtitle renditions are listed/auto-picked; episode rows also
come from Cinemeta (season mapped by year/count, honest-empty on
no match) and TVMaze ranked search, with the art cache key
versioned so stale partial rows do not block the new sources.
Limits: a title with no resolvable IMDb id still gets no online
subtitle search; a dub only appears when a server that really
carries it is found and extracted — nothing is invented.

## v1.8.37 movie-instead-of-episode pass

His screenshot: Attack on Titan S4E11 (25 min) playing a
2:00:42 compilation movie. Cause: the wrong-work duration
guard (v1.8.13) only judged the short side, on the theory a
long stream could be a double episode or a pack. Now episodes
are judged long too: >2.5x the show runtime (or >2.1x an exact
per-episode runtime) with a large absolute excess is
wrong-work, while a ~2x double episode/extended finale still
passes and movies are never judged long. The same evidence is
applied at probe time (a measured HLS duration can invalidate
a candidate before preparation claims it or Play spends an
attempt), at loadedmetadata (fail over + stamp the candidate
wrong-work, now non-transient so ranking/cache never replay
it), and in title matching (movie/film/compilation/recap
results sink for an episode hunt; compilation/recap evidence
in title or slug rejects). Candidate cache bumped to v6 so a
compilation stream persisted under an episode key is purged.
Limit: a direct file whose probe reports no duration is only
caught at loadedmetadata, after the attempt starts; a
movie-length cut under the ratio bound still passes.

## v1.8.38 Attack on Titan ordering / wrong-episode pass

His v1.8.36 report: ordering all broken, S1E1 opening an
unknown episode. Cause: season identity parsing saw neither
"The Final Season" (no digit) nor "Part 2", so a Final Season
Episode 1 page scored exactly like the real S1E1 page, and a
split-cour entry ("Season 3 Part 2", local E1) hunted Part 1's
episode. Now `seasonPartOf` parses season/part/final identity
and `episodeIdentityConflict` rejects a result whose named
identity contradicts the hunt (Final Season only serves the
proven last season; Part 2 E1 never serves Season E1; a plain
page never serves a Part 2/Final entry). `seasonPartMapping`
proves a cour entry's offset inside the parent season from
real Cinemeta/TVMaze structure (premiere year + count: S3
Part 2 -> offset 12, Final Part 2 -> offset 16), so the hunt
carries both numberings (local E1 = S3E13/S4E17) into scoring
and into Rust anchor/page checks (`alt_episode`); no proof,
no mapping, honest failure instead of the wrong episode.
Episode-art rows for a part now come from its offset slice
(cache v3), catalog episodes are deduped/sorted
(`normalizeEpisodes`), and same-franchise entries order by
season/part in search and Related Works instead of rating/
alphabet. Candidate cache v7 + remembered-source v2 purge
wrong-episode streams persisted under earlier keys. His log's
QuotaExceededError on 'mivo-history': history stored the full
details payload per play with an unguarded write; stored
entries are now slim card identity (`slimStoredItem`) and the
write trims and retries instead of throwing. Limit: a Final
Season page for the last season needs the parent season count
(known once details load); an unmapped cour entry only
accepts pages naming its own part/final identity.

## v1.8.39 add-source pass

His «وزود سورس». Seven Arabic / Arabic-anime sources that
already existed in the seeded re-3arabi repository only as
guessed-domain plugin hunts (their repository icons carry no
real domain, so the PC engine invented slug.com and they sat in
the capped/deferred tail) are now curated native providers with
current domains checked against maintained provider definitions
on 2026-12-17: Akwam (akwam.ss / akwam.live), EgyDead
(egydead.ca / egydead.live), TukTukCima (tuktukcinemas.com /
tuktukhd.com), CimaClub (cimacub.com), and anime-only WitAnime
(witanime.site), Animerco (eva.animerco.org / jet.animerco.org),
AnimeWitcher (animewitcher.com). JS and Rust tables mirror at
27 providers; repository copies dedupe by exact internal name.
Honest limits: all seven are verified:false — no live
search/playback proof on his PC yet (some are known to
Cloudflare-block other networks, which may differ from Egypt) —
and they rank behind the audited Wecima/FaselHD/EgyBest/Aflaam/
MyCima and Anim3rb/HiAnime lines, so they enrich the hunt
without displacing proven sources; server memory reorders from
real outcomes. No new embed server was added: the candidate
vidsrc.cc needs a multi-step extraction flow the generic
extractor is not proven to resolve, and under the
own-player-only rule an unextractable embed must not appear.

## v1.8.40 Concept C reorganized (Gem Vault Editorial)

His design choice (2026-12-18) was concept C, with an explicit
order to invent a different organization rather than reskin the
same layout. The desktop is now organized as a vault catalogue,
implemented as a DOM-hook pass in main.js plus one appended CSS
layer in styles.css (older rules stay, so wiring tests and the
player geometry are untouched):

- Chrome is a ledger header: one gem + MIVO top-start behind a
  hairline, browsing sections as a centered editorial index bar
  (ivory active entry, red signal rule), search + profile
  top-end. No sidebar; profile placement unchanged.
- Home and Anime Hub heroes are split exhibition plates, not
  full-bleed art with text on top: editorial copy column at
  inline-start (outlined tag, ivory Play with red glyph), framed
  backdrop plate at inline-end, and the featured works as a
  numbered catalogue index bar along the bottom (real titles,
  real progress). Rotation, hover pause and click-to-details
  behavior unchanged.
- A Vault Index strip under the Home hero browses the
  collection by room (Movies / TV / Anime / Animation /
  Library, numbered 01-05) with real loaded counts, wired to
  the existing nav actions.
- Every rail on Home, Library and the Anime Hub is a numbered
  editorial section: an index column (outlined section number
  via CSS counters, title, real item count, subtitle, See all)
  beside the portrait-poster carousel. Details rails keep the
  row header. Lazy rails reserve the index column while loading.
- Details is a dossier: framed banner plate, solid title panel
  crossing its lower edge, facet-cut poster, and a sticky
  vertical section index beside the sections; facts are ledger
  rows and episodes are hairline ledger entries.
- Library tabs and Discover filters moved into sticky index
  columns beside their content; the Library summary is a ledger
  strip with real counts. Watch has a ledger episode column.
  Settings nav entries are numbered.
- Hairlines and space carry the design; red is a signal only
  (theme token, so all 10 themes keep their own signal).
  Transform/opacity only, no blur or glass, for the Core 2 Duo.
  RTL mirrors through logical properties and grid direction.
  The organization collapses at 1180/980/860px and in short
  windows (900x560 minimum) so Play stays on screen.

Limits: visual proof is his PC screenshot — no local browser
render was available for this pass; wiring tests
(tests/v1840.test.js) pin the organization and the standing
rules (one gem, profile top-end, portrait posters, no source
names, no invented counts). Playback, sources and data layers
are untouched by this version.

## Six playback rules (integrated in v1.8.84 above the 1.8.81 stack)

His six rules, implemented as system properties, not as four
special sources (that was the obstacle he dropped): (1) clean
picture — cleanliness is a ranking tier (clean > unknown >
proven-dirty, dirty only when nothing cleaner exists), the
viewer's "picture not clean" verdict is remembered per
provider+host, and a proven-clean stream arriving behind a
dirty/unknown start upgrades seamlessly; (2) every subtitle —
online tracks (all of them, grouped by language), tracks carried
by the streams, and HLS renditions merged in
`src/playback-rules.js`, each playable, with per-language
fallback when a file fails (`download_subtitle_url` for
stream-carried tracks, public-URL guarded); (3) 3s press to
first frame — ceiling constant, probe gate spends only the
remaining budget, behavioural test measures rank+fetch+decode
of a real file and fails past 3000ms (his PC/network TTFF log
is still the real-world proof); (4) one calm loading screen —
the work's backdrop + hairline inside the player from press to
first frame, no spinner, no source wording, one note after 8s
(the hunt shell previously read poster fields catalogue items
do not carry, so it painted black, then the player replaced it
with a second spinner screen); (5) backdrop tied to the
player — backdrop layer lives inside the player element and
the watch-page pin syncs every animation frame with one
geometry function, so layout shifts cannot detach them;
(6) clean dubbing only — proven-dirty dubs are never offered
in the panel or readiness strip and never picked; unknown
dubs are offered behind clean ones. Honest limits: no source's
cleanliness is frame-proven except AnimeGG sub (dirty);
unknown is never claimed clean; 3s on his line/machine is
measured by his ttff log, not by the local test.
## Concept C detailed (Gem Vault Editorial, integrated in v1.8.84)

Mostafa chose Concept C, rejected its first arrangement as
uncomfortable for the eye, rejected the calm redo as too simple,
and approved the detailed C: calm single reading path (one hero
decision per screen, Play dominant, red only as signal) with C's
character back — hairlines, small numbered indexes, ledger rows,
facet-cut corners, editorial captions. Implemented as a final
CSS layer in styles.css on top of main v1.8.74 (renumbered to
1.8.77: 1.8.76 is the player-fix release, 1.8.75 scrapped;
rebase above 1.8.76 owed once it lands on main): split exhibition hero
(editorial column + framed backdrop plate, featured works as a
numbered catalogue index strip), nav as an editorial index bar
with a red rule instead of a red fill, numbered rails, dossier
Details with framed banner plate and ledger episodes, ledger
Library/profile/downloads/settings rows, framed watch plate.
No playback/source/data logic touched; portrait 2:3 posters,
one gem, profile top-end unchanged; no blur/glass. Visual proof
is still Mostafa's PC screenshot — no local browser render.

## Playback log fixes (v1.8.85)

From Mostafa's 2026-12-18 log (ttff 37543ms cold, rebuffer
22771ms): (1) a pinned quality is now a ceiling, not the start
level — `ORCH.pinnedStartLevel` starts on the rendition the seed
pays for and `autoLevelCapping` caps ABR at the pin, so pinned
1080p on a 346kbps-measured line no longer fetches a 1778KB first
fragment; choosing Auto lifts the ceiling. (2) `startSeedBps`
floor is capped at the measurement itself (346kbps measured no
longer seeds 600kbps). (3) Aged prep drains
(`ORCH.prepDrainDecision`) no longer start provider hunts during
live playback without a buffer cushion, and never beside a hunt
already in flight; the playback/readiness timers re-check, so a
held prep drains when a cushion exists or playback pauses.
Honest limits: in that log only TopCinema returned streams
(other providers no-results/no-links on his network, Akwam and
TukTukCima pages with no extractable links) and its candidate was
brand-labelled — with no cleaner candidate found there was
nothing to switch to. First-frame/rebuffer proof is his next
ttff log on this build.

## Six-rule compliance batch (v1.8.87)

Strict pass over the six playback rules above v1.8.86. (1) Rule 3
commit point moved inside the ceiling: `startDeadlinePlan` commits
to a stream already in hand at target-reserve (1.5s), so discovery
cannot spend the frame's reserve and commit at 8.5s as before; the
hunt keeps filling in behind playback, and with nothing in hand the
hunt still continues past 3s (a title must play; the ttff verdict
says over honestly). (2) Rule 2: subtitle services (Wyzie when
keyed, keyless legacy, OpenSubtitles when keyed) now answer in
parallel and ALL their tracks merge via `RULES.mergeSubHits`,
deduped by download identity — the old fallback chain stopped at
the first non-empty service and hid tracks existing only on the
others. (3) Rule 4: the one calm shell (still + hairline) is up
from the press on every path, including cache/persisted/remembered
plays whose probe gate previously ran while the title page sat
still; a live video (seamless switch/next episode) is never
replaced by the shell. A title with no still gets a designed
theme gradient, never a bare black frame. Honest status, unchanged
in kind: no rule is PASS-proven by this batch. Clean picture needs
a mid-playback frame from Mostafa's PC, 3s needs his ttff verdict
on his network/line (cold hunt on a weak line can still exceed it),
subtitle completeness is bounded by services answering and an
IMDb id resolving, dub existence is still label/HLS-track evidence
not acoustic verification. The four-foreign-sources-only clause of
the forwarded spec was NOT applied: Mostafa explicitly dropped
that condition («مش شرط اربع مصادر»), and his log shows only
TopCinema returning streams on his network, so removing the Arabic
providers would remove playback itself.

## Source log repair (v1.8.88)

From Mostafa's 2026-12-18 18:46Z log (anilist:195516 1x1): the
Anime3rb candidate was judged invalid-response in prep, re-offered
as last-resort, probe-rejected, then the fresh hunt returned the
same stream re-signed, counted it new=1, and the loop guard
declared the work terminal while the hunt tail was still answering
(Anim3rb found a stream two seconds later; the rest of the anime
providers were pages with no extractable links, and only Lodynet
returned a stream, after 18s, on a later episode). Fixes:
fresh-hunt/waiter novelty is by source identity, not raw URL, so a
re-signed judged stream is not fresh; nothing-new waits once for
the hunt tail before terminal; a repeat last-resort offer carrying
a different stream identity is probed on its own merits, not
treated as the loop; failure-stamped candidates are evicted from
and never written to the persisted candidate cache, so the invalid
stream stops replaying every session; hunt-provider linksMs now
records the first page answer even when extraction found no links.
The provider-table-drift line is NOT fixed here: coordination
(2026-12-18) gives the verified flag to the engine in the parallel
stack, which is the canonical drift fix; this line keeps the
1.8.87 JS booleans untouched so the two do not fight. Same
evening, his order «ميرشحش انمي عرب طز فيه» removed
Anime3rb/Anim3rb from candidacy entirely: absent from both
provider tables (26 now), its Livewire search and Vid3rb extractor
deleted, and a name/host exclusion gate in JS
(ORCH.excludedPlaybackSource: visibleCandidates, isPlayable,
engineExtensions, classifyExtension) and Rust
(excluded_source_name/url/stream on provider search/links,
extract_stream, generic_links results and download sources)
closes the repository-plugin, addon, cache/remembered replay and
vid3rb-embed routes. Cached copies are filtered on read and never
persisted again; the re-3arabi repository stays seeded last for
its other plugins, with no Arab-Anime-first scheduling.
Honest limits: why the Anime3rb/vid3rb stream answers
invalid-response, and why HiAnime/GogoAnime/Reanime/AnimeGG/
WitAnime/Animerco pages yield no extractable links on his network,
are not proven from here (anime3rb.com is unreachable from the
sandbox); the next log's hunt-provider lines plus a ttff line are
the evidence. No source is claimed fixed or clean from this batch.
