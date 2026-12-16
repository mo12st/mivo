# MIVO Desktop — UI redesign: feasibility map and plan

Source spec: the full redesign brief (shell, home, browse, search, details, episodes, player, profile, library, downloads, sources, settings).
Basis: the read-only audit of `mivo-desktop/` at `main` (`df1d493`). Every claim below comes from code that was read.

---

## 1. What exists today

| Area | Reality in code |
|---|---|
| UI stack | Tauri 2, vanilla JS, no framework, no bundler, no TypeScript |
| Structure | `src/main.js` 10,241 lines; `renderVideoPlayer` alone 1,167 lines (`7964-9130`); `render()` rebuilds the page via `innerHTML` (`9278`) |
| Shell | No sidebar, no top bar, no router. Navigation is `render()` on a `view` variable |
| Settings | `localStorage` only (`main.js:726-885`), 37 keys, 12 sections exist in one screen |
| Backend | 40 Tauri commands registered (`lib.rs:4570-4612`), 34 used by the UI |
| Downloads | `downloads.rs` (1,743 lines): queue, pause/resume, HLS parts, local server |
| Sources | 24 providers in `lib.rs:886-946`, mirrored in `main.js:1251-1300` |
| Catalogs | Cinemeta, AniList, Jikan, TvMaze; snapshot at `src/catalog-snapshot.js` |

**Implication:** the redesign cannot be applied on top of `render()` as it stands. Every page rebuild throws away DOM, focus and scroll. A component layer and partial re-render have to come first, or the new UI will be slower than the old one.

---

## 2. Feasibility per requested area

| Spec area | Backed by the code? | What is needed | Verdict |
|---|---|---|---|
| Sidebar + top bar shell | No shell exists | New layout + view router + persisted collapse state | Build |
| Home hero + rails | Catalog data, trending, Continue Watching exist | Rail component, hero rotation, skeletons | Build |
| Continue Watching progress | Progress stored per title | Read progress, resume action | Build |
| Match percentage / recommendations score | No score exists | — | **Omit** until a score is computed |
| Browse pages (Movies/Series/Anime) | Catalog + anime endpoints exist | Grid + filters; genre list exists, sort **does not** | Build, omit sorting |
| Search overlay | Search logic exists incl. Arabic normalization | Overlay UI, debounce, keyboard | Build |
| Details page | All fields exist (cast, related, derived seasons, OP/ED) | Tabs, action states | Build |
| Episodes / seasons | Season + episode data exist | Browser UI, watch-state per episode | Build |
| Player overlay | Player exists, 3 open modes in settings | Restyle controls only; keep engine | Build (careful) |
| Player: quality/audio/subtitle pickers | Backed by the actual stream info | Bind to real tracks only | Build |
| Player: scene bookmarks | Bookmarks stored | List + jump | Build |
| Profile page | Library counts, history, favorites, favorite characters, Taste DNA, Cinema Wrapped all exist as data | New page | Build |
| Taste DNA / Wrapped | Computed from local history | Visualisation only | Build |
| Library tabs | My List, Favorites, Watched, Not Interested, Characters, Bookmarks, History exist | Unified library page | Build |
| Downloads page | Engine real; **speed is not exposed**; disk-space check is **missing** | Page + expose speed/space in Rust | Build; two backend additions |
| Sources & Extensions | Providers, repos, Stremio addons exist | Dedicated page, health from existing `verified` flags | Build |
| Settings (12 sections) | All 12 exist in `localStorage` | Re-layout with left nav + search | Build |
| Notifications indicator | No notification system exists | — | **Omit** |
| Forward navigation | No navigation stack | Back only | **Omit forward** |
| Home Customisation panel | No section-order model | New persisted model | Build (optional, phase 5) |
| Account / Google sign-in | OAuth exists but **client secret is hardcoded in `main.js:655`** | Rotate the secret, move it out of the client | **Blocked by security fix** |
| GPU acceleration toggle | `--disable-gpu` forced in `lib.rs:4485-4491` | Rust change + settings key | Backend change |
| Reduced motion | No media-query handling | CSS + setting | Build |
| Keyboard shortcut customisation | Shortcuts hardcoded | Map + settings | Build (optional) |

---

## 3. Phases

**Phase 0 — unblock (شغل صغير، أثر كبير)**
Rotate the leaked Google secret and read it from user settings; run `npm test` + `cargo test` in `mivo-desktop-windows.yml`; remove `--disable-gpu` or make it a setting. Nothing else should be built on top of a repo whose CI runs no tests and whose updater installs unsigned builds.

**Phase 1 — foundations**
CSS tokens matching the identity (obsidian `#101012`, graphite `#202024`, elevated `#28282D`, ivory `#F2EEEE`, crimson `#F04452`, muted `#99999F`), a small render/component layer (`h()` + keyed partial updates) to replace full-page `innerHTML`, and a router that keeps scroll and focus. Then the shell: sidebar + top bar, persisted collapse, RTL mirroring via logical CSS properties (the sheet already uses them well in `styles.css`).

**Phase 2 — home**
Hero + rails on the new component layer, Continue Watching first, lazy rails, skeletons, empty states, keyboard focus. No fabricated match badges.

**Phase 3 — details, episodes, search**
Details tabs, episode browser with per-episode state, search overlay with debounce and Arabic normalisation kept intact.

**Phase 4 — library, profile, downloads, sources, settings**
One library page with tabs; profile with Taste DNA and Wrapped; downloads manager with the two backend additions (speed, free space); sources page; settings re-laid out with left nav and search.

**Phase 5 — player polish + home customisation**
Restyle the control overlay only, keep playback untouched; add section ordering if it survives review.

---

## 4. Non-negotiables

- The playback engine, provider extraction, download engine and catalog code stay as they are. The UI reads their state; it does not reimplement them.
- No control is rendered unless its backing command exists. Where the table says **omit**, omit it.
- No fake progress, no invented popularity, no invented match scores, no placeholder catalog rows.
- Arabic is designed, not mirrored: logical properties, Cairo for Arabic, Manrope for Latin, correct truncation.
- After every phase: `npm test`, `cargo test`, a Windows build, and a manual pass on RTL + LTR.

---

## 5. What a coding agent needs

A working copy of `mo12st/mivo`, a Windows toolchain (Rust + MSVC + WebView2) or the existing GitHub Actions runner, and the audit report (`mivo-desktop-audit.md`) beside this plan. Phases 0–2 are one pull request each; nothing in this plan requires touching the Android side of the repo.
