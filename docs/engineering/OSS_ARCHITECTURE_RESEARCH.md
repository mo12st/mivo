# OSS Architecture Research — MIVO PULSE (Desktop)

> Scope: 7 external repos inspected as engineering references for Mivo Desktop
> (Tauri 2, Rust core + web UI in WebView2, hls.js player, target hardware
> Core 2 Duo / 8 GB RAM). This is a research document only — no code was
> changed, and nothing here is a claim that a feature works on the owner's PC.
> Repo facts (license, structure, maintenance signals) were read from the
> GitHub pages of each repo on 2026-12-20 (Africa/Cairo).

## ملخص بالعربي (Egyptian Arabic summary)

- **الخلاصة في سطر:** مفيش أي سبب نبدّل hls.js ولا نركّب محرك تشغيل تاني
  فوقه. اللي ناقص Mivo فعلاً مش محرك، اللي ناقصه طبقة كاش/بريفيتش
  للسيجمنتات في Rust بحدود صارمة، وقياسات تثبت أي تحسين قبل ما يتصدّق.
- **Shaka و RxPlayer** محركات MSE كاملة (DASH/HLS و DASH/Smooth). تركيب أي
  واحد فيهم = محركين متداخلين على جهاز ضعيف، من غير دليل إنه أسرع من
  hls.js في حالتنا (HLS من مصادر خارجية). قيمتهم الحقيقية أفكار: تقدير
  الباندويث بـ EWMA مزدوج، وفصل منطق الـ ABR، وجدولة السيجمنتات،
  ومراقبة الـ buffering. دي مفاهيم TS تتطبق حوالين hls.js مش بداله.
- **CloudStream** هو الأصل اللي Mivo مبني عليه (GPL-3.0 زينا). قيمته في
  نموذج الـ provider → extractor → direct link وحدود الـ API الثابتة
  للإضافات، وده Mivo مطبّقه أصلاً في صورة native engine على الديسكتوب.
  كود Kotlin/Android نفسه مش قابل للنقل للديسكتوب.
- **KTVHTTPCache** (iOS/Objective-C) أهم مرجع لفكرة الكاش: تقطيع الـ Range
  لشرائح file/network، بروكسي محلي، preload، وحد أقصى للكاش مع إخلاء
  الأقدم. الكود نفسه مش قابل للاستخدام، الفكرة تتعمل من الصفر في Rust.
- **shizu** (Rust، MIT) أقرب حاجة لبيئتنا لغوياً: إعادة كتابة المانيفيست
  بقواعد (TransformRule) وكاش LRU لسيجمنتات الـ init. بس المشروع صغير
  جداً (16 كوميت، من غير إصدارات) وفيه أجزاء فك تشفير لازم نتجنبها
  تماماً. ناخد فكرة القواعد بس، من غير ما نعتمد عليه كـ dependency.
- **abr-player** مشروع تعليمي Android/Media3 و**من غير LICENSE أصلاً** —
  يعني ممنوع نسخ أي كود منه قانونياً. قيمته قائمة تشخيصات (diagnostics)
  وأفكار preload ببلاير تاني، ودي عندنا أصلاً بشكل أخف.
- **hls-proxy** (Go، MIT) بروكسي بسيط مع prefetch لحد 30 سيجمنت وjanitor
  بينضّف الكاش وretry. الأرقام الافتراضية بتاعته تقيلة على جهازنا
  وشبكتنا؛ ناخد فكرة الـ prefetch المحدود والتنضيف الدوري بسقوف أصغر
  بكتير.
- **اللي Mivo حلّه أصلاً:** التحضير والبريفيتش من صفحة الـ Details،
  تثبيت السيرفر للمسلسل (series pin)، ذاكرة السيرفرات وعدّادات الصيد
  (hunt counters)، وABR بتاع hls.js. أي اقتراح يعيد بناء دول يبقى
  تكرار مش تحسين.
- **الفجوات الحقيقية:** (1) مفيش كاش سيجمنتات على الديسك بحدود وإخلاء
  منظم، (2) مفيش single-flight coalescing لطلبات نفس السيجمنت،
  (3) قياسات ABR/stall مش مربوطة بقرارات تلقائية موثقة، (4) إعادة
  كتابة المانيفيست مش مفصولة كقواعد قابلة للاختبار لوحدها.
- **الترتيب المقترح:** قياس الأول، بعدين كاش Rust محدود، بعدين قواعد
  مانيفيست، وبعدين ضبط ABR حوالين hls.js — وكل خطوة ببوابة قياس على
  جهاز ضعيف قبل ما تكمل.

---

## 1. Baseline: what Mivo Desktop already is

From `mivo-desktop/ARCHITECTURE.md` and `mivo-desktop/package.json`
(v1.8.117 tree):

- Tauri 2, Rust core (`src-tauri/src/{lib,main,downloads,settings}.rs`),
  plain web UI (`src/main.js`, `src/orchestrator.js`, `src/pulse.js`,
  `src/ranking.js`, `src/playback-rules.js`, …). No bundler-heavy stack.
- hls.js pinned (1.5.13 per ARCHITECTURE.md), bundled locally
  (`src/hls.min.js` + `src/hls.LICENSE.txt`), fragment prefetch +
  conservative ABR estimate on start, in-stream audio-rendition and
  quality-level switching, tested HLS recovery policy.
- Rust `proxy_fetch` serves ranged replies through the Tauri custom
  protocol; note the documented limit: the protocol responder takes a
  `Vec<u8>`, so responses are materialized in memory per request — this
  bounds how large a single proxied response should be on 8 GB RAM.
- Playback preparation already exists: card hover / Details starts the
  hunt and warms hls.js, the winning stream is warmed through the proxy
  before Play, next-episode sources preload behind the current hunt,
  candidate cache (2 h per canonical episode id), persisted candidate
  cache, series server pin, server memory (name+host only, never signed
  URLs), hunt counters with decay, bounded failover with a shared
  attempt budget and wrong-work identity refusal.
- Software rendering is the default to keep WebView2 alive on old
  hardware. Any new subsystem must respect the same budget: 2 cores,
  no background CPU burn during playback, bounded disk and RAM.

**Consequence for this research:** the playback *engine* slot is occupied
by hls.js and is not the bottleneck the owner reports. The reported pain
is source hunting latency, wrong-work identity, stalls, and clean-picture
verification. External engines do not solve hunting or identity; at best
they change ABR/buffering behavior *after* a stream is chosen. Therefore
the burden of proof for replacing hls.js is: same streams, same WebView2,
Core 2 Duo-class CPU, measurably lower time-to-first-frame and stall
ratio, without losing in-stream dub/quality switching or the recovery
policy. None of the seven repos provides that evidence for our workload,
so **no replacement is recommended** and **no second engine may run
alongside hls.js** (double MSE pipelines = double segment downloads,
double transmux CPU, split buffer state).

## 2. Comparison table

| Repo | Lang / form | License | GPLv3 fit | Verdict for Mivo | Integration cost | Main risk |
|---|---|---|---|---|---|---|
| shaka-project/shaka-player | JS MSE engine (DASH+HLS+EME) | Apache-2.0 | Compatible (one-way into GPLv3, keep notices) | **TS concept only** — do not adopt as engine | Very high if adopted; low for concepts | Overlapping engine, bundle/CPU weight, DRM/ads surface we must not ship |
| canalplus/rx-player | TS MSE engine (DASH/Smooth, native HLS only) | Apache-2.0 | Compatible (same as above) | **TS concept only** — ABR/scheduling ideas; cannot even play our HLS via MSE | Very high if adopted; low–medium for concepts | No MSE HLS on Windows WebView2 → useless as engine here; worker split hurts 2-core budget |
| recloudstream/cloudstream | Kotlin Android app + extension API | GPL-3.0 | Same license family as Mivo | **Concept already embodied**; Kotlin code not portable to desktop | N/A (already the ancestor) | Re-importing Android assumptions; extension binary-compat surface we deliberately reimplemented natively |
| ChangbaDevs/KTVHTTPCache | Objective-C iOS cache framework | MIT | Compatible | **Rust concept** — slice/range cache design, reimplement from scratch | Medium (new Rust subsystem) | Disk growth, signed-URL identity, cache poisoning across works if keyed wrong |
| iori-rs/shizu | Rust HLS proxy server (axum) | MIT | Compatible | **Rust concept** — manifest transform rules + init-segment LRU; do not depend on it | Low–medium for concepts; high risk as dependency | Tiny/unproven project (16 commits, 0 releases), heavy deps (Iceberg/Arrow), decrypt features must be excluded |
| Xheghun/abr-player | Kotlin Android sample (Media3/ExoPlayer) | **None found** | **Incompatible for copying** (all rights reserved by default) | **Concept only, no code** — diagnostics checklist | N/A | Legal: no license = no reuse; also a teaching sample, not production |
| bitknox/hls-proxy | Go HLS proxy | MIT | Compatible | **Rust concept** — bounded prefetch + janitor + retry, with much smaller caps | Low–medium | Default prefetch (30 segments @ 5 rps) wastes bandwidth/disk; Go runtime not wanted in Tauri |

Classification key used below: **directly reusable** (code/dependency can
be taken as-is), **Rust concept** (reimplement the idea in the Rust core),
**TS concept** (reimplement the idea in the web UI around hls.js),
**incompatible** (must not be used that way).

No repo in this set is "directly reusable" as a whole. The only directly
reusable items are small, license-clean *ideas and constants* (e.g. EWMA
half-lives) reimplemented in our own code with attribution where code is
adapted.

## 3. Per-repo analysis

### 3.1 shaka-project/shaka-player — Apache-2.0

**What it is.** Google-originated JS adaptive player: DASH + HLS (+
experimental MSF/Matroska), MSE/EME, multi-DRM, offline storage via
IndexedDB, ads (IMA/interstitials), content steering, optional UI.
Actively maintained, many maintained branches, 664 releases at inspection
time. No third-party runtime dependencies by design.

**Source locations (paths in repo).**

- `lib/player.js` — top-level Player orchestration.
- `lib/abr/simple_abr_manager.js`, `lib/abr/ewma_bandwidth_estimator.js`
  — default ABR: throughput samples → min(fast EWMA 2 s half-life, slow
  EWMA 5 s half-life), minimum sampled bytes before trusting the
  estimate (128 kB total / 16 kB per sample defaults), switch-interval
  throttling, upgrade/downgrade targets, dropped-frame awareness.
- `lib/media/streaming_engine.js`, `lib/media/segment_prefetch.js`,
  `lib/media/preload_manager.js`, `lib/media/buffering_observer.js`,
  `lib/media/gap_jumping_controller.js`, `lib/media/playhead_observer.js`
  — segment scheduling, prefetch, buffering state, gap handling.
- `lib/hls/`, `lib/dash/` — manifest parsers; `lib/net/` — networking
  engine with request/response filters and retry parameters;
  `lib/offline/` — IndexedDB storage; `lib/drm/` — EME; `lib/transmuxer/`
  — TS→MP4 transmuxing (worker); `ui/` — optional UI (not relevant).

**Relevant algorithms.**

- Dual-EWMA bandwidth estimation with trust thresholds — directly
  comparable to hls.js's own EWMA estimator; the constants differ, the
  family is the same. No demonstrated advantage for our streams.
- Prefetch manager + segment prefetch separated from the streaming
  engine; buffering observer as a distinct state machine; gap jumping
  for discontinuities. These are clean separations Mivo can mirror in
  `playback-rules.js`-style pure modules around hls.js events.
- Request/response filters in `lib/net/` — a disciplined place to inject
  headers/rewrite URLs, analogous to what our Rust proxy already does.

**Reusable vs concept-only.** TS concept only. Adopting Shaka as the
engine would replace hls.js without evidence of benefit on WebView2 +
Core 2 Duo, would import DASH/DRM/ads/offline surface Mivo must not
ship (no ads rule; DRM circumvention is out of scope; offline is
already handled by downloads), and its transmuxer worker adds CPU and
memory pressure on 2 cores. Running it *alongside* hls.js is explicitly
rejected (overlapping engines).

**License.** Apache-2.0 → compatible with GPLv3 distribution (FSF:
Apache-2.0 code may be included in a GPLv3 work; the combined work is
GPLv3, Apache notices/patent terms preserved). If any Shaka code were
ever adapted, keep copyright/NOTICE and mark changes. Concept
reimplementation needs no license action but attribution in comments is
cheap and honest.

**Tauri fit / maintenance / deps.** Runs in WebView2 (Chromium MSE) in
principle; bundle is large relative to hls.js and the build system
(Closure-style, `build/`, `conditional/`) is heavy for a no-bundler UI.
Maintenance is excellent — that is precisely why it is a good *reference*
and a bad *dependency* for us: we'd inherit its release cadence for
features we don't use.

**Conflicts.** Ads/IMA and DRM modules conflict with product rules if
shipped; offline IndexedDB duplicates downloads; its ABR would fight
hls.js ABR if both present.

**Measurable benefit / limits.** Benefit if concepts adopted: cleaner
buffering-state and prefetch separation, testable in pure JS. Limit: no
effect on hunt latency or wrong-work identity — our actual pain.

### 3.2 canalplus/rx-player — Apache-2.0

**What it is.** Canal+ TS player for DASH and Smooth Streaming over
MSE/EME; HLS only via native playback ("directfile" mode, e.g. Safari).
Production-tested from low-end set-top boxes upward, highly configurable,
optional multithreaded core in a WebWorker, minimal/feature-switched
builds, optional WASM MPD parser.

**Source locations.**

- `src/main_thread/` (API, `tracks_store/`, `init/`, `decrypt/`,
  `text_displayer/`, `core_interface/`) vs `src/core/` (worker-capable
  logic) — the split is documented in `src/README.md` with a full
  architecture diagram.
- `src/core/adaptive/` — `AdaptiveRepresentationSelector`: three
  strategies — bandwidth-based (short/long EWMA, min as ceiling,
  starvation mode using last-request bandwidth when buffer gap < ~5 s),
  buffer-based BOLA with a maintainability score (EWMA of
  segment-duration/download-time) to avoid oscillation when replacing
  buffered segments, and a rare "guess" ramp-up.
- `src/core/stream/` — `StreamOrchestrator` → PeriodStream →
  AdaptationStream → RepresentationStream hierarchy; segment scheduling
  prioritizing near segments; `src/core/segment_sinks/`,
  `src/core/fetchers/`, `src/transports/` (DASH/HSS pipelines),
  `src/manifest/`, `src/mse/`, `src/features/` (feature switching),
  `src/minimal.ts` / `src/worker_entry_point.ts`.

**Relevant algorithms.**

- The hybrid ABR is the most instructive in this set: network-based for
  startup/starvation, buffer-based (BOLA) once buffered, maintainability
  guard against quality oscillation. hls.js is throughput-based; a
  buffer-aware *cap* around hls.js (e.g. don't upswitch when buffer gap
  is small, downswitch fast on starvation) is a TS concept worth testing
  — as policy around hls.js, not as a second selector fighting it.
- Segment scheduling that prioritizes closeness to playhead while keeping
  bandwidth use optimal; manual segment garbage collection APIs;
  decode-problem heuristics (monitor dropped frames, fall back).
- Feature-switched minimal builds — a packaging idea; Mivo already ships
  a single small UI, so marginal.

**Reusable vs concept-only.** TS concept only, and *incompatible as an
engine for Mivo Desktop*: on Windows WebView2 there is no native HLS, and
RxPlayer does not implement MSE HLS — it cannot play our streams at all.
That alone disqualifies replacement, regardless of ABR quality.

**License.** Apache-2.0, same GPLv3 compatibility notes as Shaka.

**Tauri fit / maintenance / deps.** TS + npm toolchain; Mivo UI is plain
JS without a TS build — adopting the library would force a toolchain
change. The WebWorker core split is designed to keep UI responsive, but
on a 2-core machine a worker + main thread + WebView2 renderer + Rust
core already oversubscribes CPU during playback; message-passing segment
data also copies buffers. Concept value remains; runtime adoption does
not fit the hardware budget.

**Conflicts.** DASH/Smooth/DRM surface unused; worker model conflicts
with the light-UI rule; ABR selector would conflict with hls.js ABR if
both ran.

**Measurable benefit / limits.** A starvation-aware quality cap could
reduce rebuffering on weak networks — measurable as stall count/duration
per hour on fixed test streams. Limit: BOLA assumes a segment inventory
model hls.js doesn't expose identically; port the *policy*, not the code.

### 3.3 recloudstream/cloudstream — GPL-3.0

**What it is.** Android (phone/TV) extension-based media center; the
ancestor of Mivo. No sources by default; providers/extractors come from
extensions. Actively maintained; now also has `desktopApp/` and `shared/`
in tree, but the center of gravity is Android/Kotlin.

**Source locations.**

- `library/src/commonMain/kotlin/com/lagradost/cloudstream3/MainAPI.kt`
  — provider contract (`getMainPage`, `search`, `load`, `loadLinks`
  with `ExtractorLink`/`SubtitleFile` callbacks).
- `.../extractors/` — built-in extractors; `loadExtractor()` routing by
  URL/host to a registered extractor.
- `.../plugins/`, `app/src/main/java/com/lagradost/cloudstream3/plugins/`
  — plugin loading/registration (`registerMainAPI`,
  `registerExtractorAPI` pattern).
- `library/` README — extension API binary-compatibility discipline
  (`@Prerelease` gating, Kotlin ABI validation `checkKotlinAbi`).
- `.../metaproviders/` (e.g. TMDB), `.../network/`, `.../utils/`,
  `ParCollections.kt` — parallel collection helpers used in hunting.

**Relevant algorithms / design.**

- Provider → extractor → direct link separation with callback streaming
  of links (links arrive incrementally, playback need not wait for all).
  Mivo Desktop already embodies this as its native provider engine with
  event-driven hunt race (first direct stream starts).
- Stable, versioned extension API surface with binary-compat checks —
  relevant if Mivo ever formalizes its desktop source interface; today
  sources are internal, so this is a future concept, not a gap.
- Parallel hunting helpers (`ParCollections`) — Mivo's hunt is already
  concurrent with bounded batches and dedupe.

**Reusable vs concept-only.** Concept already embodied; code not
portable (Kotlin/Android, ExoPlayer assumptions, `.cs3` plugin loading
cannot run on desktop — a known, documented Mivo limit). Nothing to
copy into Rust/TS; keep watching upstream extractor *behavior* as a
reference for what sources do, implemented natively.

**License.** GPL-3.0, same family as Mivo; keep LICENSE/notices/
attribution (already a standing rule). No new obligation from reading it.

**Tauri fit / maintenance / deps.** Not applicable as a dependency.
Maintenance is strong; the risk is the opposite — drifting Android
assumptions (plugin APKs, ExoPlayer) leaking into desktop decisions.

**Conflicts.** Extension model conflicts with desktop reality (Android
plugins can't run); any "just run the extensions" proposal must be
rejected on that basis, as before.

**Measurable benefit / limits.** Benefit: reference for extractor
behavior and API discipline. Limit: zero direct effect on desktop
playback speed or identity correctness.

### 3.4 ChangbaDevs/KTVHTTPCache — MIT

**What it is.** iOS Objective-C HTTP media cache: local proxy server in
front of AVPlayer/FFmpeg players, play-while-downloading, preloading
(incl. HLS loader), URL mapping for tokenized URLs, cache management
(default 500 MB cap, oldest-first eviction), logging. Mature design
(486 commits, since 2017), iOS-only.

**Source locations.**

- `KTVHTTPCache/KTVHTTPCache.h` / `.m` — facade (`proxy*`, `cache*`,
  `encode*`, `download*`, `log*` API groups).
- `KTVHTTPCache/Classes/KTVHCHTTPServer/` — local HTTP proxy
  (connection/response, HLS response variant).
- `KTVHTTPCache/Classes/KTVHCDataStorage/` — data units/items, unit
  pool, reader, file source vs network source, source manager.
- `KTVHTTPCache/Classes/KTVHCDownload/` — network fetching;
  `KTVHCCommon/`, `KTVHCTools/`; vendored `CocoaHTTPServer` /
  `Vendors/CocoaAsyncSocket`.

**Relevant algorithms.**

- **Slice-based range strategy:** for a requested byte range, compare
  against cached slices and generate an ordered source list alternating
  network/file (their README example: range 0–1000 with 200–500 and
  700–800 cached → 5 sources). Only missing slices hit the network;
  played parts are never re-fetched; cache is shared across requests.
- **URL mapping** (`encodeSetURLConverter`): many tokenized URLs → one
  canonical cache identity. Directly relevant to Mivo's signed-URL
  problem — but our identity must be work/episode/segment based, never
  persisted signed URLs (existing server-memory rule).
- Preload loaders with delegate progress; complete-file merge when a
  resource is fully cached; content-type allowlist with a disposer hook;
  localhost-only binding by default (security posture worth copying).

**Reusable vs concept-only.** Rust concept, reimplement from scratch.
Objective-C/iOS code cannot be reused in Tauri/Rust; the design is the
value. This is the strongest reference for Mivo's genuine gap: a
bounded segment/range cache in the Rust core behind `proxy_fetch`.

**License.** MIT → compatible with GPLv3; if any code were adapted
(it won't be — different language), keep the copyright notice.

**Tauri fit / maintenance / deps.** Fit is architectural: Rust core owns
disk cache + proxy; WebView2/hls.js keep owning MSE/ABR. No new runtime
deps needed beyond what Rust std + existing crates provide; must respect
the `Vec<u8>` protocol-responder memory bound (serve slices, cap slice
size). Upstream maintenance is slow/mature — fine for a concept source.

**Conflicts.** A naive port conflicts with: signed-URL expiry (cache key
must not be the raw URL), wrong-work identity (a cached segment must
never be served for a different work/season/episode — key by canonical
identity + rendition + segment index, validate manifest identity before
reuse), disk budget on the owner's PC (cap far below 500 MB by default,
configurable, oldest-first eviction, never cache during a hunt for
candidates that lose), and the no-source-names rule (cache metadata is
internal only).

**Measurable benefit / limits.** Benefit: seek-back and rewatch without
network, next-episode first segments warm, fewer re-downloads after
stalls — measurable as bytes served from cache, seek latency, stall
count. Limit: does nothing for cold-start hunt latency; caching the
wrong identity would be worse than no cache, so identity gating is a
precondition, not an afterthought.

### 3.5 iori-rs/shizu — MIT

**What it is.** Small Rust HLS proxy server (axum): manifest fetching +
rule-based playlist rewriting, segment proxying, fMP4 init-segment LRU
cache, header forwarding, byte-range support, CORS, structured logging
to Iceberg. Created 2026-02, 16 commits, 2 stars, 0 releases at
inspection — a young personal project, not a proven dependency.

**Source locations.**

- `src/stream/` — playlist processing/transformation pipeline:
  line classification, state tracking (media sequence, current key, map
  info), `TransformRule` trait with `KeyRewriteRule`, `MapRewriteRule`,
  `VariantProxyRule`, `MediaProxyRule`, `SegmentProxyRule`.
- `src/server/` — axum handlers (`/manifest.m3u8`, `/segment.{ext}`,
  `/health`); `src/proxy/` — HTTP client + header encoding
  (base64 header params); `src/cache/` — init-segment LRU;
  `src/hls/` — HLS types; `src/decrypt/` — segment processing
  (**exclude**); `src/logging/` — Iceberg logging (**exclude**).
- `Cargo.toml` — axum 0.8, tokio full, reqwest stream, `iori-ssa`,
  `mp4decrypt`, plus `iceberg`/`object_store`/`parquet`/`arrow` for
  logging: a heavy dependency tree for a desktop app.

**Relevant algorithms.**

- **Transform-rule pipeline** for manifest rewriting: classify lines,
  track playlist state, apply small composable rules. This is exactly
  the separation Mivo's manifest handling should have — pure, unit-
  testable rules instead of ad-hoc string surgery in the hunt/proxy path.
- Init-segment LRU cache: tiny, high-value cache (init segments are
  re-requested on every rendition switch/seek in fMP4 HLS).
- Header forwarding discipline for authenticated streams (manifest vs
  segment header sets kept separate).

**Reusable vs concept-only.** Rust concept only; **not directly reusable
as a dependency**: unproven maintenance, server-shaped (binds a port,
CORS `*` default, URL/header params in query strings — leaking signed
URLs and headers into logs/history), and its decrypt/logging parts are
out of scope and must not enter Mivo. If a small self-contained piece
were ever adapted, MIT allows it with notice — but writing our own rules
is cleaner and testable against our identity requirements.

**License.** MIT → GPLv3-compatible with notice preservation.

**Tauri fit / maintenance / deps.** Language fits (Rust), shape doesn't:
Mivo already has a Rust proxy via Tauri custom protocol; adding an axum
localhost server duplicates that surface, opens a listening port
(security review, firewall prompts on Windows), and pulls Iceberg/Arrow
weight onto a Core 2 Duo build. Maintenance risk is high (single small
project, no releases).

**Conflicts.** Query-string URL/header transport conflicts with
never-persist-signed-URLs; decrypt features conflict with product/legal
scope; standalone server conflicts with the existing proxy path
(overlapping proxy layers = double rewriting bugs).

**Measurable benefit / limits.** Benefit: manifest rules as pure
functions → regression tests for variant/media/key/map rewriting,
measurable as fewer broken-manifest incidents. Limit: rewriting
correctness doesn't make sources faster or cleaner.

### 3.6 Xheghun/abr-player — no license

**What it is.** Single-module Android teaching sample (Kotlin/Compose,
Media3/ExoPlayer HLS+DASH): layered packages (`domain`, `data`,
`player`, `ui`), `PlayerController` abstraction, immutable UI state +
reducer, diagnostics (startup time, rebuffers, dropped frames, selected
tracks, bandwidth estimate, decoder capabilities via Framewright),
explicit `DefaultTrackSelector` ABR constraints, custom `LoadControl`,
Media3 `SimpleCache` with LRU cap, next-item preload with a secondary
player, vertical feed with single active player, sidecar WebVTT, an
NDK/C++ codec-probe demo. 22 commits, created 2026-06, no releases.

**Source locations.** `app/src/main/...` layered packages per README
(`domain`/`data`/`player`/`ui`), `app/build.gradle.kts` (Media3
exoplayer/hls/dash/datasource/okhttp, Framewright adapters, Compose,
NDK CMake at `app/src/main/cpp/CMakeLists.txt`), `my_notes.md`.

**Relevant ideas.**

- Diagnostics panel discipline: startup, rebuffer, dropped-frame,
  track, bandwidth, decoder reporting as first-class state — Mivo's
  logs/hunt counters cover part of this; a compact in-player diagnostics
  readout (internal, no source names) is the transferable idea.
- Explicit ABR constraints (min/max bitrate, viewport-aware resolution
  cap) — Mivo should cap rendition by window size and decode capability
  on old hardware rather than chasing max bitrate.
- Single-active-player lifecycle in feed mode; secondary-player preload
  (Mivo already preloads next episode sources — a second *player*
  instance on Core 2 Duo is heavier than our source-level preload and
  should not be copied).

**Reusable vs concept-only.** **Incompatible for code reuse: the repo
has no LICENSE file and no license declaration found, so default
copyright applies — no copying, no adapting code.** Ideas/checklists
only, implemented independently. This must be stated plainly in any
future work referencing it.

**License.** None → not GPLv3-compatible for reuse. (Its dependencies
like Media3 are Apache-2.0, but that does not license this repo's code.)

**Tauri fit / maintenance / deps.** Android/Media3/Compose/NDK — no fit
as code. Maintenance is sample-grade. Value is a checklist, already
mostly covered by Mivo.

**Conflicts.** Secondary-player preload conflicts with hardware budget;
manual quality override patterns must not override the owner's
auto-best-quality rule.

**Measurable benefit / limits.** Benefit: diagnostics completeness.
Limit: teaches ExoPlayer, which desktop does not use; nothing here
addresses hunting/identity/clean picture.

### 3.7 bitknox/hls-proxy — MIT

**What it is.** Small Go HLS proxy: parses m3u8, proxies all requests,
adds headers (referer/origin via base64-packed input), prefetches TS
segments, retries segment fetches, caches playlists/segments with
retention windows and a janitor. 67 commits since 2023, 1 release,
author-described early Go project.

**Source locations.**

- `main.go` — CLI/options; `proxy/proxy.go` — proxy handling;
  `hls/modify_hls.go` — playlist modification; `hls/prefetch.go` —
  segment prefetch; `parsing/`, `model/`, `http_retry/` — parsing,
  models, retrying HTTP client; `encryption/` (**exclude** from any
  adoption); `go.mod` — echo, urfave/cli, retry-go, concurrent-map,
  logrus (Go 1.20).

**Relevant algorithms.**

- Bounded prefetch with explicit knobs: `--prefetch`, `--segments`
  (default 30), `--throttle` (default 5 req/s), `--attempts` (retry,
  default 3), `--clip-retention` (30 m), `--playlist-retention` (5 h),
  `--janitor-interval` (20 s). The *knob set* is the lesson: prefetch
  must be capped, throttled, retried with a budget, and cleaned by a
  janitor — Mivo should adopt the discipline with far smaller defaults.
- Playlist rewriting so every segment/key URI routes through the proxy
  with the right headers — same family as shizu's rules, simpler.

**Reusable vs concept-only.** Rust concept only. Go runtime/sidecar in a
Tauri app is unjustified (extra process, port, AV/firewall surface);
defaults (30 segments @ 5 rps, 5 h playlist retention) would waste the
owner's bandwidth/disk and serve stale signed playlists.

**License.** MIT → GPLv3-compatible with notice if code were adapted;
we reimplement concepts in Rust instead.

**Tauri fit / maintenance / deps.** Poor fit as a component; fine as a
reference. Maintenance is light; dependency set is Go-only.

**Conflicts.** Base64 URL+referer+origin in the request path leaks
signed URLs into logs; long playlist retention conflicts with signed-URL
expiry and identity freshness; aggressive prefetch conflicts with
hunt-race discipline (prefetch only the *winning* stream, never every
candidate).

**Measurable benefit / limits.** Benefit: prefetch/janitor discipline
for the Rust cache (Section 4). Limit: prefetching more segments cannot
fix a slow hunt or a branded/wrong stream; it can only hide segment
latency after the right stream is chosen.

## 4. Unified architecture: MIVO PULSE

One engine (hls.js), one proxy path (Rust), one identity authority,
bounded everything. External concepts enter only where marked.

```text
┌──────────────────────────── Web UI (WebView2) ────────────────────────────┐
│  Details / Home ──hover/open──► Prepared Playback (EXISTS)                │
│                                   │ hunt claim (session-scoped)           │
│  Player UI ◄── state ── PlaybackSession (EXISTS: failover budget,         │
│      │                     wrong-work refusal, stall watchdog)            │
│      ▼                                                                    │
│  hls.js (ONLY MSE engine) ── ABR policy wrapper (TS concept: RxPlayer     │
│      │                        starvation cap + Shaka EWMA constants,      │
│      │                        viewport/decode rendition cap)              │
│      │ segment/manifest requests (rewritten URIs, no source names)        │
└──────┼────────────────────────────────────────────────────────────────────┘
       │ Tauri custom protocol (existing proxy_fetch path)
┌──────▼──────────────────────── Rust core ─────────────────────────────────┐
│  Manifest transform rules (Rust concept: shizu)                           │
│    pure rules: variant / media / key / map / segment URI rewriting,       │
│    identity + header attachment, unit-tested, no query-string secrets    │
│  Segment cache (Rust concept: KTVHTTPCache slices + hls-proxy janitor)    │
│    key = canonical work/episode + rendition + segment index              │
│    (NEVER raw signed URL) · slice/range reads · single-flight coalescing  │
│    hard disk cap + oldest-first eviction · janitor · init-segment LRU    │
│  Bounded prefetch (Rust concept: hls-proxy knobs, small caps)             │
│    winning stream only · few segments · throttled · cancelled on          │
│    session change · never during competing hunts                          │
│  Source hunt (EXISTS: concurrent race, series pin, server memory,         │
│    hunt counters, candidate cache) ──► provider → extractor → direct link │
│    (CloudStream model, native reimplementation)                           │
└───────────────────────────────────────────────────────────────────────────┘
       │
       ▼
  Foreign clean sources only · direct stream or honest failure ·
  no embed player · no Arabic playback sources · Anime3rb never a candidate
```

Design invariants:

1. **One MSE engine.** hls.js owns ABR, buffering, transmux. No Shaka,
   no RxPlayer, no second player instance for preload.
2. **One proxy path.** Rust custom-protocol proxy owns headers,
   rewriting, cache. No localhost HTTP server, no Go sidecar, no axum.
3. **Identity before cache.** Nothing is cached or served from cache
   until work/season/episode identity is validated; cache keys are
   canonical, never signed URLs; a cache hit for the wrong work is a
   correctness bug, not a performance feature.
4. **Bounded on old hardware.** Disk cap, RAM slice cap (respect the
   `Vec<u8>` responder), prefetch segment/rps caps, janitor interval,
   cancellation on session change; zero background work during playback
   beyond the playing stream's needs.
5. **No excluded surfaces.** No DRM/decrypt code (shizu `decrypt/`,
   hls-proxy `encryption/`), no ads modules, no source/provider names
   on any user surface, diagnostics internal only.

## 5. What Mivo already solves vs genuine gaps

**Already solved (do not rebuild):**

- Prepared playback / prefetch on Details and card hover; hls.js warmed
  before Play; winning stream warmed through the proxy; next-episode
  source preload behind the current hunt.
- Series server pin; server memory (name+host only); hunt counters with
  decay; candidate cache with expiry and fresh re-hunt; bounded failover
  with shared attempt budget; wrong-work identity refusal.
- hls.js ABR with conservative start estimate, fragment prefetch,
  in-stream audio/quality switching, tested recovery policy.
- Provider → extractor → direct-link model (CloudStream heritage,
  natively reimplemented for desktop).

**Genuine gaps (where external concepts actually help):**

1. **Segment/range disk cache** with slice reads, single-flight
   coalescing, hard cap + eviction + janitor (KTVHTTPCache +
   hls-proxy discipline). Today: re-downloads on seek-back/rewatch/
   stall recovery.
2. **Manifest rewriting as pure transform rules** with unit tests
   (shizu pipeline shape), separated from hunt/proxy plumbing.
3. **Buffer-aware ABR policy around hls.js**: starvation downswitch,
   no upswitch on thin buffer, viewport/decode rendition cap for
   Core 2 Duo (RxPlayer/Shaka/abr-player concepts), validated by stall
   metrics — not a new selector engine.
4. **Init-segment LRU** for fMP4 rendition switches (shizu), if/when
   fMP4 sources are common enough to measure.
5. **Diagnostics completeness**: dropped frames, buffer gap, bandwidth
   estimate, rendition history in one internal readout (abr-player
   checklist), feeding the measurement gates below.

**Not gaps:** DASH/Smooth playback, DRM, offline IndexedDB, ads,
extension binary-compat, a second preload player, a localhost proxy
server. Adding any of these is scope creep against product rules or
hardware budget.

## 6. Recommended sequence (each step gated by measurement)

1. **Measure first (no behavior change).** Instrument/log: click→first
   frame, stall count/duration, buffer gap at upswitch, segment bytes
   re-downloaded, seek-back latency, on fixed test titles. Gate: a
   repeatable baseline exists; without it, no step below can claim
   benefit. (Green tests are not proof; owner's PC log/frame is.)
2. **Rust segment cache, winning stream only.** Slice/range reads,
   canonical identity keys, single-flight, small disk cap (start well
   under KTVHTTPCache's 500 MB default), oldest-first eviction, janitor.
   Gate: seek-back/rewatch bytes-from-cache > 0 with zero wrong-work
   serves in regression cases (Konosuba film vs episode, derived-season
   cases); no increase in click→first-frame.
3. **Manifest transform rules refactor.** Pure rule pipeline + unit
   tests for variant/media/key/map/segment rewriting; behavior
   unchanged. Gate: existing playback regression suite green; broken-
   manifest cases covered by new tests.
4. **ABR policy wrapper around hls.js.** Starvation cap + thin-buffer
   upswitch block + viewport/decode cap, behind a settings-visible
   behavior only if it is real and reversible. Gate: stall
   count/duration per hour improves on the Step-1 baseline without
   quality collapse; otherwise revert the policy, keep hls.js defaults.
5. **Bounded prefetch tuning + init-segment LRU** only if Steps 2–4
   data shows segment latency (not hunt latency) dominates. Caps far
   below hls-proxy defaults; cancel on session change. Gate: measured
   first-frame/stall improvement per extra MB downloaded; stop if the
   ratio is poor on the owner's network.
6. **Explicitly not scheduled:** Shaka/RxPlayer adoption, DASH, DRM/
   decrypt, Go/axum sidecar proxy, secondary preload player, copying
   any abr-player code (no license). Revisit engine replacement only
   with a same-streams/same-hardware benchmark beating hls.js on
   first-frame + stalls — evidence none of these repos provides today.

## 7. License summary

| Repo | License | May we copy code into GPLv3 Mivo? | Our use |
|---|---|---|---|
| shaka-player | Apache-2.0 | Yes, with notices/patent terms preserved | Concepts only |
| rx-player | Apache-2.0 | Yes, same as above | Concepts only |
| cloudstream | GPL-3.0 | Yes, under GPLv3 (keep LICENSE/notices) | Ancestor/reference; no desktop code copy |
| KTVHTTPCache | MIT | Yes, keep copyright notice | Concept reimplemented in Rust |
| shizu | MIT | Yes, keep copyright notice | Concept only; not a dependency; decrypt excluded |
| abr-player | **None** | **No — all rights reserved by default** | Ideas/checklist only, independently implemented |
| hls-proxy | MIT | Yes, keep copyright notice | Concept reimplemented in Rust; encryption excluded |

This is an engineering summary, not legal advice. If adapted code from
any Apache-2.0/MIT repo ever lands, preserve its notices in-tree next to
the existing `hls.LICENSE.txt` pattern and mark modifications.
